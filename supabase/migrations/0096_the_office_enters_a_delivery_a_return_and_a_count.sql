-- 0096 — the office enters the same three documents the till sends.
--
-- The handlers from 0093/0095 take a device id and trust the caller to have authenticated the till. A person typing a
-- delivery into the console is authenticated differently, so these three wrappers check the role and the permission the
-- same way the rest of the console does, then call the same handler with no device and mark the document as console-entered.
-- Nothing is duplicated: one arithmetic for a delivery, whether the till or the office posted it.
--
-- A supplier return from the console cannot take more than the branch holds: the till counts the shelf in front of it, the
-- office does not, so the check lives here.

create or replace function public.console_branch_location(p_branch uuid)
returns uuid language sql stable security definer set search_path to 'public' as $$
  select id from public.locations where branch_id = p_branch and kind = 'branch' and active order by name limit 1
$$;

create or replace function public.console_post_delivery(
  p_branch uuid, p_document_no text, p_supplier text, p_occurred_at timestamptz, p_lines jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  c uuid := public.current_company_id();
  loc uuid; doc text; res jsonb; rid uuid;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') or not public.has_permission('stock.intake') then
    raise exception 'FORBIDDEN';
  end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = c and active) then raise exception 'INVALID_BRANCH'; end if;
  loc := public.console_branch_location(p_branch);
  if loc is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 then raise exception 'INVALID_LINES'; end if;
  doc := coalesce(nullif(btrim(coalesce(p_document_no,'')),''), public.next_document_no('SUP'));
  res := public.apply_stock_received(c, p_branch, loc, null, jsonb_build_object(
    'receiptId', gen_random_uuid(), 'documentNo', doc, 'supplier', p_supplier,
    'lines', p_lines, 'occurredAt', coalesce(p_occurred_at, now()), 'cashierName', null, 'cashierId', null));
  rid := (res->>'receipt')::uuid;
  update public.purchase_receipts set source = 'console' where id = rid;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, p_branch, auth.uid(), 'stock.received.console', 'purchase_receipt', rid::text,
    jsonb_build_object('documentNo', doc, 'supplier', p_supplier, 'lines', p_lines, 'reason', p_reason));
  return res || jsonb_build_object('documentNo', doc);
end $$;

create or replace function public.console_post_supplier_return(
  p_branch uuid, p_variant uuid, p_quantity integer, p_reason text, p_document_no text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  c uuid := public.current_company_id();
  loc uuid; on_hand int; res jsonb; rid uuid;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') or not public.has_permission('stock.adjust') then
    raise exception 'FORBIDDEN';
  end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = c and active) then raise exception 'INVALID_BRANCH'; end if;
  if coalesce(length(btrim(p_reason)), 0) < 4 then raise exception 'REASON_REQUIRED'; end if;
  if p_quantity is null or p_quantity < 1 then raise exception 'INVALID_QUANTITY'; end if;
  loc := public.console_branch_location(p_branch);
  if loc is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
  on_hand := public.on_hand_at(loc, p_variant);
  -- The office cannot see the shelf, so it cannot send more than the branch holds.
  if p_quantity > on_hand then raise exception 'RETURN_EXCEEDS_ON_HAND'; end if;
  res := public.apply_stock_supplier_returned(c, p_branch, loc, null, jsonb_build_object(
    'returnId', gen_random_uuid(), 'variantId', p_variant, 'quantity', p_quantity, 'reason', btrim(p_reason),
    'documentNo', nullif(btrim(coalesce(p_document_no,'')),''), 'occurredAt', now(),
    'cashierName', null, 'cashierId', null));
  rid := (res->>'supplierReturn')::uuid;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, p_branch, auth.uid(), 'stock.supplier_returned.console', 'supplier_return', rid::text,
    jsonb_build_object('variantId', p_variant, 'quantity', p_quantity, 'reason', btrim(p_reason),
                       'documentNo', p_document_no, 'onHandBefore', on_hand));
  return res || jsonb_build_object('onHandAfter', on_hand - p_quantity);
end $$;

create or replace function public.console_post_count(p_branch uuid, p_reason text, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  c uuid := public.current_company_id();
  loc uuid; res jsonb; rid uuid; line jsonb; v uuid; expected int; counted int; fixed jsonb := '[]'::jsonb;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') or not public.has_permission('stock.adjust') then
    raise exception 'FORBIDDEN';
  end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = c and active) then raise exception 'INVALID_BRANCH'; end if;
  if coalesce(length(btrim(p_reason)), 0) < 4 then raise exception 'REASON_REQUIRED'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 then raise exception 'INVALID_LINES'; end if;
  loc := public.console_branch_location(p_branch);
  if loc is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
  -- The expected figure is the cloud's own shelf at this moment, never one the caller sends: a count typed in the office
  -- must not be able to claim what the shelf held.
  for line in select * from jsonb_array_elements(p_lines) loop
    v := nullif(line->>'variantId','')::uuid;
    counted := (line->>'counted')::int;
    if v is null or counted is null or counted < 0 then raise exception 'INVALID_COUNT_LINE'; end if;
    expected := public.on_hand_at(loc, v);
    fixed := fixed || jsonb_build_array(jsonb_build_object('variantId', v, 'expected', expected, 'counted', counted, 'delta', counted - expected));
  end loop;
  res := public.apply_stock_counted(c, p_branch, loc, null, jsonb_build_object(
    'countId', gen_random_uuid(), 'reason', btrim(p_reason), 'lines', fixed, 'occurredAt', now(),
    'cashierName', null, 'cashierId', null));
  rid := (res->>'stockCount')::uuid;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, p_branch, auth.uid(), 'stock.counted.console', 'stock_count', rid::text,
    jsonb_build_object('reason', btrim(p_reason), 'lines', fixed));
  return res || jsonb_build_object('lines', fixed);
end $$;

revoke all on function public.console_post_delivery(uuid,text,text,timestamptz,jsonb,text) from public, anon;
revoke all on function public.console_post_supplier_return(uuid,uuid,integer,text,text) from public, anon;
revoke all on function public.console_post_count(uuid,text,jsonb) from public, anon;
grant execute on function public.console_post_delivery(uuid,text,text,timestamptz,jsonb,text) to authenticated;
grant execute on function public.console_post_supplier_return(uuid,uuid,integer,text,text) to authenticated;
grant execute on function public.console_post_count(uuid,text,jsonb) to authenticated;
grant execute on function public.console_branch_location(uuid) to authenticated;
