-- 0272: the attendance report counts a worked day once.
--
-- 0081 fixed this once: attendance_month_report counted every punch, so one normal day (a clock-in and a clock-out)
-- showed as two days in the green/blue/red columns. It counted one row per worked day instead, took the day's worst
-- colour, and kept a shift that closes after midnight on the day it started.
--
-- 0199 rebuilt the same function to scope it by branch and role, and the per-day counting did not survive the rewrite:
-- the live body counts each punch again. Measured on a full schema with the fixtures: one green clock-in and one green
-- clock-out on the same day report green_count = 2. Points stay per event on purpose - attendance_point_rules holds a
-- value for a clock-in and another for a clock-out - so only the day counts change.
--
-- This is 0199's body with 0081's counting restored, and nothing else touched: the role scoping (the `me` CTE, the
-- branch rule, the own-row rule) is carried through exactly as it is live.

create or replace function public.attendance_month_report(p_year integer, p_month integer, p_branch uuid default null::uuid, p_cumulative boolean default false)
 RETURNS TABLE(employee_id uuid, full_name text, branch_id uuid, green_count integer, blue_count integer, red_count integer, absence_count integer, points numeric, after_close_count integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with bounds as (
    select (make_timestamptz(p_year, p_month, 1, 0, 0, 0, 'Africa/Cairo')) as month_start,
           (make_timestamptz(p_year, p_month, 1, 0, 0, 0, 'Africa/Cairo') + interval '1 month') as month_end
  ), me as (
    select public.current_app_role()::text as role, public.current_branch_id() as branch_id, auth.uid() as id
  ), ev as (
    select e.employee_id, e.color, e.points, e.event_type, e.after_close, e.occurred_at,
           (select max(i.occurred_at) from public.attendance_events i
             where i.employee_id = e.employee_id and i.event_type = 'clock_in' and i.occurred_at <= e.occurred_at) as shift_start
      from public.attendance_events e, bounds b
     where e.occurred_at < b.month_end and (p_cumulative or e.occurred_at >= b.month_start)
       and (p_branch is null or e.branch_id = p_branch)
  ), dated as (
    -- the day a punch belongs to is the day its shift clocked in, so a shift that closes after midnight stays one day
    select employee_id, color, points, event_type, after_close,
           coalesce((shift_start at time zone 'Africa/Cairo')::date, (occurred_at at time zone 'Africa/Cairo')::date) as work_date
      from ev
  ), days as (
    -- one row per worked day: the worst colour of the day wins (red, then blue, then green)
    select distinct on (employee_id, work_date) employee_id, work_date, color
      from dated
     where event_type in ('clock_in','clock_out')
     order by employee_id, work_date,
              case color when 'red' then 1 when 'blue' then 2 when 'green' then 3 else 4 end
  ), ab as (
    select a.employee_id, a.points, a.kind
      from public.attendance_absences a, bounds b
     where a.absence_date < (b.month_end at time zone 'Africa/Cairo')::date and (p_cumulative or a.absence_date >= (b.month_start at time zone 'Africa/Cairo')::date)
       and (p_branch is null or a.branch_id = p_branch)
  )
  select p.id, p.full_name, p.branch_id,
         coalesce((select count(*) from days d where d.employee_id = p.id and d.color = 'green'), 0)::int,
         coalesce((select count(*) from days d where d.employee_id = p.id and d.color = 'blue'), 0)::int,
         coalesce((select count(*) from days d where d.employee_id = p.id and d.color = 'red'), 0)::int,
         coalesce((select count(*) from ab where ab.employee_id = p.id and ab.kind = 'unexcused'), 0)::int,
         -- points stay per event: attendance_point_rules stores a value for a clock-in and another for a clock-out
         coalesce((select sum(points) from dated where dated.employee_id = p.id), 0) + coalesce((select sum(points) from ab where ab.employee_id = p.id), 0),
         coalesce((select count(*) from dated where dated.employee_id = p.id and after_close), 0)::int
    from public.profiles p, me
   where p.company_id = public.current_company_id() and p.active and p.role <> 'super_admin'
     and (p_branch is null or p.branch_id = p_branch)
     and (case when me.role in ('super_admin','admin','accountant') then true
               when me.role = 'branch' then p.branch_id = me.branch_id
               else p.id = me.id end)
   order by 8 asc, p.full_name
$function$;
