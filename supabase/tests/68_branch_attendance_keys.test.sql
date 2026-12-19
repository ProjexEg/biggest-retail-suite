-- 68: a branch account holds the attendance keys the live company gives it - and not the ones it keeps closed.
--
-- The keys are written by 0252, which is why this file asserts the four and the two it must leave alone, rather than
-- the whole matrix: the rest of the matrix is the company's to change, and a test that pinned all of it would fail
-- the first time somebody granted a branch a new key on purpose.

select t.logout();

select t.ok((select count(*) from public.role_permissions
              where role = 'branch'
                and permission in ('attendance.manage','attendance.leave_decide','attendance.dispute_decide','attendance.generate_absences')
                and allowed) = 4,
  'a branch holds the four attendance keys');

-- 0253: the online queue stays the online manager's, so a branch does not hold orders.manage.
select t.ok((select coalesce(bool_or(allowed), false) = false from public.role_permissions
              where role = 'branch' and permission = 'orders.manage'),
  'a branch does not hold orders.manage');

-- The whole matrix a branch ends with: the ten it always had, plus the four attendance keys from 0252.
select t.ok((select count(*) from public.role_permissions where role = 'branch' and allowed) = 14,
  'a branch ends with fourteen keys');

select t.ok((select coalesce(bool_or(allowed), false) = false from public.role_permissions
              where role = 'branch' and permission = 'attendance.view_all'),
  'a branch does not read every branch''s attendance');

select t.ok((select coalesce(bool_or(allowed), false) = false from public.role_permissions
              where role = 'branch' and permission = 'attendance.recalculate'),
  'a branch does not recompute the points');

-- The point of the keys: a branch account holds attendance.manage in its session ...
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.ok(public.has_permission('attendance.manage'), 'the branch session holds attendance.manage');

-- ... and still cannot decide an absence for its staff: 0215's rule is the function's, not the key's.
select t.fails(format($$select public.mark_absence('%s', (now() at time zone 'Africa/Cairo')::date - 1, 'unexcused', 'غياب بدون إذن')$$,
  'aaaaaaaa-0000-4000-8000-000000000004'), 'FORBIDDEN', 'a branch holding the key still cannot mark an absence');

-- The office can.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(public.mark_absence('aaaaaaaa-0000-4000-8000-000000000004', (now() at time zone 'Africa/Cairo')::date - 1, 'unexcused', 'غياب بدون إذن') is not null,
  'the office marks the absence');
select t.logout();
