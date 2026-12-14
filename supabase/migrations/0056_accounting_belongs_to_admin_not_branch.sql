-- 0056: accounting belongs to the admin, not to the branch.
--
-- Reverts the part of 0054 where the branch role absorbed the accountant's duties. A branch account keeps
-- stock, transfers, invoices, returns, shifts, attendance for its own branch, customers and its own reports.
-- Money across the company (cashboxes, cash movements, expenses) and the audit trail are admin work again.
update public.role_permissions set allowed = false, updated_at = now()
 where role = 'branch_manager'
   and permission in ('finance.manage','audit.view','orders.verify_payment','attendance.view_all');

-- Back to the original money policies: only the company-wide money roles read them.
drop policy if exists expenses_read on public.expenses;
create policy expenses_read on public.expenses for select
  using (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin','accountant'));

drop policy if exists cashboxes_read on public.cashboxes;
create policy cashboxes_read on public.cashboxes for select
  using (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin','accountant'));

drop policy if exists cashbox_movements_read on public.cashbox_movements;
create policy cashbox_movements_read on public.cashbox_movements for select
  using (cashbox_id in (select id from public.cashboxes where company_id = public.current_company_id())
         and public.current_app_role() in ('super_admin','admin','accountant'));

-- And the audit trail is back to the two roles that hold it.
drop policy if exists audit_logs_read on public.audit_logs;
create policy audit_logs_read on public.audit_logs for select
  using (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin'));
