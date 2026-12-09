-- 0022: attendance administration (section 4.9): editable shifts, weekly schedules, colour/point rules,
-- single classification logic shared by every write path, absences, month close, append-only corrections
-- and the monthly points report.

alter table public.attendance_events
  add column if not exists rule_key text,
  add column if not exists color text,
  add column if not exists corrects_event_id uuid references public.attendance_events(id),
  add column if not exists after_close boolean not null default false;
create index if not exists attendance_events_employee_time_idx on public.attendance_events(employee_id, occurred_at desc);
create index if not exists attendance_events_company_time_idx on public.attendance_events(company_id, occurred_at desc);

create table if not exists public.attendance_absences (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid references public.branches(id),
  employee_id uuid not null references public.profiles(id),
  absence_date date not null,
  kind text not null check (kind in ('unexcused','excused_leave','holiday')),
  points numeric(8,2) not null default 0,
  reason text not null check (length(trim(reason)) >= 3),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (employee_id, absence_date)
);
alter table public.attendance_absences enable row level security;
drop policy if exists attendance_absences_read on public.attendance_absences;
create policy attendance_absences_read on public.attendance_absences for select using (
  company_id = public.current_company_id()
  and (public.current_app_role() in ('super_admin','admin','accountant')
       or branch_id = (select branch_id from public.profiles where id = auth.uid())));
grant select on public.attendance_absences to authenticated;

create table if not exists public.attendance_month_closures (
  company_id uuid not null references public.companies(id) on delete cascade,
  year integer not null check (year between 2020 and 2100),
  month integer not null check (month between 1 and 12),
  closed_by uuid references public.profiles(id),
  closed_at timestamptz not null default now(),
  primary key (company_id, year, month)
);
alter table public.attendance_month_closures enable row level security;
drop policy if exists attendance_closures_read on public.attendance_month_closures;
create policy attendance_closures_read on public.attendance_month_closures for select using (company_id = public.current_company_id());
grant select on public.attendance_month_closures to authenticated;

-- ---------------------------------------------------------------------------------------------
-- One classification function used by the trigger below (so POS sync and admin entry can never disagree)
-- ---------------------------------------------------------------------------------------------
create or replace function public.attendance_classify(p_company uuid, p_employee uuid, p_event_type text, p_at timestamptz)
returns table(rule_key text, color text, points numeric)
language plpgsql stable security definer set search_path = public as $$
declare s record; t time := (p_at at time zone 'Africa/Cairo')::time; k text;
begin
  select sc.start_time, sc.end_time, sc.grace_minutes, sc.early_leave_grace_minutes into s
    from public.employee_weekly_schedule e join public.attendance_schedules sc on sc.id = e.schedule_id
   where e.employee_id = p_employee and e.weekday = extract(dow from p_at at time zone 'Africa/Cairo')::int and not e.off_day and sc.active
   limit 1;
  if p_event_type = 'clock_in' then
    k := case when s.start_time is null then 'clock_in_on_time'
              when t < s.start_time then 'clock_in_early'
              when t > s.start_time + make_interval(mins => s.grace_minutes) then 'clock_in_late'
              else 'clock_in_on_time' end;
  elsif p_event_type = 'clock_out' then
    k := case when s.end_time is null then 'clock_out_on_time'
              when t < s.end_time - make_interval(mins => s.early_leave_grace_minutes) then 'clock_out_early'
              when t > s.end_time then 'clock_out_overtime'
              else 'clock_out_on_time' end;
  else
    return;
  end if;
  return query select r.rule_key, r.color, r.points
    from public.attendance_point_rules r where r.company_id = p_company and r.rule_key = k and r.active
    order by r.version desc limit 1;
end $$;
revoke all on function public.attendance_classify(uuid,uuid,text,timestamptz) from public, anon;
grant execute on function public.attendance_classify(uuid,uuid,text,timestamptz) to authenticated;

create or replace function public.attendance_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare c record; y integer; m integer;
begin
  y := extract(year from new.occurred_at at time zone 'Africa/Cairo')::int;
  m := extract(month from new.occurred_at at time zone 'Africa/Cairo')::int;
  if new.event_type in ('clock_in','clock_out') then
    select * into c from public.attendance_classify(new.company_id, new.employee_id, new.event_type, new.occurred_at);
    new.rule_key := coalesce(c.rule_key, new.rule_key);
    new.color := coalesce(c.color, 'green');
    new.points := coalesce(c.points, 0);
  else
    new.color := coalesce(new.color, 'grey');
  end if;
  if exists (select 1 from public.attendance_month_closures where company_id = new.company_id and year = y and month = m) and new.event_type <> 'correction' then
    new.after_close := true;
  end if;
  return new;
end $$;
drop trigger if exists attendance_before_insert_trg on public.attendance_events;
create trigger attendance_before_insert_trg before insert on public.attendance_events for each row execute function public.attendance_before_insert();

-- Attendance is append-only: no update/delete even for privileged DB roles used by the API.
create or replace function public.attendance_append_only()
returns trigger language plpgsql as $$ begin raise exception 'ATTENDANCE_IS_APPEND_ONLY'; end $$;
drop trigger if exists attendance_no_update on public.attendance_events;
create trigger attendance_no_update before update or delete on public.attendance_events for each row execute function public.attendance_append_only();

-- ---------------------------------------------------------------------------------------------
-- record_attendance: same behaviour as before, but corrections no longer confuse the clock-in/out sequence check,
-- classification comes from the trigger, and an event inside a closed month needs the sensitive grant.
-- ---------------------------------------------------------------------------------------------
drop function if exists public.record_attendance(uuid,text,timestamptz,text,text);
create or replace function public.record_attendance(p_employee uuid, p_event_type text, p_occurred_at timestamptz, p_clock_source text, p_reason text default null, p_grant uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare c uuid; br uuid; uid uuid := auth.uid(); last_type text; event_id uuid; y integer; m integer;
begin
  select company_id, branch_id into c, br from public.profiles where id = p_employee and active = true;
  if c is null or c <> public.current_company_id() then raise exception 'INVALID_EMPLOYEE'; end if;
  if public.current_app_role() not in ('super_admin','admin','branch_manager','cashier') then raise exception 'FORBIDDEN'; end if;
  if p_event_type not in ('clock_in','clock_out') then raise exception 'INVALID_EVENT'; end if;
  if p_employee <> uid and public.current_app_role() not in ('super_admin','admin','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() = 'branch_manager' and br is distinct from (select branch_id from public.profiles where id = uid) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if br is null then raise exception 'EMPLOYEE_HAS_NO_BRANCH'; end if;
  if p_occurred_at > now() + interval '5 minutes' then raise exception 'FUTURE_TIME_NOT_ALLOWED'; end if;
  if p_employee <> uid and (p_occurred_at < now() - interval '10 minutes') and coalesce(length(trim(p_reason)),0) < 3 then raise exception 'REASON_REQUIRED_FOR_MANUAL_TIME'; end if;
  y := extract(year from p_occurred_at at time zone 'Africa/Cairo')::int; m := extract(month from p_occurred_at at time zone 'Africa/Cairo')::int;
  if exists (select 1 from public.attendance_month_closures where company_id = c and year = y and month = m) then
    perform public.require_sensitive('attendance.edit_closed_month', p_grant);
  end if;
  select event_type into last_type from public.attendance_events where employee_id = p_employee and event_type in ('clock_in','clock_out') order by occurred_at desc limit 1;
  if p_event_type = 'clock_in' and last_type = 'clock_in' then raise exception 'ALREADY_CLOCKED_IN'; end if;
  if p_event_type = 'clock_out' and (last_type is null or last_type = 'clock_out') then raise exception 'NOT_CLOCKED_IN'; end if;
  insert into public.attendance_events(company_id, branch_id, employee_id, device_id, event_type, occurred_at, clock_source, reason)
  values (c, br, p_employee, 'admin-web', p_event_type, p_occurred_at, coalesce(nullif(p_clock_source,''), 'admin-web'), p_reason)
  returning id into event_id;
  return event_id;
end $$;
revoke all on function public.record_attendance(uuid,text,timestamptz,text,text,uuid) from public, anon;
grant execute on function public.record_attendance(uuid,text,timestamptz,text,text,uuid) to authenticated;

-- Append-only correction: adds a delta row that references the original event.
create or replace function public.correct_attendance(p_event uuid, p_points_delta numeric, p_reason text, p_grant uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare e public.attendance_events%rowtype; y integer; m integer; v_id uuid;
begin
  if public.current_app_role() not in ('super_admin','admin','branch_manager') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  select * into e from public.attendance_events where id = p_event and company_id = public.current_company_id();
  if not found then raise exception 'EVENT_NOT_FOUND'; end if;
  if public.current_app_role() = 'branch_manager' and e.branch_id is distinct from (select branch_id from public.profiles where id = auth.uid()) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if coalesce(length(trim(p_reason)),0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  if p_points_delta < -50 or p_points_delta > 50 then raise exception 'INVALID_POINTS'; end if;
  y := extract(year from e.occurred_at at time zone 'Africa/Cairo')::int; m := extract(month from e.occurred_at at time zone 'Africa/Cairo')::int;
  if exists (select 1 from public.attendance_month_closures where company_id = e.company_id and year = y and month = m) then
    perform public.require_sensitive('attendance.edit_closed_month', p_grant);
  end if;
  insert into public.attendance_events(company_id, branch_id, employee_id, device_id, event_type, occurred_at, clock_source, points, reason, corrects_event_id, color)
  values (e.company_id, e.branch_id, e.employee_id, 'admin-web', 'correction', e.occurred_at, 'admin-web', p_points_delta, trim(p_reason), e.id, 'grey')
  returning id into v_id;
  perform public.write_audit('attendance.corrected', 'attendance_event', e.id::text, jsonb_build_object('points', e.points), jsonb_build_object('delta', p_points_delta, 'reason', trim(p_reason)), e.branch_id);
  return v_id;
end $$;
revoke all on function public.correct_attendance(uuid,numeric,text,uuid) from public, anon;
grant execute on function public.correct_attendance(uuid,numeric,text,uuid) to authenticated;

create or replace function public.mark_absence(p_employee uuid, p_date date, p_kind text, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare br uuid; pts numeric := 0; v_id uuid; y integer := extract(year from p_date)::int; m integer := extract(month from p_date)::int;
begin
  if public.current_app_role() not in ('super_admin','admin','branch_manager') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  select branch_id into br from public.profiles where id = p_employee and company_id = public.current_company_id() and active;
  if not found then raise exception 'INVALID_EMPLOYEE'; end if;
  if public.current_app_role() = 'branch_manager' and br is distinct from (select branch_id from public.profiles where id = auth.uid()) then raise exception 'FORBIDDEN_BRANCH'; end if;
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
end $$;
revoke all on function public.mark_absence(uuid,date,text,text) from public, anon;
grant execute on function public.mark_absence(uuid,date,text,text) to authenticated;

create or replace function public.close_attendance_month(p_year integer, p_month integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.current_app_role() not in ('super_admin','admin') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  if p_month not between 1 and 12 or p_year not between 2020 and 2100 then raise exception 'INVALID_PERIOD'; end if;
  if make_date(p_year, p_month, 1) + interval '1 month' > (now() at time zone 'Africa/Cairo')::date + 1 then raise exception 'MONTH_NOT_FINISHED'; end if;
  insert into public.attendance_month_closures(company_id, year, month, closed_by) values (public.current_company_id(), p_year, p_month, auth.uid());
  perform public.write_audit('attendance.month_closed', 'attendance_month', p_year::text || '-' || lpad(p_month::text, 2, '0'));
exception when unique_violation then raise exception 'MONTH_ALREADY_CLOSED';
end $$;
revoke all on function public.close_attendance_month(integer,integer) from public, anon;
grant execute on function public.close_attendance_month(integer,integer) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Admin editing of colour/point rules and shift templates / weekly schedules
-- ---------------------------------------------------------------------------------------------
create or replace function public.save_attendance_rule(p_rule_key text, p_color text, p_points numeric, p_active boolean)
returns integer language plpgsql security definer set search_path = public as $$
declare v integer; before_row public.attendance_point_rules%rowtype;
begin
  if public.current_app_role() not in ('super_admin','admin') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  if p_rule_key not in ('clock_in_on_time','clock_in_early','clock_in_late','clock_out_on_time','clock_out_overtime','clock_out_early','absence') then raise exception 'UNKNOWN_RULE'; end if;
  if p_color not in ('green','blue','red','yellow','orange','grey') then raise exception 'INVALID_COLOR'; end if;
  if p_points < -50 or p_points > 50 then raise exception 'INVALID_POINTS'; end if;
  select * into before_row from public.attendance_point_rules where company_id = public.current_company_id() and rule_key = p_rule_key order by version desc limit 1;
  v := coalesce(before_row.version, 0) + 1;
  -- Old versions are kept as history; only the latest version of a rule is read by the classifier.
  insert into public.attendance_point_rules(company_id, rule_key, color, points, active, version) values (public.current_company_id(), p_rule_key, p_color, p_points, p_active, v);
  perform public.write_audit('attendance.rule_changed', 'attendance_rule', p_rule_key, to_jsonb(before_row), jsonb_build_object('color', p_color, 'points', p_points, 'active', p_active, 'version', v));
  return v;
end $$;
revoke all on function public.save_attendance_rule(text,text,numeric,boolean) from public, anon;
grant execute on function public.save_attendance_rule(text,text,numeric,boolean) to authenticated;

create or replace function public.save_shift_template(p_id uuid, p_branch uuid, p_name text, p_start time, p_end time, p_grace integer, p_early_grace integer, p_active boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if public.current_app_role() not in ('super_admin','admin') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'INVALID_NAME'; end if;
  if p_grace not between 0 and 180 or p_early_grace not between 0 and 180 then raise exception 'INVALID_GRACE'; end if;
  if p_branch is not null and not exists (select 1 from public.branches where id = p_branch and company_id = public.current_company_id()) then raise exception 'INVALID_BRANCH'; end if;
  if p_id is null then
    insert into public.attendance_schedules(company_id, branch_id, name, start_time, end_time, grace_minutes, early_leave_grace_minutes, active)
    values (public.current_company_id(), p_branch, trim(p_name), p_start, p_end, p_grace, p_early_grace, p_active) returning id into v_id;
  else
    update public.attendance_schedules set branch_id = p_branch, name = trim(p_name), start_time = p_start, end_time = p_end,
           grace_minutes = p_grace, early_leave_grace_minutes = p_early_grace, active = p_active
     where id = p_id and company_id = public.current_company_id() returning id into v_id;
    if v_id is null then raise exception 'SHIFT_NOT_FOUND'; end if;
  end if;
  perform public.write_audit('attendance.shift_saved', 'attendance_schedule', v_id::text, null, jsonb_build_object('name', p_name, 'start', p_start, 'end', p_end, 'grace', p_grace, 'early_grace', p_early_grace, 'active', p_active), p_branch);
  return v_id;
end $$;
revoke all on function public.save_shift_template(uuid,uuid,text,time,time,integer,integer,boolean) from public, anon;
grant execute on function public.save_shift_template(uuid,uuid,text,time,time,integer,integer,boolean) to authenticated;

-- p_days: jsonb array of {"weekday":0-6,"schedule_id":uuid|null,"off_day":bool}
alter table public.employee_weekly_schedule alter column schedule_id drop not null;
alter table public.employee_weekly_schedule drop constraint if exists employee_weekly_schedule_working_day_needs_shift;
alter table public.employee_weekly_schedule add constraint employee_weekly_schedule_working_day_needs_shift check (off_day or schedule_id is not null);

create or replace function public.set_employee_schedule(p_employee uuid, p_days jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare d jsonb; n integer := 0; v_sched uuid; v_off boolean; v_wd integer; v_br uuid;
begin
  if public.current_app_role() not in ('super_admin','admin','branch_manager') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  select branch_id into v_br from public.profiles where id = p_employee and company_id = public.current_company_id() and active;
  if not found then raise exception 'INVALID_EMPLOYEE'; end if;
  if public.current_app_role() = 'branch_manager' and v_br is distinct from (select branch_id from public.profiles where id = auth.uid()) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if jsonb_typeof(p_days) <> 'array' then raise exception 'INVALID_SCHEDULE'; end if;
  delete from public.employee_weekly_schedule where employee_id = p_employee;
  for d in select * from jsonb_array_elements(p_days) loop
    v_wd := (d->>'weekday')::int; v_off := coalesce((d->>'off_day')::boolean, false);
    v_sched := nullif(d->>'schedule_id','')::uuid;
    if v_wd not between 0 and 6 then raise exception 'INVALID_WEEKDAY'; end if;
    if not v_off and v_sched is null then raise exception 'SHIFT_REQUIRED_FOR_WORKING_DAY'; end if;
    if v_sched is not null and not exists (select 1 from public.attendance_schedules where id = v_sched and company_id = public.current_company_id()) then raise exception 'SHIFT_NOT_FOUND'; end if;
    insert into public.employee_weekly_schedule(employee_id, schedule_id, weekday, off_day) values (p_employee, case when v_off then null else v_sched end, v_wd, v_off);
    n := n + 1;
  end loop;
  perform public.write_audit('attendance.schedule_set', 'employee_schedule', p_employee::text, null, p_days, v_br);
  return n;
end $$;

revoke all on function public.set_employee_schedule(uuid,jsonb) from public, anon;
grant execute on function public.set_employee_schedule(uuid,jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Monthly (or cumulative) points report. SECURITY INVOKER so the attendance RLS scopes branch managers.
-- ---------------------------------------------------------------------------------------------
create or replace function public.attendance_month_report(p_year integer, p_month integer, p_branch uuid default null, p_cumulative boolean default false)
returns table(employee_id uuid, full_name text, branch_id uuid, green_count integer, blue_count integer, red_count integer, absence_count integer, points numeric, after_close_count integer)
language sql stable security invoker set search_path = public as $$
  with bounds as (
    select (make_timestamptz(p_year, p_month, 1, 0, 0, 0, 'Africa/Cairo')) as month_start,
           (make_timestamptz(p_year, p_month, 1, 0, 0, 0, 'Africa/Cairo') + interval '1 month') as month_end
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
    from public.profiles p
   where p.company_id = public.current_company_id() and p.active and p.role <> 'super_admin'
     and (p_branch is null or p.branch_id = p_branch)
     and (public.current_app_role() in ('super_admin','admin','accountant')
          or p.branch_id is not distinct from (select me.branch_id from public.profiles me where me.id = auth.uid()))
   order by 8 asc, p.full_name
$$;
grant execute on function public.attendance_month_report(integer,integer,uuid,boolean) to authenticated;
