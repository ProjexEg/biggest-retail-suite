-- 0170: the branches list gets its own permission, so a branch account can read it without managing staff.
--
-- The till shows «الفروع»: a read-only list of the company's branches, each one's places and which one is yours.
-- It had no key of its own and borrowed staff.manage, which is employee administration — so giving a branch manager
-- the branches screen meant handing over staff management too. branches.view separates the two: the screen hangs on
-- it, and it is granted to branch_manager and above. Rows for the other roles are written allowed = false, which is
-- how a permission enters the catalogue and stays grantable from the matrix screen later.
insert into public.role_permissions(company_id, role, permission, allowed)
select c.id, r.role::public.app_role, 'branches.view', (r.role in ('super_admin', 'admin', 'branch_manager'))
  from public.companies c
  cross join (values ('super_admin'), ('admin'), ('branch_manager'), ('cashier'), ('stock_keeper'), ('accountant')) as r(role)
on conflict (company_id, role, permission) do nothing;
