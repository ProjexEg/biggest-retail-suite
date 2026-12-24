-- SHARED NUMBER: this file and 0170_permission_scope_comes_from_the_account.sql both carry 0170. They are applied in filename order, and the
-- ledger records each file by its full name, so 0170_branches_view_permission.sql runs first — 0170_permission_scope_comes_from_the_account.sql runs the other side of that
-- order. Nothing here depends on the intent of a number; the order is the alphabet. A new migration takes a
-- number nobody has used (see supabase/migrations/README.md).
-- 0170: the branches list gets its own permission, so a branch account can read it without managing staff.
--
-- The till shows «الفروع»: a read-only list of the company's branches, each one's places and which one is yours.
-- It had no key of its own and borrowed staff.manage, which is employee administration — so giving a branch manager
-- the branches screen meant handing over staff management too. branches.view separates the two: the screen hangs on
-- it, and it is granted to branch and above. Rows for the other roles are written allowed = false, which is
-- how a permission enters the catalogue and stays grantable from the matrix screen later.
--
-- The role is 'branch', not 'branch_manager': 0145 renamed the label in the data and 0146 made the old spelling
-- unstorable, so a row written with it fails the check constraint. The list below is the whole live role catalogue.
insert into public.role_permissions(company_id, role, permission, allowed)
select c.id, r.role::public.app_role, 'branches.view', (r.role in ('super_admin','admin','branch'))
  from public.companies c
  cross join (values ('super_admin'),('admin'),('branch'),('stock_keeper'),('online_manager'),('server_operator')) as r(role)
on conflict (company_id, role, permission) do nothing;
