-- 0040_branch_data_isolation.sql
-- A branch account sees only its own branch's data. Before this, sales, attendance and
-- shifts were already branch-scoped, but every customer in the company and every other
-- branch's returns were readable — and search reads these tables, so search leaked them too.
--
-- Stock availability is deliberately left company-wide: a branch has to be able to see that
-- an item exists in the warehouse or another branch before it asks for a transfer. That
-- exception covers stock only, never sales, customers or points.

-- Customers: a branch sees a customer only if that customer bought at the branch.
-- Writes stay as they were, so the counter flow and the till (service key) are unaffected.
alter policy company_isolation_customers on public.customers using (
  company_id = public.current_company_id()
  and (
    public.current_app_role() in ('super_admin','admin','accountant','stock_keeper')
    or exists (
      select 1 from public.sales s
       where s.customer_id = public.customers.id
         and s.branch_id = (select branch_id from public.profiles where id = auth.uid())
    )
  )
);
drop policy if exists customers_company_insert on public.customers;
create policy customers_company_insert on public.customers for insert
  with check (company_id = public.current_company_id());

-- Returns: a branch sees only the returns of its own branch.
alter policy returns_company on public.returns using (
  branch_id in (select id from public.branches where company_id = public.current_company_id())
  and (
    public.current_app_role() in ('super_admin','admin','accountant')
    or branch_id = (select branch_id from public.profiles where id = auth.uid())
  )
);
drop policy if exists returns_branch_insert on public.returns;
create policy returns_branch_insert on public.returns for insert
  with check (branch_id in (select id from public.branches where company_id = public.current_company_id()));
