-- 0127: attendance points either restart with the period or carry through the year, per the company's setting.
-- attendance.accumulation was a dropdown with nothing reading it. It now decides the window the points are summed over.

drop function if exists public.admin_attendance_report(date, date, uuid);

CREATE OR REPLACE FUNCTION public.admin_attendance_report(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(employee_id uuid, full_name text, branch_name text, days_present integer, late_count integer, early_leave_count integer, overtime_count integer, unexcused_absences integer, excused_absences integer, points numeric, warning boolean, escalate boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid := p_branch; me uuid := auth.uid(); f timestamptz; t timestamptz; ev_from timestamptz;
begin
  if c is null or r is null then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 400 then raise exception 'RANGE_TOO_LARGE'; end if;
  if r not in ('super_admin','admin','accountant') then b := (select pr.branch_id from public.profiles pr where pr.id = me); end if;
  f := p_from::timestamp at time zone 'Africa/Cairo';
  -- Points either restart with each period or carry through the year, per the company's setting. The setting was a
  -- dropdown nobody read; it now decides where the event window starts.
  ev_from := case when coalesce(public.get_setting('attendance.accumulation') #>> '{}', 'monthly') = 'cumulative'
                  then date_trunc('year', f) else f end;
  t := (p_to + 1)::timestamp at time zone 'Africa/Cairo';
  return query
  select p.id, p.full_name, br.name,
         coalesce(e.days, 0)::integer, coalesce(e.late, 0)::integer, coalesce(e.early, 0)::integer, coalesce(e.ot, 0)::integer,
         coalesce(a.unexcused, 0)::integer, coalesce(a.excused, 0)::integer, (coalesce(e.pts, 0) + coalesce(a.pts, 0))::numeric,
         -- The two thresholds the settings screen has always shown: a warning line and the line where the report goes up.
         (coalesce(e.pts, 0) + coalesce(a.pts, 0)) <= public.setting_number('attendance.warning_threshold', -4),
         (coalesce(e.pts, 0) + coalesce(a.pts, 0)) <= public.setting_number('attendance.report_threshold', -8)
    from public.profiles p
    left join public.branches br on br.id = p.branch_id
    left join lateral (
      select count(distinct (ev.occurred_at at time zone 'Africa/Cairo')::date) filter (where ev.event_type = 'clock_in') as days,
             count(*) filter (where ev.rule_key = 'clock_in_late') as late,
             count(*) filter (where ev.rule_key = 'clock_out_early') as early,
             count(*) filter (where ev.rule_key = 'clock_out_overtime') as ot,
             sum(ev.points) as pts
        from public.attendance_events ev where ev.employee_id = p.id and ev.occurred_at >= ev_from and ev.occurred_at < t) e on true
    left join lateral (
      select count(*) filter (where ab.kind = 'unexcused') as unexcused,
             count(*) filter (where ab.kind <> 'unexcused') as excused,
             sum(ab.points) as pts
        from public.attendance_absences ab where ab.employee_id = p.id and ab.absence_date between p_from and p_to) a on true
   where p.company_id = c and p.active and p.role::text <> 'super_admin' and (b is null or p.branch_id = b)
     and (r in ('super_admin','admin','accountant','branch_manager') or p.id = me)
   order by 10 desc, 2;
end $function$

