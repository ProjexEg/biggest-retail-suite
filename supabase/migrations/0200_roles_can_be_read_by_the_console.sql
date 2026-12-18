-- 0200: the console can read the role list it has to show.
--
-- Granting a custom permission set to an account failed with «تعذر تطبيق الصلاحيات الخاصة» and the console logged
-- "permission denied for table roles" on /rest/v1/roles?select=id. The row policies on public.roles have allowed every
-- account in the company to read it since 0036 - but a policy is not a privilege: the table itself was never granted to
-- the authenticated role, so PostgREST refused the query before any policy was consulted. The screen that decides who
-- may do what could not read the roles it was deciding about.
--
-- This grants the read, and the write stays where it was: the roles_company_write policy still limits changes to
-- super admin and admin, and the sensitive-action guard in the role functions still applies.

grant select on public.roles to authenticated;
grant select on public.role_permission_sets to authenticated;
