-- 0272 rollback: put attendance_month_report back exactly as it is live (0199's body, per-punch counting).
--
-- Safe to run more than once: the function is create or replace and no table is altered.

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
    select e.employee_id, e.color, e.points, e.event_type, e.after_close
      from public.attendance_events e, bounds b
     where e.occurred_at < b.month_end and (p_cumulative or e.occurred_at >= b.month_start)
       and (p_branch is null or e.branch_id = p_branch)
  ), ab as (
    select a.employee_id, a.points, a.kind
      from public.attendance_absences a, bounds b
     where a.absence_date < (b.month_end at time zone 'Africa/Cairo')::date and (p_cumulative or a.absence_date >= (b.month_start at time zone 'Africa/Cairo')::date)
       and (p_branch is null or a.branch_id = p_branch)
  )
  select p.id, p.full_name, p.branch_id,
         coalesce((select count(*) from ev where ev.employee_id = p.id and ev.event_type in ('clock_in','clock_out') and ev.color = 'green'), 0)::int,
         coalesce((select count(*) from ev where ev.employee_id = p.id and ev.event_type in ('clock_in','clock_out') and ev.color = 'blue'), 0)::int,
         coalesce((select count(*) from ev where ev.employee_id = p.id and ev.event_type in ('clock_in','clock_out') and ev.color = 'red'), 0)::int,
         coalesce((select count(*) from ab where ab.employee_id = p.id and ab.kind = 'unexcused'), 0)::int,
         coalesce((select sum(points) from ev where ev.employee_id = p.id), 0) + coalesce((select sum(points) from ab where ab.employee_id = p.id), 0),
         coalesce((select count(*) from ev where ev.employee_id = p.id and ev.after_close), 0)::int
    from public.profiles p, me
   where p.company_id = public.current_company_id() and p.active and p.role <> 'super_admin'
     and (p_branch is null or p.branch_id = p_branch)
     and (case when me.role in ('super_admin','admin','accountant') then true
               when me.role = 'branch' then p.branch_id = me.branch_id
               else p.id = me.id end)
   order by 8 asc, p.full_name
$function$;
