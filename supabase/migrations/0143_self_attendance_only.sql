-- 0143: a branch account records its own attendance, nobody else's.
--
-- record_attendance let a branch_manager write an event for any employee in the branch. Nothing in the UI offered it,
-- but the function is callable with a chosen p_employee, which is the door the owner does not want open: the branch
-- account punches in and out for itself, and recording somebody's day stays with the office.
-- Rebuilt from the live definition with that one clause changed; nothing else touched.

CREATE OR REPLACE FUNCTION public.record_attendance(p_employee uuid, p_event_type text, p_occurred_at timestamp with time zone, p_clock_source text, p_reason text DEFAULT NULL::text, p_grant uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid; br uuid; uid uuid := auth.uid(); last_type text; event_id uuid; y integer; m integer;
begin
  select company_id, branch_id into c, br from public.profiles where id = p_employee and active = true;
  if c is null or c <> public.current_company_id() then raise exception 'INVALID_EMPLOYEE'; end if;
  if public.current_app_role() not in ('super_admin','admin','branch_manager','cashier') then raise exception 'FORBIDDEN'; end if;
  if p_event_type not in ('clock_in','clock_out') then raise exception 'INVALID_EVENT'; end if;
  -- A branch account (or a cashier) clocks in and out for itself only. Recording somebody else's day is the office's
  -- work: it is the one attendance action the branch account must not have.
  if p_employee <> uid and public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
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
end $function$;
