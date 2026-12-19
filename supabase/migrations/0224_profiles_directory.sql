-- 0224 — the names of the people in one company, for the screens that list them.
--
-- After profiles was locked down to the row that belongs to the signed-in account, a screen that asked profiles for
-- "everyone in my company" got exactly one row back: its own. Every list that showed a colleague's name - the
-- attendance board, the staff picker in governance, the employee column on the dashboard, the attendance ops panel,
-- the server panels and the storefront's staff list - came back with the name column empty.
--
-- This view answers that one question and nothing else: the four columns a list needs, for the accounts in the
-- caller's own company. It runs with the definer's rights on purpose - a security_invoker view would inherit the
-- same one-row rule it exists to step around - so the company filter is written here explicitly, and no column that
-- is not needed for a name is exposed: no email, no password state, no custom role, no permissions.

create or replace view public.profiles_directory
with (security_invoker = false) as
select p.id, p.full_name, p.role, p.branch_id, p.active, p.company_id
  from public.profiles p
 where p.company_id = public.current_company_id();

comment on view public.profiles_directory is
  'Names of the accounts in the caller''s company. Read-only, no email or credentials; the company filter is the row rule.';

revoke all on public.profiles_directory from public, anon;
grant select on public.profiles_directory to authenticated;
