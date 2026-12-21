-- 92: the store manager's one permission covers the store's content, and the editor asks once.
--
-- The account audit of 19 Dec found the store manager able to save branches and stock and unable to save the store's
-- own front page, and the screen taking nine seconds to open because it asked the database eleven times. 0283 puts the
-- homepage back at the level storefront.manage covers, and answers the whole matrix in one call.
--
-- This file proves three accounts against the same map: the store manager edits the content and not the policies, an
-- admin edits the same, and the warehouse edits nothing. It also proves the map says exactly what the single-key
-- function says, so a later change to one of them fails here.
select t.logout();

insert into auth.users(id, email) values ('aaaaaaaa-0000-4000-8000-000000000092', 'online92@test.local');
insert into public.profiles(id, company_id, branch_id, full_name, role)
values ('aaaaaaaa-0000-4000-8000-000000000092', '10000000-0000-4000-8000-000000000001', null, 'Store Manager 92', 'online_manager');

-- The permission the role is supposed to hold, as 0050 seeds it. Asserted rather than assumed: if the seed ever stops
-- carrying it, this is the file that says so.
select t.ok(exists(select 1 from public.role_permissions rp
                    where rp.company_id = '10000000-0000-4000-8000-000000000001'
                      and rp.role = 'online_manager' and rp.permission = 'storefront.manage' and rp.allowed),
  'the store manager role holds storefront.manage');

-- The map itself: eleven keys, no duplicates.
select t.login('aaaaaaaa-0000-4000-8000-000000000092');
create temp table map92 as select * from public.storefront_edit_map('10000000-0000-4000-8000-000000000001');
grant select on map92 to public;
select t.ok((select count(*) from map92) = 11, 'the map answers every storefront group in one call');
select t.ok((select count(distinct setting_key) from map92) = 11, 'no group is answered twice');

-- What the store manager may edit: the store's content, not the customer-facing policies.
select t.ok((select allowed from map92 where setting_key = 'homepage'), 'the store manager edits the front page');
select t.ok((select allowed from map92 where setting_key = 'brand'), 'the store manager edits the brand');
select t.ok((select allowed from map92 where setting_key = 'catalog'), 'the store manager edits the catalogue');
select t.ok((select allowed from map92 where setting_key = 'branches'), 'the store manager edits the branch display');
select t.ok(not (select allowed from map92 where setting_key = 'policies'), 'the store manager cannot change the published policies');

-- The map and the single-key answer are the same rule, key by key. The single-key function is the worker's door, not
-- an account's, so the comparison is made by the test's own role against the row the store manager already got.
select t.logout();
select t.ok((select bool_and(m.allowed = public.can_edit_storefront_setting_for('aaaaaaaa-0000-4000-8000-000000000092', '10000000-0000-4000-8000-000000000001', m.setting_key)) from map92 m),
  'the one call agrees with the per-key answer for the store manager');

-- An admin: the same content, and still not the policies.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select bool_and(allowed) from public.storefront_edit_map('10000000-0000-4000-8000-000000000001') where setting_key <> 'policies'),
  'an admin edits every group except the policies');
select t.ok(not (select allowed from public.storefront_edit_map('10000000-0000-4000-8000-000000000001') where setting_key = 'policies'),
  'an admin cannot change the published policies either');

-- The level the homepage was put back to is the level the other store sections already had, and it is not an open
-- door: an account without storefront.manage reads false for the homepage, exactly like every other key.
select t.ok(
  (select level from public.sensitive_actions where action_key = 'storefront.homepage')
    = (select level from public.sensitive_actions where action_key = 'storefront.brand'),
  'the homepage sits at the same level as the store sections the manager already edits');

-- The warehouse holds no storefront permission at all: every key is closed to it.
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.ok(not (select bool_or(allowed) from public.storefront_edit_map('10000000-0000-4000-8000-000000000001')),
  'the warehouse edits nothing in the store');
select t.ok(not (select allowed from public.storefront_edit_map('10000000-0000-4000-8000-000000000001') where setting_key = 'homepage'),
  'the warehouse cannot edit the front page');

-- A branch account and a cashier hold no storefront permission either: the homepage is shut to them as well.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.ok(not (select bool_or(allowed) from public.storefront_edit_map('10000000-0000-4000-8000-000000000001')),
  'a branch account edits nothing in the store, the homepage included');
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok(not (select bool_or(allowed) from public.storefront_edit_map('10000000-0000-4000-8000-000000000001')),
  'a cashier edits nothing in the store, the homepage included');

select t.logout();
