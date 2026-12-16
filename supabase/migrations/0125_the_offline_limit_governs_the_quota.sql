-- 0125: the offline quantity limit governs the offline quota, and the payroll switch comes off the screen.
-- pos.offline_max_quantity was a number nobody read; the per-item offline quota is what it is about, so a quota above it
-- is refused. attendance.auto_payroll_deduction toggles payroll that this system does not have, so the switch is removed.

delete from public.setting_definitions where key = 'attendance.auto_payroll_deduction';

CREATE OR REPLACE FUNCTION public.provision_branch_offline_quota(p_branch uuid, p_lines jsonb, p_valid_until timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid:=public.current_company_id(); v_cap int; ln record; branch_location uuid; stock_qty bigint; reserved_qty bigint; existing_consumed int; affected int:=0;
begin
  if c is null or public.current_app_role() not in ('super_admin','admin','stock_keeper') then raise exception 'FORBIDDEN'; end if;
  if not exists(select 1 from public.branches where id=p_branch and company_id=c and active) then raise exception 'INVALID_BRANCH'; end if;
  if p_valid_until<=now() or p_valid_until>now()+interval '30 days' then raise exception 'INVALID_QUOTA_EXPIRY'; end if;
  select id into branch_location from public.locations where branch_id=p_branch and company_id=c and kind='branch' and active limit 1;
  if branch_location is null then raise exception 'BRANCH_LOCATION_MISSING'; end if;
  if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>500 then raise exception 'INVALID_LINES'; end if;
  v_cap := greatest(0, public.setting_number('pos.offline_max_quantity', 5)::int);
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    -- The company's own limit on how many units of one item a branch may sell offline. It was a number on the settings
    -- screen; the quota this function provisions is the thing it governs.
    if v_cap > 0 and ln.quantity > v_cap then raise exception 'OFFLINE_LIMIT_EXCEEDED'; end if;
    if ln.quantity is null or ln.quantity<1 or ln.quantity>100000 or not exists(select 1 from public.variants v join public.models m on m.id=v.model_id where v.id=ln.variant_id and m.company_id=c and v.active and m.active) then raise exception 'INVALID_QUOTA_LINE'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_branch::text||ln.variant_id::text,41));
    select coalesce(sum(quantity_delta),0) into stock_qty from public.stock_movements where company_id=c and location_id=branch_location and variant_id=ln.variant_id;
    select coalesce(sum(quantity),0) into reserved_qty from public.stock_reservations where company_id=c and location_id=branch_location and variant_id=ln.variant_id and status='active' and expires_at>now();
    if ln.quantity>greatest(0,stock_qty-reserved_qty) then raise exception 'QUOTA_EXCEEDS_AVAILABLE_STOCK'; end if;
    select consumed into existing_consumed from public.branch_offline_quotas where branch_id=p_branch and variant_id=ln.variant_id for update;
    insert into public.branch_offline_quotas(branch_id,variant_id,allocated,consumed,valid_until,version)
    values(p_branch,ln.variant_id,coalesce(existing_consumed,0)+ln.quantity,coalesce(existing_consumed,0),p_valid_until,1)
    on conflict(branch_id,variant_id) do update set allocated=public.branch_offline_quotas.consumed+excluded.allocated-excluded.consumed,
      valid_until=excluded.valid_until,version=public.branch_offline_quotas.version+1;
    affected:=affected+1;
  end loop;
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
  values(c,auth.uid(),p_branch,'branch.offline_quota.provisioned','branch_offline_quota',p_branch::text,jsonb_build_object('lines',p_lines,'validUntil',p_valid_until));
  return affected;
end $function$

