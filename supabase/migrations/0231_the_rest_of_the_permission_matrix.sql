-- 0231: the rest of the permission matrix.
--
-- 1. variant_costs and suppliers are purchase cost, not shop work: admin and super admin only (0224 had opened them to
--    the accountant and the stock keeper too).
-- 2. change_log carries whole row copies for every branch. A branch account now sees only the rows whose payload names
--    its own branch; admin, super admin and the accountant keep the whole log.
-- 3. locations was company-wide: a branch account saw all six, including the main warehouse and the closed MAIN branch.
--    A branch role now sees its own location; the stock keeper, the online manager and the office keep the company's.
-- 4. online_payment_settings names where online money lands: admin, super admin and the online manager only.
-- 5. sale_payments left the warehouse at zero: it may now read the payments of its own branch's sales.
begin;

drop policy if exists variant_costs_cost_roles on public.variant_costs;
create policy variant_costs_cost_roles on public.variant_costs as restrictive for select to public
  using (coalesce(public.current_app_role()::text, '') in ('super_admin','admin'));

drop policy if exists suppliers_supply_roles on public.suppliers;
create policy suppliers_supply_roles on public.suppliers as restrictive for select to public
  using (coalesce(public.current_app_role()::text, '') in ('super_admin','admin'));

drop policy if exists change_log_branch_scope on public.change_log;
create policy change_log_branch_scope on public.change_log as restrictive for select to public
  using (coalesce(public.current_app_role()::text, '') in ('super_admin','admin','accountant')
         or (public.current_branch_id() is not null
             and coalesce(payload->>'branch_id','') = public.current_branch_id()::text));

drop policy if exists locations_branch_scope on public.locations;
create policy locations_branch_scope on public.locations as restrictive for select to public
  using (coalesce(public.current_app_role()::text, '') not in ('branch','branch_manager','cashier')
         or branch_id = public.current_branch_id());

drop policy if exists online_payment_settings_read on public.online_payment_settings;
create policy online_payment_settings_read on public.online_payment_settings for select to public
  using (company_id = public.current_company_id()
         and coalesce(public.current_app_role()::text, '') in ('super_admin','admin','online_manager'));

drop policy if exists sale_payments_read on public.sale_payments;
create policy sale_payments_read on public.sale_payments for select to public
  using (sale_id in (select s.id from public.sales s
                      where s.company_id = public.current_company_id()
                        and (coalesce(public.current_app_role()::text, '') not in ('branch','branch_manager','cashier','stock_keeper')
                             or s.branch_id = public.current_branch_id()))
         and coalesce(public.current_app_role()::text, '') in ('super_admin','admin','branch','branch_manager','accountant','cashier','stock_keeper'));

commit;
