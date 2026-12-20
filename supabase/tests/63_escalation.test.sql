-- 63: nobody hands themselves a bigger role.
--
-- Every door that writes a role, a custom role or the role matrix is a SECURITY DEFINER function, so the table grants
-- do not stand in the way - the function's own check does. This pins the checks: a branch that promotes itself, an
-- admin that promotes itself, a cashier that invents a role with every permission, an admin that edits its own row.
--
-- 0277 put the sensitive-action gate in front of those checks: whoever is below super admin is stopped by the gate
-- before their role is even looked at, and SUPER_ADMIN_REQUIRED is the honest answer for them.

select t.logout();

-- E1: a branch cannot touch a role at all.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.fails($$select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000003', 'فرع', 'super_admin'::app_role, null, true, null)$$, 'FORBIDDEN', 'a branch cannot promote itself');
select t.fails($$select public.create_custom_role('hack', 'هاك', false, array['sales.return'])$$, 'SUPER_ADMIN_REQUIRED', 'a branch cannot invent a role');
select t.fails($$select public.assign_custom_role('aaaaaaaa-0000-4000-8000-000000000003', gen_random_uuid())$$, 'SUPER_ADMIN_REQUIRED', 'a branch cannot assign a role');
select t.fails($$select public.set_role_permission('stock_keeper', 'sales.return', true, null)$$, 'SUPER_ADMIN_REQUIRED', 'a branch cannot edit the role matrix');

-- E2: a cashier is refused the same three doors.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.fails($$select public.create_custom_role('hack2', 'هاك', false, array['settings.manage'])$$, 'SUPER_ADMIN_REQUIRED', 'a cashier cannot invent a role');
select t.fails($$select public.assign_custom_role('aaaaaaaa-0000-4000-8000-000000000004', gen_random_uuid())$$, 'SUPER_ADMIN_REQUIRED', 'a cashier cannot assign a role');
select t.fails($$select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000004', 'كاشير', 'admin'::app_role, null, true, null)$$, 'FORBIDDEN', 'a cashier cannot promote itself');

-- E3: an admin cannot promote itself, and cannot edit its own role's permissions - that is the super admin's.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails($$select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000002', 'أدمن', 'super_admin'::app_role, null, true, null)$$, 'CANNOT_CHANGE_OWN_ROLE', 'an admin cannot promote itself');
select t.fails($$select public.assign_custom_role('aaaaaaaa-0000-4000-8000-000000000002', gen_random_uuid())$$, 'SUPER_ADMIN_REQUIRED', 'an admin cannot assign itself a custom role');
select t.fails($$select public.set_role_permission('admin', 'staff.manage', true, null)$$, 'SUPER_ADMIN_REQUIRED', 'an admin cannot widen its own role');

-- E4: the super admin still can, which is what keeps the rule from being a wall.
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.ok(public.set_role_permission('stock_keeper', 'catalog.manage', true, null) is not null, 'the super admin edits a normal role');

select t.logout();
