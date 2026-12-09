-- Money and permission tables were readable AND writable by any signed-in user of the company.
-- Reads are now role-scoped; writes go only through the existing SECURITY DEFINER functions.
drop policy if exists expenses_company on public.expenses;
create policy expenses_read on public.expenses for select using (company_id = current_company_id() and current_app_role() in ('super_admin','admin','accountant'));

drop policy if exists cashboxes_company on public.cashboxes;
create policy cashboxes_read on public.cashboxes for select using (company_id = current_company_id() and current_app_role() in ('super_admin','admin','accountant'));

drop policy if exists cashbox_movements_company on public.cashbox_movements;
create policy cashbox_movements_read on public.cashbox_movements for select using (
  cashbox_id in (select id from public.cashboxes where company_id = current_company_id()) and current_app_role() in ('super_admin','admin','accountant'));

drop policy if exists company_isolation_grants on public.permission_grants;
create policy permission_grants_read on public.permission_grants for select using (
  company_id = current_company_id() and (current_app_role() in ('super_admin','admin') or requested_by = auth.uid()));

drop policy if exists company_isolation_audit on public.audit_logs;
create policy audit_logs_read on public.audit_logs for select using (company_id = current_company_id() and current_app_role() in ('super_admin','admin'));

drop policy if exists company_isolation_settings on public.settings_versions;
create policy settings_versions_read on public.settings_versions for select using (company_id = current_company_id() and current_app_role() in ('super_admin','admin'));

drop policy if exists sale_payments_company on public.sale_payments;
create policy sale_payments_read on public.sale_payments for select using (
  sale_id in (select id from public.sales where company_id = current_company_id())
  and current_app_role() in ('super_admin','admin','branch_manager','accountant','cashier'));
