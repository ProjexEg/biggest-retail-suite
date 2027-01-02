-- 0318 - a month is finished when its last day is behind us, not when the next one starts tomorrow.
--
-- close_attendance_month compared the first of the next month against tomorrow: `make_date(y, m, 1) + 1 month >
-- today + 1`. On the last day of a month the two sides are the same date, so the current month read as finished. On
-- 31 Dec an admin closed December while the day was still running - read on the live database that morning, the call
-- returned a closure instead of MONTH_NOT_FINISHED - and every clock-in after it landed in a closed month, which is
-- what the closure exists to prevent. The database test 20 has been asserting the right thing all along.
--
-- The comparison now asks only whether the month's last day is behind us: the month closes on the first of the next
-- one, not on its own last day.

create or replace function public.close_attendance_month(p_year integer, p_month integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.current_app_role() not in ('super_admin','admin') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  if p_month not between 1 and 12 or p_year not between 2020 and 2100 then raise exception 'INVALID_PERIOD'; end if;
  if make_date(p_year, p_month, 1) + interval '1 month' > (now() at time zone 'Africa/Cairo')::date then raise exception 'MONTH_NOT_FINISHED'; end if;
  insert into public.attendance_month_closures(company_id, year, month, closed_by) values (public.current_company_id(), p_year, p_month, auth.uid());
  perform public.write_audit('attendance.month_closed', 'attendance_month', p_year::text || '-' || lpad(p_month::text, 2, '0'));
exception when unique_violation then raise exception 'MONTH_ALREADY_CLOSED';
end $$;
revoke all on function public.close_attendance_month(integer,integer) from public, anon;
grant execute on function public.close_attendance_month(integer,integer) to authenticated;
