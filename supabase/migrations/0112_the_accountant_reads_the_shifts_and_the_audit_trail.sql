-- 0112: the accountant's audit.view and shifts.review reach data.
-- Both permissions existed, and the row policies named only super_admin and admin, so the accountant opened the audit
-- screen and the shifts screen and found them empty. The accountant is company-wide, so both are company-wide here.

drop policy if exists audit_logs_read on public.audit_logs;
create policy audit_logs_read on public.audit_logs for select using (
  company_id = public.current_company_id()
  and public.current_app_role() = any (array['super_admin','admin','accountant']::app_role[])
);

drop policy if exists company_isolation_shifts on public.cash_shifts;
create policy company_isolation_shifts on public.cash_shifts for select using (
  branch_id in (select b.id from public.branches b where b.company_id = public.current_company_id())
  and (
    public.current_app_role() = any (array['super_admin','admin','accountant']::app_role[])
    or branch_id = (select p.branch_id from public.profiles p where p.id = auth.uid())
  )
);
