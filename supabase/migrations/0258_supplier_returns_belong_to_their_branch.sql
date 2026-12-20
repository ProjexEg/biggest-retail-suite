-- 0258: a supplier return belongs to the branch that sent it back.
--
-- supplier_returns was guarded by company_id alone, so any branch account could read every branch's supplier
-- returns - supplier name, cost, receipt document and reason - while the rest of its surface hides costs. 0245 set
-- the same rule for purchase_receipts; this is the same rule for the return side of the same paper.
--
-- The document view over it (supplier_return_documents) is security_invoker=on, so it inherits this policy and needs
-- nothing of its own.
--
-- Safe to run more than once.

begin;

drop policy if exists supplier_returns_company on public.supplier_returns;
create policy supplier_returns_company on public.supplier_returns
  for all to public
  using (
    company_id = public.current_company_id()
    and (
      coalesce(public.current_app_role()::text, '') in ('super_admin', 'admin', 'accountant', 'stock_keeper')
      or branch_id = public.current_branch_id()
    )
  )
  with check (
    company_id = public.current_company_id()
    and (
      coalesce(public.current_app_role()::text, '') in ('super_admin', 'admin', 'accountant', 'stock_keeper')
      or branch_id = public.current_branch_id()
    )
  );

commit;
