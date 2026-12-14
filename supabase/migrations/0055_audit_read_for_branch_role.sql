-- 0055: the branch role holds audit.view, but the policy only let super_admin and admin read the log,
-- so the permission pointed at a screen that always came back empty. A branch user now reads the audit rows
-- of its own branch and the rows it wrote itself, and nothing company-wide.
drop policy if exists audit_logs_read on public.audit_logs;
create policy audit_logs_read on public.audit_logs for select
  using (
    company_id = public.current_company_id()
    and (
      public.current_app_role() in ('super_admin','admin','accountant')
      or (public.current_app_role() = 'branch_manager'
          and (branch_id = (select branch_id from public.profiles where id = auth.uid()) or actor_id = auth.uid()))
    )
  );
