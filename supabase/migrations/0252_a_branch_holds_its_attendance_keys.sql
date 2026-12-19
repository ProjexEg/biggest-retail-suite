-- 0252: a branch account holds the attendance keys the live company gives it.
--
-- Measured, not assumed: a chain of every migration on a fresh database leaves role 'branch' with ten keys and no
-- attendance key at all, while the live company's matrix gives the same role four of them (attendance.manage,
-- attendance.leave_decide, attendance.dispute_decide, attendance.generate_absences) and keeps attendance.view_all
-- closed. The seeder that writes those defaults (0161, seed_company_governance) only runs for a company created
-- through it, so a database built from the migrations alone never got them - and a branch account signed into the
-- till held a session with no attendance key.
--
-- This adds exactly those four and nothing else: attendance.view_all stays closed (a branch reads its own branch's
-- attendance, not every branch's) and attendance.recalculate stays closed (recomputing points is the office's).
--
-- 0215 turned attendance.manage off for a branch on purpose, and the live company has it on. Both rules can hold at
-- once, because they guard different things: the key says a branch may correct a punch and ask for what it cannot
-- decide, and mark_absence below keeps deciding an absence in the office. Granting the key alone let a branch record
-- an absence for its staff, which the attendance suite caught.
--
-- Safe to run more than once: the rows are upserted, and only an explicit false is turned into true.

begin;

insert into public.role_permissions (company_id, role, permission, allowed)
select c.id, 'branch'::public.app_role, k.permission, true
  from public.companies c
  cross join (values
    ('attendance.manage'),
    ('attendance.leave_decide'),
    ('attendance.dispute_decide'),
    ('attendance.generate_absences')
  ) as k(permission)
on conflict (company_id, role, permission) do update set allowed = true;

-- mark_absence: the office decides an absence, whatever keys a branch holds.
--
-- This is 0145's definition with the role list put back to the office. The key check stays, so the office account
-- still has to hold attendance.manage to do it.
create or replace function public.mark_absence(p_employee uuid, p_date date, p_kind text, p_reason text)
returns uuid language plpgsql security definer set search_path = 'public' as $function$
declare br uuid; pts numeric := 0; v_id uuid; y integer := extract(year from p_date)::int; m integer := extract(month from p_date)::int;
begin
  if public.current_app_role() not in ('super_admin','admin') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  select branch_id into br from public.profiles where id = p_employee and company_id = public.current_company_id() and active;
  if not found then raise exception 'INVALID_EMPLOYEE'; end if;
  if p_kind not in ('unexcused','excused_leave','holiday') then raise exception 'INVALID_ABSENCE_KIND'; end if;
  if p_date > (now() at time zone 'Africa/Cairo')::date then raise exception 'FUTURE_DATE_NOT_ALLOWED'; end if;
  if exists (select 1 from public.attendance_month_closures where company_id = public.current_company_id() and year = y and month = m) and public.current_app_role() <> 'super_admin' then
    raise exception 'MONTH_CLOSED';
  end if;
  if p_kind = 'unexcused' then
    select points into pts from public.attendance_point_rules where company_id = public.current_company_id() and rule_key = 'absence' and active order by version desc limit 1;
  end if;
  insert into public.attendance_absences(company_id, branch_id, employee_id, absence_date, kind, points, reason, created_by)
  values (public.current_company_id(), br, p_employee, p_date, p_kind, coalesce(pts,0), trim(p_reason), auth.uid()) returning id into v_id;
  perform public.write_audit('attendance.absence_marked', 'attendance_absence', v_id::text, null, jsonb_build_object('employee', p_employee, 'date', p_date, 'kind', p_kind), br);
  return v_id;
exception when unique_violation then raise exception 'ABSENCE_ALREADY_RECORDED';
end $function$;

revoke all on function public.mark_absence(uuid,date,text,text) from public, anon;
grant execute on function public.mark_absence(uuid,date,text,text) to authenticated;

-- The other three keys are decisions the office makes (0215: a branch asks, the office decides). Each function
-- keeps its permission check and gains the role, so holding the key is not the same as being the office.
create or replace function public.decide_attendance_leave(p_id uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare l public.attendance_leaves%rowtype;
begin
  if public.current_app_role()::text not in ('super_admin','admin') or not public.has_permission('attendance.leave_decide') then raise exception 'FORBIDDEN'; end if;
  select * into l from public.attendance_leaves where id = p_id and company_id = public.current_company_id() for update;
  if not found then raise exception 'LEAVE_NOT_FOUND'; end if;
  if l.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;
  if l.employee_id = auth.uid() then raise exception 'CANNOT_DECIDE_OWN_REQUEST'; end if;
  if public.current_app_role()::text not in ('super_admin','admin') and l.branch_id is distinct from (select pr.branch_id from public.profiles pr where pr.id = auth.uid()) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if not p_approve and coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'REASON_REQUIRED'; end if;
  update public.attendance_leaves set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decision_reason = nullif(trim(p_reason), '') where id = p_id;
  perform public.write_audit('attendance.leave_decided', 'attendance_leave', p_id::text, jsonb_build_object('status', 'pending'), jsonb_build_object('status', case when p_approve then 'approved' else 'rejected' end, 'reason', p_reason), l.branch_id);
  perform public.emit_notification(l.company_id, 'leave.decided', 'info', case when p_approve then 'تمت الموافقة على طلبك' else 'تم رفض طلبك' end, coalesce(p_reason, ''),
    '{}', null, l.employee_id, 'attendance_leave', p_id::text, 'attendance', 'leave-decision:' || p_id::text);
end $$;

create or replace function public.decide_attendance_dispute(p_id uuid, p_accept boolean, p_points_delta numeric default null, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare d public.attendance_disputes%rowtype;
begin
  if public.current_app_role()::text not in ('super_admin','admin') or not public.has_permission('attendance.dispute_decide') then raise exception 'FORBIDDEN'; end if;
  select * into d from public.attendance_disputes where id = p_id and company_id = public.current_company_id() for update;
  if not found then raise exception 'DISPUTE_NOT_FOUND'; end if;
  if d.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;
  if d.employee_id = auth.uid() then raise exception 'CANNOT_DECIDE_OWN_REQUEST'; end if;
  if public.current_app_role()::text not in ('super_admin','admin') and d.branch_id is distinct from (select pr.branch_id from public.profiles pr where pr.id = auth.uid()) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if coalesce(length(trim(p_reason)), 0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  if p_accept then
    if p_points_delta is null or p_points_delta = 0 then raise exception 'POINTS_DELTA_REQUIRED'; end if;
    perform public.correct_attendance(d.event_id, p_points_delta, 'اعتراض مقبول: ' || trim(p_reason), null);
  end if;
  update public.attendance_disputes set status = case when p_accept then 'accepted' else 'rejected' end, points_delta = case when p_accept then p_points_delta end,
         decided_by = auth.uid(), decided_at = now(), decision_reason = trim(p_reason) where id = p_id;
  perform public.write_audit('attendance.dispute_decided', 'attendance_dispute', p_id::text, jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', case when p_accept then 'accepted' else 'rejected' end, 'points_delta', p_points_delta, 'reason', p_reason), d.branch_id);
  perform public.emit_notification(d.company_id, 'dispute.decided', 'info', case when p_accept then 'تم قبول اعتراضك' else 'تم رفض اعتراضك' end, trim(p_reason),
    '{}', null, d.employee_id, 'attendance_dispute', p_id::text, 'attendance', 'dispute-decision:' || p_id::text);
end $$;

create or replace function public.generate_attendance_absences(p_from date, p_to date, p_branch uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id(); n integer; today date := (now() at time zone 'Africa/Cairo')::date;
begin
  if public.current_app_role()::text not in ('super_admin','admin') or not public.has_permission('attendance.generate_absences') then raise exception 'FORBIDDEN'; end if;
  if p_to >= today or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 62 then raise exception 'RANGE_TOO_LARGE'; end if;
  if public.current_app_role()::text not in ('super_admin','admin') then p_branch := (select pr.branch_id from public.profiles pr where pr.id = auth.uid()); end if;
  insert into public.attendance_absences(company_id, branch_id, employee_id, absence_date, kind, points, reason, created_by)
  select c, x.branch_id, x.employee_id, x.d, x.kind,
         case when x.kind = 'unexcused' then coalesce((select ar.points from public.attendance_rule_for(c, x.employee_id, 'absence', x.d) ar), 0) else 0 end,
         case x.kind when 'holiday' then 'عطلة رسمية (تلقائي)' when 'excused_leave' then 'إجازة معتمدة (تلقائي)' else 'غياب تلقائي: لا يوجد تسجيل حضور' end,
         auth.uid()
    from (
      select p.id as employee_id, p.branch_id, g.d::date as d,
             case when exists (select 1 from public.attendance_holidays h where h.company_id = c and h.holiday_date = g.d::date and (h.branch_id is null or h.branch_id = p.branch_id)) then 'holiday'
                  when exists (select 1 from public.attendance_leaves l where l.employee_id = p.id and l.kind = 'leave' and l.status = 'approved' and l.date_from <= g.d::date and l.date_to >= g.d::date) then 'excused_leave'
                  else 'unexcused' end as kind
        from public.profiles p
        cross join generate_series(p_from, p_to, interval '1 day') g(d)
       where p.company_id = c and p.active and p.role::text <> 'super_admin' and p.branch_id is not null and (p_branch is null or p.branch_id = p_branch)
         and exists (select 1 from public.employee_weekly_schedule ws join public.attendance_schedules sc on sc.id = ws.schedule_id
                      where ws.employee_id = p.id and ws.weekday = extract(dow from g.d)::int and not ws.off_day and sc.active)
         and exists (select 1 from public.attendance_events fe where fe.employee_id = p.id and fe.event_type in ('clock_in','clock_out') and (fe.occurred_at at time zone 'Africa/Cairo')::date <= g.d::date)
         and not exists (select 1 from public.attendance_events ev where ev.employee_id = p.id and ev.event_type = 'clock_in' and (ev.occurred_at at time zone 'Africa/Cairo')::date = g.d::date)
         and not exists (select 1 from public.attendance_month_closures mc where mc.company_id = c and mc.year = extract(year from g.d)::int and mc.month = extract(month from g.d)::int)
    ) x
  on conflict (employee_id, absence_date) do nothing;
  get diagnostics n = row_count;
  perform public.write_audit('attendance.absences_generated', 'attendance_absence', p_from::text || '..' || p_to::text, null, jsonb_build_object('inserted', n, 'branch', p_branch), p_branch);
  return n;
end $$;

commit;
