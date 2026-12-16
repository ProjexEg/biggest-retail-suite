-- 0111: a stock keeper sees their own branch's sales and customers, not the whole company's.
-- The sales and customers policies listed stock_keeper among the company-wide roles, which gave a stock keeper at one
-- branch every branch's invoices and the whole customer book — wider than a branch manager, whose job covers both.
-- Stock stays company-wide: that is the stock keeper's actual work.

drop policy if exists company_isolation_sales on public.sales;
create policy company_isolation_sales on public.sales for select using (
  company_id = public.current_company_id()
  and (
    public.current_app_role() = any (array['super_admin','admin','accountant']::app_role[])
    or branch_id = public.current_branch_id()
  )
);

drop policy if exists company_isolation_customers on public.customers;
create policy company_isolation_customers on public.customers for all using (
  company_id = public.current_company_id()
  and (
    public.current_app_role() = any (array['super_admin','admin','accountant','online_manager']::app_role[])
    or exists (
      select 1 from public.sales s
       where s.customer_id = customers.id
         and s.branch_id = (select p.branch_id from public.profiles p where p.id = auth.uid())
    )
  )
);
