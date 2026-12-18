-- 0199: attendance is read where the person stands, not across the company.
--
-- The stock keeper opened the attendance screen and saw the branches' clock-ins. Every attendance policy gave any
-- non-manager the rows of their branch, and the stock keeper's profile carries a branch, so his read reached the whole
-- branch's attendance. His own record is what he needs, and the branch's is what a branch login needs.
--
-- The scope, in one place, for every role:
--   super_admin, admin, accountant  the whole company (accountant reads it for payroll)
--   branch                          its own branch
--   everyone else                   their own record only
-- The web console, the month report and the till read through these, so the three agree. The till keeps showing its
-- branch's attendance because the till belongs to the branch and its staff clock in on it.

drop policy if exists company_isolation_attendance on public.attendance_events;
create policy company_isolation_attendance on public.attendance_events for select using (
  company_id = public.current_company_id() and (
    public.current_app_role() in ('super_admin','admin','accountant')
    or (public.current_app_role() = 'branch' and branch_id = public.current_branch_id())
    or employee_id = auth.uid()
  )
);

drop policy if exists attendance_absences_read on public.attendance_absences;
create policy attendance_absences_read on public.attendance_absences for select using (
  company_id = public.current_company_id() and (
    public.current_app_role() in ('super_admin','admin','accountant')
    or (public.current_app_role() = 'branch' and branch_id = public.current_branch_id())
    or employee_id = auth.uid()
  )
);

drop policy if exists attendance_leaves_read on public.attendance_leaves;
create policy attendance_leaves_read on public.attendance_leaves for select using (
  company_id = public.current_company_id() and (
    public.current_app_role() in ('super_admin','admin','accountant')
    or (public.current_app_role() = 'branch' and branch_id = public.current_branch_id())
    or employee_id = auth.uid()
  )
);

drop policy if exists attendance_disputes_read on public.attendance_disputes;
create policy attendance_disputes_read on public.attendance_disputes for select using (
  company_id = public.current_company_id() and (
    public.current_app_role() in ('super_admin','admin','accountant')
    or (public.current_app_role() = 'branch' and branch_id = public.current_branch_id())
    or employee_id = auth.uid()
  )
);

-- The month report lists people, not just their events. It kept the branch arm for every non-manager, so a stock keeper
-- read a row for every person in his branch. It now follows the same scope as the policies above.
create or replace function public.attendance_month_report(p_year integer, p_month integer, p_branch uuid default null, p_cumulative boolean default false)
returns table(employee_id uuid, full_name text, branch_id uuid, green_count integer, blue_count integer, red_count integer, absence_count integer, points numeric, after_close_count integer)
language sql stable security invoker set search_path = public as $$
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
$$;
grant execute on function public.attendance_month_report(integer,integer,uuid,boolean) to authenticated;
