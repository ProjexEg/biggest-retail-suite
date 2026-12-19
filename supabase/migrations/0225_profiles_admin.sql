-- 0225 — the same company list, with the two fields only an administrator may see.
--
-- Two screens need more than a name: the custom-roles panel reads custom_role_id to show and change what a person may
-- do, and the staff list reads the sign-in email so a manager can tell two people with the same name apart. Neither
-- belongs in profiles_directory, which exists so a cashier can put a colleague's name on a shift.
--
-- profiles has no email column of its own - the address lives on the login - so it is read from auth.users here. That
-- is also why the staff list came back empty after a new account was created: the screen asked profiles for an email
-- that was never there. A definer view can read the login table; the caller cannot, and the filter below is what keeps
-- this view to the caller's own company.

create or replace view public.profiles_admin as
select p.id,
       p.full_name,
       p.role,
       p.branch_id,
       p.active,
       p.company_id,
       p.custom_role_id,
       (select u.email from auth.users u where u.id = p.id) as email
  from public.profiles p
 where p.company_id = public.current_company_id()
   and public.current_app_role() in ('super_admin'::public.app_role, 'admin'::public.app_role);
alter view public.profiles_admin set (security_invoker = off);

comment on view public.profiles_admin is
  'Company staff with sign-in email and custom role, for super_admin and admin only. The company and role filters are the row rule.';

revoke all on public.profiles_admin from public, anon;
grant select on public.profiles_admin to authenticated;
