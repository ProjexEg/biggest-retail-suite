-- Two reports and controls that read the ledger wrong:
-- (1) attendance_month_report counted every punch, so one normal day (a clock-in and a clock-out) showed as two days in
--     the green/blue/red columns. It now counts one row per worked day, takes the day's worst colour, and keeps a shift
--     that closes after midnight on the day it started. Points stay per event on purpose: attendance_point_rules stores
--     a value for a clock-in and another for a clock-out, so a normal on-time day is 1 + 1.
-- (2) create_expense never compared the expense with the money in the box, so a branch could record cash it did not
--     have and the box went negative. It now refuses an expense that would take the box below zero.

CREATE OR REPLACE FUNCTION public.attendance_month_report(p_year integer, p_month integer, p_branch uuid DEFAULT NULL::uuid, p_cumulative boolean DEFAULT false)
 RETURNS TABLE(employee_id uuid, full_name text, branch_id uuid, green_count integer, blue_count integer, red_count integer, absence_count integer, points numeric, after_close_count integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with bounds as (
    select (make_timestamptz(p_year, p_month, 1, 0, 0, 0, 'Africa/Cairo')) as month_start,
           (make_timestamptz(p_year, p_month, 1, 0, 0, 0, 'Africa/Cairo') + interval '1 month') as month_end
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
    from public.profiles p
   where p.company_id = public.current_company_id() and p.active and p.role <> 'super_admin'
     and (p_branch is null or p.branch_id = p_branch)
     and (public.current_app_role() in ('super_admin','admin','accountant')
          or p.branch_id is not distinct from (select me.branch_id from public.profiles me where me.id = auth.uid()))
   order by 8 asc, p.full_name
$function$;

CREATE OR REPLACE FUNCTION public.create_expense(p_branch uuid, p_cashbox uuid, p_category text, p_amount_minor bigint, p_description text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid:=public.current_company_id(); eid uuid; uid uuid:=auth.uid(); v_balance bigint;
begin
  if c is null or public.current_app_role() not in ('super_admin','admin','accountant') then raise exception 'FORBIDDEN'; end if;
  if p_amount_minor<=0 or p_amount_minor>100000000000 or length(trim(p_category))<2 or length(trim(coalesce(p_description,'')))<3 then raise exception 'INVALID_EXPENSE'; end if;
  if p_branch is not null and not exists(select 1 from public.branches where id=p_branch and company_id=c and active) then raise exception 'INVALID_BRANCH'; end if;
  if public.current_app_role()='branch_manager' and p_branch is distinct from (select branch_id from public.profiles where id=uid) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if p_cashbox is not null and not exists(select 1 from public.cashboxes where id=p_cashbox and company_id=c and active and (p_branch is null or branch_id=p_branch)) then raise exception 'INVALID_CASHBOX'; end if;
  -- An expense may not take the box below zero: the balance is the same sum the cashbox screen shows (opening, sale,
  -- income, transfer_in and closing_adjustment add; expense, refund and transfer_out subtract), read under a row lock
  -- so two expenses at once cannot both pass.
  if p_cashbox is not null then
    perform 1 from public.cashboxes where id=p_cashbox for update;
    select coalesce(sum(case m.kind when 'opening' then m.amount_minor when 'sale' then m.amount_minor when 'income' then m.amount_minor when 'transfer_in' then m.amount_minor when 'closing_adjustment' then m.amount_minor else -m.amount_minor end),0)
      into v_balance from public.cashbox_movements m where m.cashbox_id=p_cashbox;
    if v_balance - p_amount_minor < 0 then
      raise exception 'رصيد الخزينة لا يكفي لهذا المصروف: المتاح % قرش والمطلوب % قرش', v_balance, p_amount_minor;
    end if;
  end if;
  insert into public.expenses(company_id,branch_id,cashbox_id,category,amount_minor,description,created_by)
  values(c,p_branch,p_cashbox,trim(p_category),p_amount_minor,trim(p_description),uid) returning id into eid;
  if p_cashbox is not null then
    insert into public.cashbox_movements(cashbox_id,kind,amount_minor,reference_type,reference_id,created_by,reason)
    values(p_cashbox,'expense',p_amount_minor,'expense',eid,uid,trim(p_description));
  end if;
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
  values(c,uid,p_branch,'expense.created','expense',eid::text,jsonb_build_object('category',p_category,'amountMinor',p_amount_minor));
  return eid;
end $function$;
