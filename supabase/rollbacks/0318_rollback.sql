-- 0318 rollback: the month guard as it stood before, with the + 1 that let the last day of a month close itself.
-- Generated from the snapshot taken 2026-12-31 04:05 UTC.

CREATE OR REPLACE FUNCTION public.close_attendance_month(p_year integer, p_month integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if public.current_app_role() not in ('super_admin','admin') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  if p_month not between 1 and 12 or p_year not between 2020 and 2100 then raise exception 'INVALID_PERIOD'; end if;
  if make_date(p_year, p_month, 1) + interval '1 month' > (now() at time zone 'Africa/Cairo')::date + 1 then raise exception 'MONTH_NOT_FINISHED'; end if;
  insert into public.attendance_month_closures(company_id, year, month, closed_by) values (public.current_company_id(), p_year, p_month, auth.uid());
  perform public.write_audit('attendance.month_closed', 'attendance_month', p_year::text || '-' || lpad(p_month::text, 2, '0'));
exception when unique_violation then raise exception 'MONTH_ALREADY_CLOSED';
end $function$

revoke all on function public.close_attendance_month(integer,integer) from public, anon;
grant execute on function public.close_attendance_month(integer,integer) to authenticated;
