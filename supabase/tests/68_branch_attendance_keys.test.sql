-- 68: a branch account holds the attendance keys the live company gives it - and not the ones it keeps closed.
--
-- The keys are written by 0252, and the whole matrix is pinned by name at the end: the live company and this tree
-- settled on the same fourteen keys for a branch, and a test that lets the list drift stops being evidence that
-- they still match.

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

-- The whole matrix a branch ends with, named one by one: the nine it always had, plus the four attendance keys
-- from 0252, plus attendance.clock from 0314 - punching the clock stopped being implied by a sign-in. Pinned by name because the live company and this tree have to answer the same question the same way.
-- reports.view left the list in 0305: the reports are the office's screens, not the till's.
select t.ok((select array_agg(permission order by permission) from public.role_permissions
              where role = 'branch' and allowed)
            = array['attendance.clock','attendance.dispute_decide','attendance.generate_absences','attendance.leave_decide',
                    'attendance.manage','branches.view','catalog.view','customers.create','customers.manage',
                    'sales.create','sales.return','sales.view','shifts.review','stock.transfer'],
  'a branch ends with exactly these fourteen keys, and nothing else');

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
