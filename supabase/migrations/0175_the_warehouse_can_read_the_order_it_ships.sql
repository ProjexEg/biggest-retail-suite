-- 0172 let the warehouse read the online orders it has to pack. It still saw every order with an empty customer block:
-- name, phone, governorate and address all read "—", because 0111 only lets a stock keeper read a customer who has a
-- sale in their own branch, and an online customer has no branch sale at all. The warehouse cannot take goods out for
-- a customer it cannot name, call, or address.
--
-- The rule for the rest of the customer book stays as 0111 left it. The addition is narrow: a stock keeper may read a
-- customer who has an online order in their company, which is the customer standing in front of them on the packing list.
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
    or (
      public.current_app_role() = 'stock_keeper'
      and exists (
        select 1 from public.online_orders o
         where o.customer_id = customers.id and o.company_id = customers.company_id
      )
    )
  )
);
