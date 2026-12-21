-- 0288: a customer can be changed only by someone who can see them.
--
-- The console writes customers straight to the table (insert and update in server-panels.tsx), so the row-level policy is
-- the only gate. 0223 gave the select its role and branch rule - a cashier sees the customers of their own branch's
-- sales, a stock keeper and the online manager see the customers of online orders, the three office roles see the
-- company - but left the update as `company_id = current_company_id()` alone. Any signed-in user of the company could
-- therefore rewrite a customer's name, phone or address, including a row they cannot read: an update by id needs no
-- select, and the row it hit was not theirs to see.
--
-- The update now asks the same question the select asks, on both sides: the row it touches has to be one this account can
-- see, and the row it leaves behind has to stay one. Insert is untouched - a cashier adding a customer at the till is the
-- normal path, and it already carries the company check.

drop policy if exists customers_company_update on public.customers;

create policy customers_company_update on public.customers
  for update to public
  using (
    company_id = public.current_company_id() and (
      coalesce(public.current_app_role()::text, '') in ('super_admin','admin','accountant')
      or (coalesce(public.current_app_role()::text, '') in ('branch','branch_manager','cashier')
          and exists (select 1 from public.sales s
                      where s.customer_id = customers.id and s.branch_id = public.current_branch_id()))
      or (coalesce(public.current_app_role()::text, '') in ('stock_keeper','online_manager')
          and exists (select 1 from public.online_orders o
                      where o.customer_id = customers.id and o.company_id = customers.company_id))
    )
  )
  with check (
    company_id = public.current_company_id() and (
      coalesce(public.current_app_role()::text, '') in ('super_admin','admin','accountant')
      or (coalesce(public.current_app_role()::text, '') in ('branch','branch_manager','cashier')
          and exists (select 1 from public.sales s
                      where s.customer_id = customers.id and s.branch_id = public.current_branch_id()))
      or (coalesce(public.current_app_role()::text, '') in ('stock_keeper','online_manager')
          and exists (select 1 from public.online_orders o
                      where o.customer_id = customers.id and o.company_id = customers.company_id))
    )
  );
