-- 0245: a branch reads its own purchase receipts, not the whole company's.
--
-- purchase_receipts was guarded by company_id alone, so a branch account could read every receipt in the
-- company - supplier name, document number and total_cost_minor included - while the rest of the branch's
-- surface hides costs and suppliers (variant_costs and suppliers are already closed to it). The same leak
-- reached purchase_receipt_lines through its EXISTS policy.
-- The rule now matches the sales table: admins and the warehouse see everything, a branch sees its own rows.
--
-- The line policy names the line's own receipt_id in full. Left unqualified, receipt_id inside the subquery
-- resolves to purchase_receipts.receipt_id - the till's own id - because that table has a column of the same
-- name, so the EXISTS held only when a receipt's primary key equalled its till id. It never does, and every
-- line was hidden from every role: the console's «الأصناف» column read 0 for a receipt that had lines.
--
-- Safe to run more than once: policies are dropped before they are created.

begin;

drop policy if exists purchase_receipts_company on public.purchase_receipts;
create policy purchase_receipts_company on public.purchase_receipts for all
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

drop policy if exists purchase_receipt_lines_company on public.purchase_receipt_lines;
create policy purchase_receipt_lines_company on public.purchase_receipt_lines for all
  using (
    exists (
      select 1 from public.purchase_receipts r
       where r.id = public.purchase_receipt_lines.receipt_id
         and r.company_id = public.current_company_id()
         and (
           coalesce(public.current_app_role()::text, '') in ('super_admin', 'admin', 'accountant', 'stock_keeper')
           or r.branch_id = public.current_branch_id()
         )
    )
  )
  with check (
    exists (
      select 1 from public.purchase_receipts r
       where r.id = public.purchase_receipt_lines.receipt_id
         and r.company_id = public.current_company_id()
         and (
           coalesce(public.current_app_role()::text, '') in ('super_admin', 'admin', 'accountant', 'stock_keeper')
           or r.branch_id = public.current_branch_id()
         )
    )
  );

commit;
