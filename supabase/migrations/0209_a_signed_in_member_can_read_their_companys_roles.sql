-- 0209: a signed-in member of a company can read that company's roles and their custom permission sets, and nothing wider.
--
-- GET /rest/v1/roles answered 403 for an authenticated super admin while its neighbours answered 200 (role_permissions,
-- rpc/caller_permissions). The policy was never the problem: 0036 created roles_company_read the day the table was made.
-- The table privilege was: authenticated held TRUNCATE, REFERENCES, TRIGGER and MAINTAIN on public.roles and no SELECT
-- at all, so PostgREST refused the request before any policy was consulted. A policy cannot grant a privilege, which is
-- why the gap survived every policy review.
--
-- role_permission_sets has exactly the same hole, and the custom-permissions screen reads it on its second query
-- (governance-panels reads roles then role_permission_sets; staff-accounts reads roles then the sets of the chosen one),
-- so fixing one and not the other would only move the 403 one screen along.
--
-- This grants the single privilege each table needs, takes back the ones nobody should hold through the API, and pins
-- both read policies to authenticated so the rule is exactly "a signed-in member of the company, that company's rows".

grant select on public.roles to authenticated;
revoke truncate, references, trigger on public.roles from authenticated;

grant select on public.role_permission_sets to authenticated;
revoke truncate, references, trigger on public.role_permission_sets from authenticated;

-- MAINTAIN exists from PostgreSQL 17. This project is 17, so it is revoked there; on an older server the statement is
-- skipped rather than failing the migration, because the privilege cannot exist to begin with.
do $$
begin
  execute 'revoke maintain on public.roles from authenticated';
  execute 'revoke maintain on public.role_permission_sets from authenticated';
exception when others then
  raise notice 'MAINTAIN not revoked (server before 17): %', sqlerrm;
end $$;

drop policy if exists roles_company_read on public.roles;
create policy roles_company_read on public.roles for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists role_sets_company_read on public.role_permission_sets;
create policy role_sets_company_read on public.role_permission_sets for select to authenticated
  using (role_id in (select id from public.roles where company_id = public.current_company_id()));
