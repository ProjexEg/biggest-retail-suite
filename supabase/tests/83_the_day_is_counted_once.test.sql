-- 83: the attendance report counts a worked day once.
--
-- 0081 made attendance_month_report count one row per worked day; 0199 rebuilt the function to scope it by branch and
-- role and the per-day counting did not survive. On a full schema a green clock-in and a green clock-out on the same
-- day reported two green days. 0272 restores the counting and keeps 0199's scoping.
--
-- The suite shares one database, so the test measures the change a worked day makes rather than an absolute figure.

-- The worked day sits two days back in Cairo time, and the report is read for the month that day belongs to: on the
-- first days of a month "two days ago" is last month, and a report on the current month then counts nothing.
create temp table d83 as select (now() at time zone 'Africa/Cairo')::date - 2 as day;
grant select on d83 to public;

select t.login('aaaaaaaa-0000-4000-8000-000000000002');
create temp table report83_before as
  select green_count + blue_count + red_count as days
    from public.attendance_month_report(extract(year from (select day from d83))::int,
                                       extract(month from (select day from d83))::int)
   where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004';

select t.logout();

-- One worked day: on time in and out. The colour itself is computed by the events' own trigger, so the test does not
-- set it; what is being proved is how many days the report counts, not what colour the day got.
insert into public.attendance_events(id,company_id,branch_id,employee_id,device_id,event_type,occurred_at,clock_source,points)
values
  ('ee000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000004','till','clock_in',  ((select day from d83) + time '09:00') at time zone 'Africa/Cairo','branch-pos',1),
  ('ee000000-0000-4000-8000-000000000102','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000004','till','clock_out', ((select day from d83) + time '17:00') at time zone 'Africa/Cairo','branch-pos',1);

select t.login('aaaaaaaa-0000-4000-8000-000000000002');

select t.ok(
  (select green_count + blue_count + red_count from public.attendance_month_report(extract(year from (select day from d83))::int,
                                                                                  extract(month from (select day from d83))::int)
    where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004')
  - (select days from report83_before) = 1,
  'a clock-in and a clock-out on one worked day add one day, not two');

-- The scoping 0199 added is still there: a cashier sees their own row only.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');

select t.ok(
  (select count(*) from public.attendance_month_report(extract(year from (select day from d83))::int,
                                                       extract(month from (select day from d83))::int)) = 1,
  'a cashier reads only their own row');
