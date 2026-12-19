-- 0224: three small doors and one ledger that cannot be left holding a document nobody has.
--
-- 1. ingest_outbox_batch wrote `on conflict do nothing` with no target. outbox carries unique (branch_id, device_id, id)
--    and a primary key; a conflict on anything else today - or on any unique key added later - would be counted as a
--    duplicate and the event dropped in silence. The target is now named.
-- 2. profiles_admin: the console's two screens that need an account's email and its custom role cannot read them from
--    profiles (no email column at all, and profiles is now self + admin). This view carries both, for a manager of the
--    same company only.
-- 3. cashbox_movements.reference_id points at a sale, a return, an expense, an online order or a cash shift depending
--    on reference_type, so no foreign key can hold it. Deleting one of those documents left its money movement behind
--    and the cashbox balance - and the shift close that reads it - kept counting a document that no longer existed.
--    Deleting the document now deletes its movement in the same transaction and writes an audit row for it.
-- 4. The online manager read variant_costs and the supplier book (4 suppliers). Costs are not its work: reading them
--    is now admin, super admin, accountant and the stock keeper, who enters a delivery with its cost.

-- 1 ---------------------------------------------------------------------------------------------------------------------
do $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'ingest_outbox_batch';
  if d is null then raise exception 'INGEST_OUTBOX_BATCH_MISSING'; end if;
  if position('on conflict (branch_id, device_id, id)' in d) = 0 then
    d := replace(d, 'on conflict do nothing;', 'on conflict (branch_id, device_id, id) do nothing;');
    if position('on conflict (branch_id, device_id, id)' in d) = 0 then raise exception 'INGEST_CONFLICT_TARGET_MISSED'; end if;
    execute d;
  end if;
end $$;

-- 2 ---------------------------------------------------------------------------------------------------------------------
drop view if exists public.profiles_admin;
create view public.profiles_admin as
  select p.id, p.company_id, p.branch_id, p.full_name, p.role, p.custom_role_id, p.active,
         (select u.email from auth.users u where u.id = p.id) as email
  from public.profiles p
  where p.company_id = public.current_company_id()
    and coalesce(public.current_app_role()::text, '') in ('super_admin','admin');
alter view public.profiles_admin set (security_invoker = off);
grant select on public.profiles_admin to authenticated, service_role;

-- 3 ---------------------------------------------------------------------------------------------------------------------
create or replace function public.drop_money_for_a_deleted_document()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_type text := tg_argv[0]; v_doc uuid := old.id; v_n int; v_company uuid;
begin
  delete from public.cashbox_movements
   where reference_type = v_type and reference_id = v_doc;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    v_company := coalesce((to_jsonb(old)->>'company_id')::uuid,
                          (select b.company_id from public.branches b
                            where b.id = nullif(to_jsonb(old)->>'branch_id','')::uuid));
    if v_company is not null then
      insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, before_data)
      values (v_company, auth.uid(), nullif(to_jsonb(old)->>'branch_id','')::uuid,
              'cashbox_movement.dropped_with_document', v_type, v_doc::text,
              jsonb_build_object('movements', v_n));
    end if;
  end if;
  return old;
end $$;

drop trigger if exists money_follows_a_deleted_return on public.returns;
create trigger money_follows_a_deleted_return after delete on public.returns
for each row execute function public.drop_money_for_a_deleted_document('return');

drop trigger if exists money_follows_a_deleted_expense on public.expenses;
create trigger money_follows_a_deleted_expense after delete on public.expenses
for each row execute function public.drop_money_for_a_deleted_document('expense');

drop trigger if exists money_follows_a_deleted_order on public.online_orders;
create trigger money_follows_a_deleted_order after delete on public.online_orders
for each row execute function public.drop_money_for_a_deleted_document('online_order');

drop trigger if exists money_follows_a_deleted_shift on public.cash_shifts;
create trigger money_follows_a_deleted_shift after delete on public.cash_shifts
for each row execute function public.drop_money_for_a_deleted_document('cash_shift');

-- 4 ---------------------------------------------------------------------------------------------------------------------
drop policy if exists variant_costs_cost_roles on public.variant_costs;
create policy variant_costs_cost_roles on public.variant_costs
  as restrictive for select to public
  using (coalesce(public.current_app_role()::text, '') in ('super_admin','admin','accountant','stock_keeper'));

drop policy if exists suppliers_supply_roles on public.suppliers;
create policy suppliers_supply_roles on public.suppliers
  as restrictive for select to public
  using (coalesce(public.current_app_role()::text, '') in ('super_admin','admin','accountant','stock_keeper'));
