-- Attendance: shifts, colours/points, absences, report, month close, append-only corrections.
select t.logout();
-- Two finished months ago (Cairo) so closing is allowed: base = 2nd day of that month.
create temp table d as select (date_trunc('month', now() at time zone 'Africa/Cairo') - interval '2 months')::date + 1 as base;
grant select on d to public;

select t.login('aaaaaaaa-0000-4000-8000-000000000002');
create temp table shift_id(id uuid);
insert into shift_id select public.save_shift_template(null, null, 'وردية صباحية', '09:00', '17:00', 10, 10, true);
select t.fails($$select public.save_shift_template(null, null, 'x', '09:00', '17:00', 10, 10, true)$$, 'INVALID_NAME', 'shift name validated');
select t.fails($$select public.save_shift_template(null, null, 'وردية', '09:00', '17:00', 500, 10, true)$$, 'INVALID_GRACE', 'grace validated');
select public.set_employee_schedule('aaaaaaaa-0000-4000-8000-000000000004',
  (select jsonb_agg(jsonb_build_object('weekday', w, 'schedule_id', (select id from shift_id), 'off_day', false)) from generate_series(0,6) w));
select t.fails($$select public.set_employee_schedule('aaaaaaaa-0000-4000-8000-000000000004', '[{"weekday":1,"off_day":false}]'::jsonb)$$, 'SHIFT_REQUIRED_FOR_WORKING_DAY', 'working day needs a shift');
select public.set_employee_schedule('aaaaaaaa-0000-4000-8000-000000000004',
  (select jsonb_agg(jsonb_build_object('weekday', w, 'schedule_id', (select id from shift_id), 'off_day', false)) from generate_series(0,6) w));
select t.ok((select count(*) from public.employee_weekly_schedule where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004') = 7, 'weekly schedule stored');

-- Day 1: on time in (+1 green), early leave (-2 red).  Day 2: late in (-2 red).
select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000004', 'clock_in', ((select base from d) + time '09:05') at time zone 'Africa/Cairo', 'admin-web', 'تسجيل يدوي من الإدارة');
select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000004', 'clock_out', ((select base from d) + time '16:00') at time zone 'Africa/Cairo', 'admin-web', 'تسجيل يدوي من الإدارة');
select t.fails($$select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000004', 'clock_out', now(), 'admin-web', 'خروج مكرر')$$, 'NOT_CLOCKED_IN', 'clock out without clock in is rejected');
select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000004', 'clock_in', ((select base from d) + 1 + time '09:30') at time zone 'Africa/Cairo', 'admin-web', 'تسجيل يدوي من الإدارة');
select t.fails($$select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000004', 'clock_in', now(), 'admin-web', 'دخول مكرر')$$, 'ALREADY_CLOCKED_IN', 'double clock-in is rejected');
select t.fails($$select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000004', 'clock_in', now() + interval '2 hours', 'admin-web', 'مستقبل')$$, 'FUTURE_TIME_NOT_ALLOWED', 'future time is rejected');
select t.fails($$select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000004', 'clock_out', now() - interval '1 day', 'admin-web', null)$$, 'REASON_REQUIRED_FOR_MANUAL_TIME', 'manual time needs a reason');
select t.logout();
select t.ok((select array_agg(color order by occurred_at) from public.attendance_events where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004') = array['green','red','red'], 'colours: green / red / red');
select t.ok((select array_agg(points order by occurred_at) from public.attendance_events where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004') = array[1,-2,-2]::numeric[], 'points: +1 / -2 / -2');

-- Absence: unexcused costs the configured points, excused costs none.
-- 0215 took attendance.manage away from the branch role: a branch corrects a punch and asks, the office decides leave
-- and absences. So the office marks the absence, and the branch account is refused outright.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.fails($$select public.mark_absence('aaaaaaaa-0000-4000-8000-000000000004', (select base from d) + 2, 'unexcused', 'غياب بدون إذن')$$, 'FORBIDDEN', 'a branch account cannot mark an absence (0215)');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select public.mark_absence('aaaaaaaa-0000-4000-8000-000000000004', (select base from d) + 2, 'unexcused', 'غياب بدون إذن');
select public.mark_absence('aaaaaaaa-0000-4000-8000-000000000004', (select base from d) + 3, 'excused_leave', 'إجازة معتمدة');
select t.fails($$select public.mark_absence('aaaaaaaa-0000-4000-8000-000000000004', (select base from d) + 2, 'unexcused', 'تكرار')$$, 'ABSENCE_ALREADY_RECORDED', 'duplicate absence blocked');
-- 0223 makes profiles self + office, and the month report is security invoker: read by a branch account it can only
-- return that account's own row. The office reads the branch, and the branch's own view is asserted separately.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select absence_count from public.attendance_month_report(extract(year from (select base from d))::int, extract(month from (select base from d))::int, '20000000-0000-4000-8000-000000000001', false) where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004') = 1, 'report counts the unexcused absence only');
select t.ok((select points from public.attendance_month_report(extract(year from (select base from d))::int, extract(month from (select base from d))::int, '20000000-0000-4000-8000-000000000001', false) where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004') = -7, 'month total = +1 -2 -2 -4 = -7');
select t.ok((select count(*) from public.attendance_month_report(extract(year from (select base from d))::int, extract(month from (select base from d))::int, '20000000-0000-4000-8000-000000000001', false)) = 3, 'the branch month holds manager, cashier and stock keeper');
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.ok((select count(*) from public.attendance_month_report(extract(year from (select base from d))::int, extract(month from (select base from d))::int, null, false)) = 1, 'a branch account reads only its own row (0223)');

-- 3 greens + 1 red = +1 (the example from section 4.9).
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select public.save_shift_template((select id from shift_id), null, 'وردية صباحية', '09:00', '17:00', 10, 10, true);
select public.set_employee_schedule('aaaaaaaa-0000-4000-8000-000000000005',
  (select jsonb_agg(jsonb_build_object('weekday', w, 'schedule_id', (select id from shift_id), 'off_day', false)) from generate_series(0,6) w));
select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000005', 'clock_in', ((select base from d) + 5 + time '09:00') at time zone 'Africa/Cairo', 'admin-web', 'سجل يدوي');
select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000005', 'clock_out', ((select base from d) + 5 + time '17:00') at time zone 'Africa/Cairo', 'admin-web', 'سجل يدوي');
select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000005', 'clock_in', ((select base from d) + 6 + time '09:10') at time zone 'Africa/Cairo', 'admin-web', 'سجل يدوي');
select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000005', 'clock_out', ((select base from d) + 6 + time '17:30') at time zone 'Africa/Cairo', 'admin-web', 'سجل يدوي');
select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000005', 'clock_in', ((select base from d) + 7 + time '10:00') at time zone 'Africa/Cairo', 'admin-web', 'سجل يدوي');
select t.ok((select points from public.attendance_month_report(extract(year from (select base from d))::int, extract(month from (select base from d))::int) where employee_id = 'aaaaaaaa-0000-4000-8000-000000000005') = 1, 'three green (in-grace, on-time out, overtime=blue 0) and one red nets +1');

-- Editable rules apply to the next event.
select public.save_attendance_rule('clock_in_late', 'red', -3, true);
select t.fails($$select public.save_attendance_rule('clock_in_late', 'purple', -3, true)$$, 'INVALID_COLOR', 'colour validated');
select t.fails($$select public.save_attendance_rule('bogus', 'red', -3, true)$$, 'UNKNOWN_RULE', 'rule key validated');
select t.fails($$select public.save_attendance_rule('clock_in_late', 'red', -500, true)$$, 'INVALID_POINTS', 'points validated');
select t.logout();
select t.ok((select version from public.attendance_point_rules where rule_key = 'clock_in_late' order by version desc limit 1) = 2, 'rule edit creates a new version (history kept)');

-- Month close: later changes need the sensitive grant; events are append-only.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails($$select public.close_attendance_month(extract(year from now())::int, extract(month from now())::int)$$, 'MONTH_NOT_FINISHED', 'current month cannot be closed');
select public.close_attendance_month(extract(year from (select base from d))::int, extract(month from (select base from d))::int);
select t.fails($$select public.close_attendance_month(extract(year from (select base from d))::int, extract(month from (select base from d))::int)$$, 'MONTH_ALREADY_CLOSED', 'month closes once');
select t.fails($$select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000005', 'clock_out', ((select base from d) + 7 + time '17:00') at time zone 'Africa/Cairo', 'admin-web', 'بعد الإغلاق')$$, 'GRANT_REQUIRED', 'closed month needs grant for admin');
create temp table ev(id uuid);
insert into ev select id from public.attendance_events where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004' and color = 'red' order by occurred_at limit 1;
grant select on ev to public;
select t.fails($$select public.correct_attendance((select id from ev), 2, 'تصحيح بعد مراجعة الإدارة', null)$$, 'GRANT_REQUIRED', 'correction in closed month needs grant');
select t.logout();
select t.fails($$update public.attendance_events set points = 0$$, 'ATTENDANCE_IS_APPEND_ONLY', 'attendance cannot be updated');
select t.fails($$delete from public.attendance_events$$, 'ATTENDANCE_IS_APPEND_ONLY', 'attendance cannot be deleted');
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select public.correct_attendance((select id from ev), 2, 'تصحيح بعد مراجعة الإدارة', null);
select t.ok((select points from public.attendance_month_report(extract(year from (select base from d))::int, extract(month from (select base from d))::int) where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004') = -5, 'correction (+2) is reflected without editing the original row');

-- Cumulative mode includes earlier months.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select points from public.attendance_month_report(extract(year from now())::int, extract(month from now())::int, null, true) where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004') = -5, 'cumulative report carries previous months');
select t.ok((select points from public.attendance_month_report(extract(year from now())::int, extract(month from now())::int, null, false) where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004') = 0, 'monthly report restarts from zero');
