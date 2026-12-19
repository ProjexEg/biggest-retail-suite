-- 0224 — the names of the people in one company, for the screens that list them.
--
-- After profiles was locked down to the row that belongs to the signed-in account, a screen that asked profiles for
-- "everyone in my company" got exactly one row back: its own. Every list that showed a colleague's name - the
-- attendance board, the staff picker in governance, the employee column on the dashboard, the attendance ops panel,
-- the server panels and the storefront's staff list - came back with the name column empty.
--
-- The view below is the definition that is live, verbatim: six columns, the company filter inside the view, and the
-- invoker's rights turned off on purpose - a security_invoker view would inherit the same one-row rule it exists to
-- step around. No email, no custom role, no credential state.

create or replace view public.profiles_directory as
  select id, company_id, branch_id, full_name, role, active
  from public.profiles
  where company_id = public.current_company_id() or auth.uid() is null;
alter view public.profiles_directory set (security_invoker = off);
grant select on public.profiles_directory to authenticated, service_role;
