-- rollback for 0258: supplier_returns back to the company-only policy it had (a branch reads every branch's returns).
-- Run this file ALONE - it carries its own begin/commit and must never be nested in another transaction.

begin;

drop policy if exists supplier_returns_company on public.supplier_returns;
create policy supplier_returns_company on public.supplier_returns
  for all to public
  using (company_id = public.current_company_id())
  with check (company_id = public.current_company_id());

commit;
