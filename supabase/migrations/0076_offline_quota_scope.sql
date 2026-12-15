-- 0076 — offline quotas: a branch sees only its own, and a line without a quantity is refused.
--
-- Two things measured with a live branch token and a real call:
--   * branch_offline_quotas was readable company-wide: the Cairo branch account read all 100 quota rows,
--     every other branch's allocation included.
--   * a line whose quantity was missing fell through the bounds check (NULL compares to nothing) and hit
--     a not-null violation on the table instead of the function's own INVALID_QUOTA_LINE.
--
-- The policy is narrowed for branch_manager only, like 0073; every other role keeps its access.

drop policy if exists offline_quotas_company on public.branch_offline_quotas;
create policy offline_quotas_company on public.branch_offline_quotas for all using (
  branch_id in (select b.id from public.branches b where b.company_id = public.current_company_id())
  and (public.current_app_role() <> 'branch_manager'
       or branch_id = (select p.branch_id from public.profiles p where p.id = auth.uid()))
) with check (
  branch_id in (select b.id from public.branches b where b.company_id = public.current_company_id())
);

CREATE OR REPLACE FUNCTION public.provision_branch_offline_quota(p_branch uuid, p_lines jsonb, p_valid_until timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid:=public.current_company_id(); ln record; branch_location uuid; stock_qty bigint; reserved_qty bigint; existing_consumed int; affected int:=0;
begin
  if c is null or public.current_app_role() not in ('super_admin','admin','stock_keeper') then raise exception 'FORBIDDEN'; end if;
  if not exists(select 1 from public.branches where id=p_branch and company_id=c and active) then raise exception 'INVALID_BRANCH'; end if;
  if p_valid_until<=now() or p_valid_until>now()+interval '30 days' then raise exception 'INVALID_QUOTA_EXPIRY'; end if;
  select id into branch_location from public.locations where branch_id=p_branch and company_id=c and kind='branch' and active limit 1;
  if branch_location is null then raise exception 'BRANCH_LOCATION_MISSING'; end if;
  if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>500 then raise exception 'INVALID_LINES'; end if;
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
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

