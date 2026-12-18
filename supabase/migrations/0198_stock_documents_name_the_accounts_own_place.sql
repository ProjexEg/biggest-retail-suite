-- 0198: an intake or an adjustment is posted at the account's own place.
--
-- The two stock documents took whatever location the caller named: a stock keeper bound to one branch could post an
-- intake or an adjustment into another branch's location or the online store, and the console offered him every
-- location in the company. Both now post at the account's own place (0195's my_stock_location: the branch's location
-- for a branch login, the warehouse for a stock keeper), and a company-wide account still posts wherever it says.
-- Nothing else about either document changes.

create or replace function public.post_stock_intake(p_location uuid,p_document_no text default null,p_lines jsonb default null,p_reason text default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare c uuid:=public.current_company_id(); uid uuid:=auth.uid(); intake_id uuid; ln record; v_branch uuid; v_doc text; home uuid:=public.my_stock_location();
begin
  if c is null or public.current_app_role() not in ('super_admin','admin','stock_keeper') then raise exception 'FORBIDDEN'; end if;
  if home is not null and p_location is distinct from home then raise exception 'FORBIDDEN_NOT_YOUR_LOCATION'; end if;
  v_doc := coalesce(nullif(upper(trim(coalesce(p_document_no,''))),''), public.next_document_no('INTAKE'));
  if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>500 then raise exception 'INVALID_LINES'; end if;
  if not exists(select 1 from public.locations where id=p_location and company_id=c and active=true) then raise exception 'INVALID_LOCATION'; end if;
  select branch_id into v_branch from public.locations where id=p_location;
  insert into public.stock_intakes(company_id,document_no,location_id,status,created_by) values(c,v_doc,p_location,'posted',uid) returning id into intake_id;
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    if ln.quantity<1 or ln.quantity>100000 then raise exception 'INVALID_QUANTITY'; end if;
    if not exists(select 1 from public.variants v join public.models m on m.id=v.model_id where v.id=ln.variant_id and m.company_id=c and v.active and m.active) then raise exception 'INVALID_VARIANT'; end if;
    insert into public.stock_intake_lines(intake_id,variant_id,quantity) values(intake_id,ln.variant_id,ln.quantity);
    insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
      values(c,p_location,ln.variant_id,'intake',ln.quantity,'stock_intake',intake_id,p_reason);
  end loop;
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
    values(c,uid,v_branch,'stock.intake.posted','stock_intake',intake_id::text,jsonb_build_object('documentNo',v_doc,'lines',p_lines));
  return intake_id;
end $$;
revoke all on function public.post_stock_intake(uuid,text,jsonb,text) from public, anon;
grant execute on function public.post_stock_intake(uuid,text,jsonb,text) to authenticated;

create or replace function public.post_stock_adjustment(
  p_location uuid,
  p_document_no text default null,
  p_reason text default null,
  p_lines jsonb default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.current_company_id();
  uid uuid := auth.uid();
  role_name public.app_role := public.current_app_role();
  adjustment_id uuid;
  ln record;
  current_qty bigint;
  reserved_qty bigint;
  branch_scope uuid;
  normalized_doc text;
  home uuid := public.my_stock_location();
begin
  if c is null or role_name not in ('super_admin','admin','stock_keeper') then raise exception 'FORBIDDEN'; end if;
  if home is not null and p_location is distinct from home then raise exception 'FORBIDDEN_NOT_YOUR_LOCATION'; end if;
  normalized_doc := coalesce(nullif(upper(trim(coalesce(p_document_no,''))),''), public.next_document_no('ADJUSTMENT'));
  if length(normalized_doc) < 3 or length(normalized_doc) > 64 then raise exception 'INVALID_DOCUMENT_NUMBER'; end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'ADJUSTMENT_REASON_REQUIRED'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 or jsonb_array_length(p_lines) > 500 then raise exception 'INVALID_LINES'; end if;
  select branch_id into branch_scope from public.locations where id = p_location and company_id = c and active = true;
  if not found then raise exception 'INVALID_LOCATION'; end if;

  insert into public.stock_adjustments(company_id,document_no,location_id,reason,created_by)
  values(c, normalized_doc, p_location, trim(p_reason), uid)
  returning id into adjustment_id;

  for ln in
    select (item->>'variantId')::uuid as variant_id, sum((item->>'quantityDelta')::integer)::integer as quantity_delta
    from jsonb_array_elements(p_lines) item
    group by (item->>'variantId')::uuid
  loop
    if ln.quantity_delta = 0 or abs(ln.quantity_delta::bigint) > 100000 then raise exception 'INVALID_ADJUSTMENT_QUANTITY'; end if;
    if not exists(
      select 1 from public.variants v join public.models m on m.id = v.model_id
      where v.id = ln.variant_id and m.company_id = c and v.active = true and m.active = true
    ) then raise exception 'INVALID_VARIANT'; end if;

    perform pg_advisory_xact_lock(hashtextextended(p_location::text || ln.variant_id::text, 57));
    select coalesce(sum(quantity_delta),0) into current_qty
      from public.stock_movements where company_id = c and location_id = p_location and variant_id = ln.variant_id;
    select coalesce(sum(quantity),0) into reserved_qty
      from public.stock_reservations where company_id = c and location_id = p_location and variant_id = ln.variant_id
        and status = 'active' and expires_at > now();
    if current_qty + ln.quantity_delta < reserved_qty then raise exception 'ADJUSTMENT_BELOW_RESERVED_STOCK'; end if;

    insert into public.stock_adjustment_lines(adjustment_id,variant_id,quantity_delta)
    values(adjustment_id, ln.variant_id, ln.quantity_delta);
    insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
    values(c,p_location,ln.variant_id,case when ln.quantity_delta > 0 then 'adjustment_in' else 'adjustment_out' end,
      ln.quantity_delta,'stock_adjustment',adjustment_id,trim(p_reason));
  end loop;

  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
  values(c,uid,branch_scope,'stock.adjustment.posted','stock_adjustment',adjustment_id::text,
    jsonb_build_object('documentNo',normalized_doc,'locationId',p_location,'reason',trim(p_reason),'lines',p_lines));
  return adjustment_id;
end $$;
revoke all on function public.post_stock_adjustment(uuid,text,text,jsonb) from public, anon;
grant execute on function public.post_stock_adjustment(uuid,text,text,jsonb) to authenticated;
