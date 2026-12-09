-- 0030: report aggregates computed in the database over the whole selected period.
-- Both functions run with the caller's rights (RLS applies) and force the caller's branch for non-admin roles.

create or replace function public.admin_attendance_report(p_from date, p_to date, p_branch uuid default null)
returns table(employee_id uuid, full_name text, branch_name text, days_present integer, late_count integer, early_leave_count integer,
              overtime_count integer, unexcused_absences integer, excused_absences integer, points numeric)
language plpgsql stable security invoker set search_path = public as $$
declare c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid := p_branch; me uuid := auth.uid(); f timestamptz; t timestamptz;
begin
  if c is null or r is null then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 400 then raise exception 'RANGE_TOO_LARGE'; end if;
  if r not in ('super_admin','admin','accountant') then b := (select pr.branch_id from public.profiles pr where pr.id = me); end if;
  f := p_from::timestamp at time zone 'Africa/Cairo';
  t := (p_to + 1)::timestamp at time zone 'Africa/Cairo';
  return query
  select p.id, p.full_name, br.name,
         coalesce(e.days, 0)::integer, coalesce(e.late, 0)::integer, coalesce(e.early, 0)::integer, coalesce(e.ot, 0)::integer,
         coalesce(a.unexcused, 0)::integer, coalesce(a.excused, 0)::integer, (coalesce(e.pts, 0) + coalesce(a.pts, 0))::numeric
    from public.profiles p
    left join public.branches br on br.id = p.branch_id
    left join lateral (
      select count(distinct (ev.occurred_at at time zone 'Africa/Cairo')::date) filter (where ev.event_type = 'clock_in') as days,
             count(*) filter (where ev.rule_key = 'clock_in_late') as late,
             count(*) filter (where ev.rule_key = 'clock_out_early') as early,
             count(*) filter (where ev.rule_key = 'clock_out_overtime') as ot,
             sum(ev.points) as pts
        from public.attendance_events ev where ev.employee_id = p.id and ev.occurred_at >= f and ev.occurred_at < t) e on true
    left join lateral (
      select count(*) filter (where ab.kind = 'unexcused') as unexcused,
             count(*) filter (where ab.kind <> 'unexcused') as excused,
             sum(ab.points) as pts
        from public.attendance_absences ab where ab.employee_id = p.id and ab.absence_date between p_from and p_to) a on true
   where p.company_id = c and p.active and p.role::text <> 'super_admin' and (b is null or p.branch_id = b)
     and (r in ('super_admin','admin','accountant','branch_manager') or p.id = me)
   order by 10 desc, 2;
end $$;
revoke all on function public.admin_attendance_report(date,date,uuid) from public, anon;
grant execute on function public.admin_attendance_report(date,date,uuid) to authenticated;

create or replace function public.admin_expense_report(p_from date, p_to date, p_branch uuid default null)
returns table(category text, total_minor bigint, entries bigint)
language plpgsql stable security invoker set search_path = public as $$
declare c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid := p_branch; f timestamptz; t timestamptz;
begin
  if c is null or r is null or r not in ('super_admin','admin','accountant','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 400 then raise exception 'RANGE_TOO_LARGE'; end if;
  if r = 'branch_manager' then b := (select pr.branch_id from public.profiles pr where pr.id = auth.uid()); end if;
  f := p_from::timestamp at time zone 'Africa/Cairo';
  t := (p_to + 1)::timestamp at time zone 'Africa/Cairo';
  return query
  select x.category, sum(x.amount_minor)::bigint, count(*)::bigint
    from public.expenses x
   where x.company_id = c and x.created_at >= f and x.created_at < t and (b is null or x.branch_id = b)
   group by x.category order by 2 desc, 1;
end $$;
revoke all on function public.admin_expense_report(date,date,uuid) from public, anon;
grant execute on function public.admin_expense_report(date,date,uuid) to authenticated;

notify pgrst, 'reload schema';
