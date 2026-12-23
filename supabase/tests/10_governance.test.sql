-- Governance: one-time grants, role matrix, staff rules, settings registry, device registry.
select t.logout();

-- G1/G2: 0277 raised inventory.policy_change to super_admin, so the bootstrap store's stock source is the super
-- admin's decision now. An admin can still make it, but only through a grant the super admin approves - which is what
-- the rest of this block proves, and why the first change is made by the super admin rather than by the admin.
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.ok(public.set_inventory_policy(1, '{}', 1, true, false, null) >= 1, 'super admin changes the default free inventory policy');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails($$select public.set_inventory_policy(1, '{}', 1, true, false, null)$$, 'SUPER_ADMIN_REQUIRED', 'an admin cannot change the inventory policy on its own');
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select public.set_sensitive_action_level('inventory.policy_change', 'grant_required');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails($$select public.set_inventory_policy(1, '{}', 1, true, false, null)$$, 'GRANT_REQUIRED', 'admin without grant is rejected');
select t.fails($$select public.request_permission('inventory.policy_change','company','قصير')$$, 'INVALID_PERMISSION_REQUEST', 'reason must be meaningful');
select t.fails($$select public.request_permission('not.a_real_action','company','سبب واضح للطلب')$$, 'UNKNOWN_SENSITIVE_ACTION', 'unknown action rejected');
create temp table g(id uuid);
insert into g select public.request_permission('inventory.policy_change','company','تغيير وضع المخزون إلى المخزن الرئيسي');
select t.fails($$select public.request_permission('inventory.policy_change','company','طلب مكرر لنفس الصلاحية')$$, 'REQUEST_ALREADY_OPEN', 'duplicate open request is blocked');
select t.fails($$select public.set_inventory_policy(1, '{}', 1, true, false, (select id from g))$$, 'GRANT_REQUIRED', 'pending grant cannot be used');
select t.fails($$select public.decide_permission((select id from g), true, 30, 1)$$, 'SUPER_ADMIN_REQUIRED', 'admin cannot approve own request');

select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select public.decide_permission((select id from g), true, 30, 1);
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(public.set_inventory_policy(1, '{}', 1, true, false, (select id from g)) >= 2, 'approved grant allows the change');
select t.fails($$select public.set_inventory_policy(1, '{}', 2, true, false, (select id from g))$$, 'GRANT_REQUIRED', 'grant is consumed after one use');
select t.logout();
select t.ok((select status from public.permission_grants where id = (select id from g)) = 'used', 'grant status becomes used');
select t.ok(exists(select 1 from public.audit_logs where action = 'inventory.policy_changed'), 'policy change is audited');
select t.ok(exists(select 1 from public.audit_logs where action = 'permission.approved'), 'approval is audited');

-- G3: super admin passes without a grant.
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.ok(public.set_inventory_policy(4, array['30000000-0000-4000-8000-000000000003']::uuid[], 1, true, false, null) >= 3, 'super admin changes policy without grant');
select t.fails($$select public.set_inventory_policy(4, '{}', 1, true, false, null)$$, 'LOCATIONS_REQUIRED', 'mode 4 requires a location');
select t.fails($$select public.set_inventory_policy(9, '{}', 1, true, false, null)$$, 'INVALID_MODE', 'invalid mode rejected');

-- G4: a branch account can ask for a grant (the request screen is the branch's), and cannot decide its own request.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok((select public.request_permission('device.register','branch','سبب واضح للطلب')) is not null, 'a branch account can request a grant');
select t.fails($$select public.decide_permission((select id from public.permission_grants order by created_at desc limit 1), true)$$, 'SUPER_ADMIN_REQUIRED', 'a branch account cannot approve its own request');

-- G5: admin and super admin may change the normal role matrix; a branch account may not.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.fails($$select public.set_role_permission('stock_keeper','catalog.manage', false, null)$$, 'SUPER_ADMIN_REQUIRED', 'branch staff cannot edit the role matrix');
-- 0277 made the role matrix the super admin's alone: an admin is refused before its own row is even considered, so the
-- two changes below are made by the super admin and the admin's refusal is pinned instead of its success.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails($$select public.set_role_permission('stock_keeper','catalog.manage', false, null)$$, 'SUPER_ADMIN_REQUIRED', 'an admin cannot edit the role matrix either (0277)');
select t.fails($$select public.set_role_permission('admin','catalog.manage', false, null)$$, 'SUPER_ADMIN_REQUIRED', 'admin cannot edit its own role');
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select public.set_role_permission('stock_keeper','catalog.manage', false, null);
select t.ok((select not allowed from public.role_permissions where role = 'stock_keeper' and permission = 'catalog.manage'), 'super admin can revoke a permission from a normal role');
select public.set_role_permission('stock_keeper','catalog.manage', true, null);
select t.ok((select allowed from public.role_permissions where role = 'stock_keeper' and permission = 'catalog.manage'), 'super admin can grant a permission to a normal role');
select t.ok((select public.has_permission('catalog.manage')), 'super admin always has permission');
select public.set_role_permission('stock_keeper','catalog.manage', false, null);
-- 0163 lets the super admin tick and untick boxes on its own row, with a floor: the three permissions that keep the
-- shop administrable cannot be switched off. The assertion here used to expect SUPER_ADMIN_IS_FIXED for any permission,
-- which stopped being true when 0163 landed.
select t.fails($$select public.set_role_permission('super_admin','roles.manage', false, null)$$, 'SUPER_ADMIN_FLOOR', 'the super admin row keeps the permissions that administer the shop');
select public.set_role_permission('super_admin','catalog.manage', false, null);
select t.ok((select not allowed from public.role_permissions where role = 'super_admin' and permission = 'catalog.manage'), 'a super admin may untick a permission on its own row');
select public.set_role_permission('super_admin','catalog.manage', true, null);
select t.ok((select allowed from public.role_permissions where role = 'super_admin' and permission = 'catalog.manage'), 'and tick it back');
select t.fails($$select public.set_role_permission('stock_keeper','nope.nope', true, null)$$, 'UNKNOWN_PERMISSION', 'unknown permission rejected');
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.ok(not public.has_permission('catalog.manage'), 'stock keeper lost catalog.manage');
select t.ok(public.has_permission('stock.intake'), 'stock keeper keeps stock.intake');

-- G6: staff administration safety rules.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails($$select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000004','Cashier A','admin',null,true,null)$$, 'SUPER_ADMIN_REQUIRED', 'admin role is protected by the registry (super_admin level)');
select t.fails($$select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000002','Admin','cashier','20000000-0000-4000-8000-000000000001',true,null)$$, 'CANNOT_CHANGE_OWN_ROLE_OR_STATUS', 'cannot demote self');
select t.fails($$select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000001','X','admin',null,true,null)$$, 'SUPER_ADMIN_REQUIRED', 'admin cannot touch super admin');
select t.fails($$select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000004','Cashier A','cashier',null,true,null)$$, 'BRANCH_REQUIRED', 'branch required for cashier');
select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000004','Cashier A (renamed)','cashier','20000000-0000-4000-8000-000000000001',true,null);
select t.ok((select full_name from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000004') = 'Cashier A (renamed)', 'admin can rename staff');
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000007','Super Admin 2','admin',null,false,null);
select t.ok((select not active from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000007'), 'second super admin can be demoted while another remains');
select t.fails($$select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000001','Super Admin','cashier','20000000-0000-4000-8000-000000000001',true,null)$$, 'CANNOT_CHANGE_OWN_ROLE_OR_STATUS', 'super admin cannot demote self');
select t.logout();
update public.profiles set role = 'super_admin', active = true where id = 'aaaaaaaa-0000-4000-8000-000000000007';
select t.login('aaaaaaaa-0000-4000-8000-000000000007');
select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000001','Super Admin','admin',null,false,null);
select t.fails($$select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000007','Super Admin 2','cashier','20000000-0000-4000-8000-000000000001',true,null)$$, 'CANNOT_CHANGE_OWN_ROLE_OR_STATUS', 'last super admin cannot demote self');
select t.logout();
update public.profiles set role = 'super_admin', active = true where id = 'aaaaaaaa-0000-4000-8000-000000000001';
update public.profiles set role = 'admin' where id = 'aaaaaaaa-0000-4000-8000-000000000007';

-- G7: settings registry.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails($$select public.set_setting('pos.max_discount_percent', '15', null)$$, 'GRANT_REQUIRED', 'grant-level setting needs approval');
select t.ok(public.set_setting('returns.max_reprints', '5', null) = 1, 'free setting saved as version 1');
select t.ok(public.set_setting('returns.max_reprints', '6', null) = 2, 'second save creates version 2');
select t.fails($$select public.set_setting('returns.max_reprints', '1000', null)$$, 'SETTING_OUT_OF_RANGE', 'out of range rejected');
select t.fails($$select public.set_setting('returns.max_reprints', '"x"', null)$$, 'INVALID_SETTING_VALUE', 'wrong type rejected');
select t.fails($$select public.set_setting('unknown.key', '1', null)$$, 'UNKNOWN_SETTING', 'unknown key rejected');
select t.ok(public.get_setting('returns.max_reprints') = '6'::jsonb, 'latest version is read');
select t.ok(public.get_setting('pos.max_discount_percent') = '10'::jsonb, 'default is used when never set');

-- G8: device registry.
select t.fails($$select public.register_sync_device('POS-CAIRO-01','20000000-0000-4000-8000-000000000001', repeat('a',64), null)$$, 'GRANT_REQUIRED', 'device registration needs grant for admin');
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.fails($$select public.register_sync_device('x','20000000-0000-4000-8000-000000000001', repeat('a',64), null)$$, 'INVALID_DEVICE_ID', 'bad device id');
select t.fails($$select public.register_sync_device('POS-CAIRO-01','20000000-0000-4000-8000-000000000001', 'zz', null)$$, 'INVALID_TOKEN_HASH', 'bad token hash');
select public.register_sync_device('POS-CAIRO-01','20000000-0000-4000-8000-000000000001', repeat('a',64), null);
select t.ok((select count(*) from public.sync_devices_safe where id = 'POS-CAIRO-01') = 1, 'device visible through the safe view');
select t.ok(not exists(select 1 from information_schema.columns where table_name = 'sync_devices_safe' and column_name = 'token_hash'), 'safe view hides token hash');
select public.revoke_sync_device('POS-CAIRO-01');
-- 0222 revoked direct select on sync_devices from authenticated: the console reads the device registry through the
-- safe view, so the assertion reads it there too.
select t.ok((select not active from public.sync_devices_safe where id = 'POS-CAIRO-01'), 'device can be revoked');

-- G9: storefront edit authorisation follows the registry.
select t.logout();
select t.ok(public.can_edit_storefront_setting_for('aaaaaaaa-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','catalog'), 'admin edits catalog freely');
select t.ok(not public.can_edit_storefront_setting_for('aaaaaaaa-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','policies'), 'policies need a grant');
select t.ok(not public.can_edit_storefront_setting_for('aaaaaaaa-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','catalog'), 'cashier cannot edit catalog');
insert into public.storefront_edit_grants(company_id, profile_id, setting_key, granted_by, expires_at)
values ('10000000-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000002','policies','aaaaaaaa-0000-4000-8000-000000000001', now() + interval '1 hour');
select t.ok(public.can_edit_storefront_setting_for('aaaaaaaa-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','policies'), 'explicit time-boxed grant allows policies');
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select public.set_sensitive_action_level('storefront.catalog','grant_required');
select t.logout();
select t.ok(not public.can_edit_storefront_setting_for('aaaaaaaa-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','catalog'), 'super admin can tighten a storefront group');
select public.seed_company_storefront_governance('10000000-0000-4000-8000-000000000001');
update public.sensitive_actions set level = 'free' where action_key = 'storefront.catalog';

-- G10: grants expire.
insert into public.permission_grants(company_id, permission, scope, requested_by, approved_by, status, remaining_uses, expires_at, reason)
values ('10000000-0000-4000-8000-000000000001','device.register','company','aaaaaaaa-0000-4000-8000-000000000002','aaaaaaaa-0000-4000-8000-000000000001','approved',1, now() - interval '1 minute','انتهت الصلاحية');
select t.ok(public.expire_permission_grants() >= 1, 'stale approved grants are expired');
