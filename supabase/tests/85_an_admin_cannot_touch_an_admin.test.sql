-- 85: an admin cannot switch off another admin.
--
-- 0050's guard fired only when the role changed, so an admin could deactivate a peer admin with no grant and no super
-- admin (proved on a full schema before 0274). The guard now fires on any change to an admin's row; a super admin is
-- unaffected, and an ordinary branch account is still editable by an admin.

-- The peer: the fixtures seed one admin, so a second one is made here.
select t.logout();
update public.profiles set role = 'admin', branch_id = null where id = 'aaaaaaaa-0000-4000-8000-000000000007';

select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(public.current_app_role()::text = 'admin', 'the caller is a plain admin');

select t.fails(
  $q$select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000007','Second Admin','admin',null,false,null)$q$,
  'SUPER_ADMIN_REQUIRED',
  'an admin cannot deactivate another admin');

select t.ok(
  (select active from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000007') = true,
  'the other admin is still active after the refused change');

-- A branch account is still the admin's to edit: the guard is about admins, not about the staff screen.
select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000003','Branch Staff Renamed','branch','20000000-0000-4000-8000-000000000001',true,null);
select t.ok(
  (select full_name from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000003') = 'Branch Staff Renamed',
  'an admin still edits an ordinary branch account');

-- And a super admin still can.
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000007','Second Admin','admin',null,false,null);
select t.ok(
  (select active from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000007') = false,
  'a super admin deactivates the admin');

select t.logout();
