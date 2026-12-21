-- Rollback for 0288: the customer update goes back to the company check alone, as 0223 left it.
--
-- This reopens the write 0288 closed: any signed-in user of the company can update any customer row of that company,
-- including rows their role cannot read.

drop policy if exists customers_company_update on public.customers;

create policy customers_company_update on public.customers
  for update to public
  using (company_id = public.current_company_id())
  with check (company_id = public.current_company_id());
