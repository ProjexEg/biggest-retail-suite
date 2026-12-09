-- 0025: backup_runs had no row level security. It holds file paths and errors of server backups, so only company
-- administrators may read it; writes stay with the service role (server agent / API).
alter table public.backup_runs enable row level security;
drop policy if exists backup_runs_admin_read on public.backup_runs;
create policy backup_runs_admin_read on public.backup_runs for select
  using (public.current_app_role() in ('super_admin','admin'));
revoke all on public.backup_runs from anon;
revoke insert, update, delete on public.backup_runs from authenticated;
grant select on public.backup_runs to authenticated;
