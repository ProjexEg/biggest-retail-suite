-- 0247: a branch reads the shelf it is standing at, not the warehouse's.
--
-- 0222 taught on_hand_at to check the company and stopped there. A branch account could therefore ask it for the main
-- warehouse's quantity - and get it - while the same account is refused the row in stock_rollup and refused the
-- warehouse in branch_availability. The owner's rule is explicit: a branch sees its own stock and the availability of
-- the other branches, never the warehouse's. A branch that can read the warehouse's number stops asking for a transfer
-- and starts waiting for a delivery nobody sent.
--
-- The check is a check on a person, so it only runs when there is one. The API worker and the local server call this
-- with the service key and no session at all (the offline till's counted, received and supplier-returned events all
-- pass through here); auth.uid() is null for them, they are gated by their own key, and asking a session question of a
-- caller who has no session is how the first version of this migration broke the till's sync path.
--
-- The offline quota had the same shape one level down: the policy narrowed the row to the caller's branch only for
-- role `branch`, so a cashier or a stock keeper could read every branch's quota for every variant - how much each
-- branch is allowed to sell offline is that branch's business.

create or replace function public.on_hand_at(p_location uuid, p_variant uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_location_company uuid;
  v_location_branch uuid;
  v_qty integer;
begin
  select company_id, branch_id into v_location_company, v_location_branch
    from public.locations where id = p_location;

  -- No session: the service key or the server program. Their own key is the gate, as it was before this migration.
  if auth.uid() is not null then
    if v_location_company is null or v_location_company is distinct from public.current_company_id() then
      raise exception 'LOCATION_NOT_FOUND';
    end if;
    -- The branch, the till and the branch manager read their own shelf. The office, the warehouse keeper and the
    -- server program read any shelf in the company.
    if coalesce(public.current_app_role()::text, '') in ('branch', 'branch_manager', 'cashier')
       and v_location_branch is distinct from public.current_branch_id() then
      raise exception 'FORBIDDEN_LOCATION';
    end if;
  end if;

  select coalesce(sum(sm.quantity_delta), 0)::integer into v_qty
    from public.stock_movements sm
   where sm.location_id = p_location and sm.variant_id = p_variant;
  return v_qty;
end $$;

drop policy if exists offline_quotas_company on public.branch_offline_quotas;
create policy offline_quotas_company on public.branch_offline_quotas
  for all to public
  using (
    branch_id in (select b.id from public.branches b where b.company_id = public.current_company_id())
    and (
      coalesce(public.current_app_role()::text, '') in ('super_admin', 'admin', 'accountant')
      or branch_id = public.current_branch_id()
    )
  )
  with check (
    branch_id in (select b.id from public.branches b where b.company_id = public.current_company_id())
    and (
      coalesce(public.current_app_role()::text, '') in ('super_admin', 'admin', 'accountant')
      or branch_id = public.current_branch_id()
    )
  );
