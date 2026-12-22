-- 0145: branch_manager becomes branch, in the data and in everything that reads the role.
--
-- The role value the database stores for a branch account is the last place the old name lived. Every row that
-- carries it moves to 'branch', every function that compared against the literal is rebuilt from its live
-- definition with the literal changed (23 functions, 44 literals), and the five row-level policies that name it
-- are recreated. Nothing else in any body changed.

update public.profiles set role = 'branch' where role = 'branch_manager';
update public.role_permissions set role = 'branch' where role = 'branch_manager';


CREATE OR REPLACE FUNCTION public.add_order_note(p_order uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id();
begin
  if public.current_app_role() is null or public.current_app_role()::text not in ('super_admin','admin','accountant','branch') then raise exception 'FORBIDDEN'; end if;
  if coalesce(length(trim(p_note)), 0) < 2 then raise exception 'NOTE_REQUIRED'; end if;
  if not exists (select 1 from public.online_orders where id = p_order and company_id = c) then raise exception 'ORDER_NOT_FOUND'; end if;
  insert into public.online_order_events(company_id, order_id, kind, actor_id, note) values (c, p_order, 'note', auth.uid(), trim(p_note));
end $function$;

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
     and (r in ('super_admin','admin','accountant','branch') or p.id = me)
   order by 10 desc, 2;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_cashbox_balances()
 RETURNS TABLE(cashbox_id uuid, cashbox_name text, branch_name text, balance_minor bigint, movements bigint, last_movement timestamp with time zone, cashbox_active boolean, branch_active boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid;
begin
  if c is null or r is null or r not in ('super_admin','admin','accountant','branch') then raise exception 'FORBIDDEN'; end if;
  if r = 'branch' then b := (select pr.branch_id from public.profiles pr where pr.id = auth.uid()); end if;
  return query
  select cb.id, cb.name, br.name,
         coalesce(sum(case m.kind when 'opening' then m.amount_minor when 'sale' then m.amount_minor when 'income' then m.amount_minor when 'transfer_in' then m.amount_minor
                                   when 'closing_adjustment' then m.amount_minor else -m.amount_minor end), 0)::bigint,
         count(m.id)::bigint, max(m.created_at),
         cb.active, coalesce(br.active, false)
    from public.cashboxes cb
    left join public.branches br on br.id = cb.branch_id
    left join public.cashbox_movements m on m.cashbox_id = cb.id
   where cb.company_id = c and (b is null or cb.branch_id = b)
   group by cb.id, cb.name, br.name, cb.active, br.active
   order by cb.active desc, 2;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_expense_report(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(category text, total_minor bigint, entries bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid := p_branch; f timestamptz; t timestamptz;
begin
  if c is null or r is null or r not in ('super_admin','admin','accountant','branch') then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 400 then raise exception 'RANGE_TOO_LARGE'; end if;
  if r = 'branch' then b := (select pr.branch_id from public.profiles pr where pr.id = auth.uid()); end if;
  f := p_from::timestamp at time zone 'Africa/Cairo';
  t := (p_to + 1)::timestamp at time zone 'Africa/Cairo';
  return query
  select x.category, sum(x.amount_minor)::bigint, count(*)::bigint
    from public.expenses x
   where x.company_id = c and x.created_at >= f and x.created_at < t and (b is null or x.branch_id = b)
   group by x.category order by 2 desc, 1;
end $function$;

CREATE OR REPLACE FUNCTION public.close_cash_shift(p_shift uuid, p_actual_cash_minor bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare sh public.cash_shifts%rowtype; expected bigint; variance bigint; closed_at_ts timestamptz := now();
  cash_sales bigint; cash_out bigint; cash_in bigint;
begin
  select cs.* into sh from public.cash_shifts cs join public.branches b on b.id=cs.branch_id
   where cs.id=p_shift and b.company_id=public.current_company_id() for update;
  if not found or (sh.cashier_id<>auth.uid() and public.current_app_role() not in ('super_admin','admin','branch')) then raise exception 'FORBIDDEN'; end if;
  if sh.closed_at is not null then raise exception 'SHIFT_ALREADY_CLOSED'; end if;
  select coalesce(sum(sp.amount_minor),0) into cash_sales
    from public.sale_payments sp
    join public.sales s on s.id=sp.sale_id
   where s.branch_id=sh.branch_id and s.device_id=sh.device_id
     and s.occurred_at >= sh.opened_at and s.occurred_at <= closed_at_ts and sp.method='cash';
  -- money that left the drawer during the shift: refunds and expenses recorded on the branch's cashboxes
  select coalesce(sum(m.amount_minor),0) into cash_out
    from public.cashbox_movements m
    join public.cashboxes cb on cb.id=m.cashbox_id
   where cb.branch_id=sh.branch_id and m.kind in ('refund','expense','transfer_out')
     and m.created_at >= sh.opened_at and m.created_at <= closed_at_ts;
  -- Money that came INTO the drawer during the shift: a top-up from the safe, or cash income booked on the branch.
  select coalesce(sum(m.amount_minor),0) into cash_in
    from public.cashbox_movements m
    join public.cashboxes cb on cb.id=m.cashbox_id
   where cb.branch_id=sh.branch_id and m.kind in ('income','transfer_in')
     and m.created_at >= sh.opened_at and m.created_at <= closed_at_ts;
  expected := sh.opening_cash_minor + cash_sales + cash_in - cash_out;
  variance := p_actual_cash_minor - expected;
  update public.cash_shifts
     set closed_at=closed_at_ts, actual_cash_minor=p_actual_cash_minor,
         expected_cash_minor=expected, variance_minor=variance
   where id=p_shift;
  return variance;
end $function$;

CREATE OR REPLACE FUNCTION public.console_open_cash_shift(p_branch uuid, p_opening_cash_minor bigint, p_cashier uuid DEFAULT NULL::uuid, p_device_id text DEFAULT 'console'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id(); v_role text := public.current_app_role()::text; sid uuid; v_cashier uuid;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if v_role not in ('super_admin','admin','branch') then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = c and active) then
    raise exception 'INVALID_BRANCH';
  end if;
  -- A branch manager opens a shift at his own branch, not at somebody else's.
  if v_role = 'branch' and p_branch is distinct from (select branch_id from public.profiles where id = auth.uid()) then
    raise exception 'FORBIDDEN_BRANCH';
  end if;
  if p_opening_cash_minor is null or p_opening_cash_minor < 0 or p_opening_cash_minor > 100000000000 then
    raise exception 'INVALID_OPENING_CASH';
  end if;
  v_cashier := coalesce(p_cashier, auth.uid());
  if not exists (select 1 from public.profiles where id = v_cashier and company_id = c and active
                   and (branch_id = p_branch or branch_id is null)) then
    raise exception 'INVALID_CASHIER';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_cashier::text, 31));
  if exists (select 1 from public.cash_shifts where cashier_id = v_cashier and closed_at is null) then
    raise exception 'SHIFT_ALREADY_OPEN';
  end if;
  insert into public.cash_shifts(branch_id, device_id, cashier_id, opened_at, opening_cash_minor)
  values (p_branch, coalesce(nullif(btrim(coalesce(p_device_id,'')),''),'console'), v_cashier, now(), p_opening_cash_minor)
  returning id into sid;
  insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, after_data)
  values (c, auth.uid(), p_branch, 'shift.opened_console', 'cash_shift', sid::text,
          jsonb_build_object('openingCashMinor', p_opening_cash_minor, 'cashierId', v_cashier));
  return sid;
end $function$;

CREATE OR REPLACE FUNCTION public.correct_attendance(p_event uuid, p_points_delta numeric, p_reason text, p_grant uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e public.attendance_events%rowtype; y integer; m integer; v_id uuid;
begin
  if public.current_app_role() not in ('super_admin','admin','branch') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  select * into e from public.attendance_events where id = p_event and company_id = public.current_company_id();
  if not found then raise exception 'EVENT_NOT_FOUND'; end if;
  if public.current_app_role() = 'branch' and e.branch_id is distinct from (select branch_id from public.profiles where id = auth.uid()) then raise exception 'FORBIDDEN_BRANCH'; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.create_expense(p_branch uuid, p_cashbox uuid, p_category text, p_amount_minor bigint, p_description text, p_client_key uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid:=public.current_company_id(); eid uuid; uid uuid:=auth.uid(); v_balance bigint;
begin
  if c is null or public.current_app_role() not in ('super_admin','admin','accountant') then raise exception 'FORBIDDEN'; end if;
  -- The same key twice is the same expense: answer with it instead of taking the money twice.
  if p_client_key is not null then
    select id into eid from public.expenses where company_id = c and client_key = p_client_key;
    if eid is not null then return eid; end if;
  end if;
  if p_amount_minor<=0 or p_amount_minor>100000000000 or length(trim(p_category))<2 or length(trim(coalesce(p_description,'')))<3 then raise exception 'INVALID_EXPENSE'; end if;
  if p_branch is not null and not exists(select 1 from public.branches where id=p_branch and company_id=c and active) then raise exception 'INVALID_BRANCH'; end if;
  if public.current_app_role()='branch' and p_branch is distinct from (select branch_id from public.profiles where id=uid) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if p_cashbox is not null and not exists(select 1 from public.cashboxes where id=p_cashbox and company_id=c and active and (p_branch is null or branch_id=p_branch)) then raise exception 'INVALID_CASHBOX'; end if;
  if p_cashbox is not null then
    perform 1 from public.cashboxes where id=p_cashbox for update;
    select coalesce(sum(case m.kind when 'opening' then m.amount_minor when 'sale' then m.amount_minor when 'income' then m.amount_minor when 'transfer_in' then m.amount_minor when 'closing_adjustment' then m.amount_minor else -m.amount_minor end),0)
      into v_balance from public.cashbox_movements m where m.cashbox_id=p_cashbox;
    if v_balance - p_amount_minor < 0 then
      raise exception 'رصيد الخزينة لا يكفي لهذا المصروف: المتاح % قرش والمطلوب % قرش', v_balance, p_amount_minor;
    end if;
  end if;
  begin
    insert into public.expenses(company_id,branch_id,cashbox_id,category,amount_minor,description,created_by,client_key)
    values(c,p_branch,p_cashbox,trim(p_category),p_amount_minor,trim(p_description),uid,p_client_key) returning id into eid;
  exception when unique_violation then
    -- Two taps that land at the same moment both pass the check above; the unique index stops the second write, and it
    -- answers with the expense that already exists instead of a raw duplicate-key error the console cannot explain.
    select id into eid from public.expenses where company_id = c and client_key = p_client_key;
    if eid is not null then return eid; end if;
    raise;
  end;
  if p_cashbox is not null then
    insert into public.cashbox_movements(cashbox_id,kind,amount_minor,reference_type,reference_id,created_by,reason)
    values(p_cashbox,'expense',p_amount_minor,'expense',eid,uid,trim(p_description));
  end if;
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
  values(c,uid,p_branch,'expense.created','expense',eid::text,jsonb_build_object('category',p_category,'amountMinor',p_amount_minor,'clientKey',p_client_key));
  return eid;
end $function$;

CREATE OR REPLACE FUNCTION public.dispute_attendance(p_event uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e public.attendance_events%rowtype; v_id uuid;
begin
  select * into e from public.attendance_events where id = p_event and company_id = public.current_company_id();
  if not found or e.event_type not in ('clock_in','clock_out') then raise exception 'EVENT_NOT_FOUND'; end if;
  if e.employee_id <> auth.uid() and public.current_app_role()::text not in ('super_admin','admin','branch') then raise exception 'FORBIDDEN'; end if;
  if e.occurred_at < now() - interval '30 days' then raise exception 'DISPUTE_WINDOW_CLOSED'; end if;
  insert into public.attendance_disputes(company_id, branch_id, event_id, employee_id, reason) values (e.company_id, e.branch_id, e.id, e.employee_id, trim(p_reason)) returning id into v_id;
  perform public.emit_notification(e.company_id, 'attendance.dispute', 'warning', 'اعتراض على سجل حضور', left(trim(p_reason), 120), array['admin','branch'], e.branch_id, null, 'attendance_dispute', v_id::text, 'team_admin', 'dispute:' || v_id::text);
  return v_id;
exception when unique_violation then raise exception 'DISPUTE_ALREADY_PENDING';
end $function$;

CREATE OR REPLACE FUNCTION public.expire_held_returns(p_branch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id(); v_days int; v_count int := 0; v_row record;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','branch') then raise exception 'FORBIDDEN'; end if;
  v_days := greatest(1, public.setting_number('returns.held_link_days', 30)::int);
  for v_row in
    select r.id, r.branch_id, r.document_no, r.original_invoice_no, r.created_at
      from public.returns r join public.branches b on b.id = r.branch_id
     where b.company_id = c and r.original_sale_id is null and r.held_expired_at is null
       and r.created_at < now() - make_interval(days => v_days)
       and (p_branch is null or r.branch_id = p_branch)
     for update of r
  loop
    update public.returns set held_expired_at = now() where id = v_row.id;
    insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, after_data)
      values(c, auth.uid(), v_row.branch_id, 'return.held_expired', 'return', v_row.id::text,
             jsonb_build_object('invoiceNo', v_row.original_invoice_no, 'documentNo', v_row.document_no,
                                'heldSince', v_row.created_at, 'days', v_days));
    v_count := v_count + 1;
  end loop;
  return jsonb_build_object('expired', v_count, 'days', v_days, 'branch', p_branch);
end $function$;

CREATE OR REPLACE FUNCTION public.is_branch_user()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((select role in ('branch') from public.profiles where id = auth.uid()), false);
$function$;

CREATE OR REPLACE FUNCTION public.mark_absence(p_employee uuid, p_date date, p_kind text, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare br uuid; pts numeric := 0; v_id uuid; y integer := extract(year from p_date)::int; m integer := extract(month from p_date)::int;
begin
  if public.current_app_role() not in ('super_admin','admin','branch') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  select branch_id into br from public.profiles where id = p_employee and company_id = public.current_company_id() and active;
  if not found then raise exception 'INVALID_EMPLOYEE'; end if;
  if public.current_app_role() = 'branch' and br is distinct from (select branch_id from public.profiles where id = auth.uid()) then raise exception 'FORBIDDEN_BRANCH'; end if;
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

CREATE OR REPLACE FUNCTION public.open_cash_shift(p_opening_cash_minor bigint, p_device_id text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare br uuid; sid uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,31));
  if p_opening_cash_minor<0 or p_opening_cash_minor>100000000000 then raise exception 'INVALID_OPENING_CASH'; end if;
  select branch_id into br from public.profiles where id=auth.uid() and active;
  if br is null or public.current_app_role() not in ('super_admin','admin','branch','cashier') then raise exception 'FORBIDDEN'; end if;
  if exists(select 1 from public.cash_shifts where cashier_id=auth.uid() and closed_at is null) then raise exception 'SHIFT_ALREADY_OPEN'; end if;
  insert into public.cash_shifts(branch_id,device_id,cashier_id,opened_at,opening_cash_minor) values(br,p_device_id,auth.uid(),now(),p_opening_cash_minor) returning id into sid;
  return sid;
end $function$;

CREATE OR REPLACE FUNCTION public.post_unmatched_return(p_branch uuid, p_invoice_no text, p_document_no text, p_reason text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c uuid := public.current_company_id();
  v_invoice text := nullif(upper(btrim(coalesce(p_invoice_no,''))),'');
  v_doc text := coalesce(nullif(upper(btrim(coalesce(p_document_no,''))),''), public.next_document_no('RETURN'));
  loc uuid; rid uuid; ln jsonb; v_variant uuid; v_qty int; v_existing uuid;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','branch','cashier') then raise exception 'FORBIDDEN'; end if;
  if v_invoice is null then raise exception 'INVOICE_NO_REQUIRED'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'INVALID_LINES';
  end if;
  select id into v_existing from public.returns where branch_id = p_branch and document_no = v_doc;
  if v_existing is not null then return v_existing; end if;
  -- If the sale is here after all, this is an ordinary return and the caller should use the matched path.
  select id into v_existing from public.sales where company_id = c and branch_id = p_branch and invoice_no = v_invoice;
  if v_existing is not null then
    raise exception 'SALE_IS_PRESENT';
  end if;
  loc := public.console_branch_location(p_branch);
  if loc is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
  insert into public.returns (original_sale_id, original_invoice_no, branch_id, document_no, reason)
  values (null, v_invoice, p_branch, v_doc, coalesce(nullif(btrim(coalesce(p_reason,'')),''), 'مرتجع بانتظار الفاتورة ' || v_invoice))
  returning id into rid;
  for ln in select * from jsonb_array_elements(p_lines) loop
    v_variant := nullif(ln->>'variantId','')::uuid;
    v_qty := (ln->>'quantity')::int;
    if v_variant is null or v_qty is null or v_qty < 1 then raise exception 'INVALID_LINES'; end if;
    insert into public.return_lines (return_id, variant_id, quantity, refund_minor)
    values (rid, v_variant, v_qty, coalesce((ln->>'refundMinor')::bigint, 0));
    insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
        reference_type, reference_id, created_at, reason)
    values (c, loc, v_variant, 'return_in', v_qty, 'return', rid, now(), 'مرتجع بانتظار الفاتورة ' || v_invoice);
  end loop;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, p_branch, auth.uid(), 'return.unmatched', 'return', rid::text,
    jsonb_build_object('invoiceNo', v_invoice, 'documentNo', v_doc, 'lines', p_lines));
  return rid;
end $function$;

CREATE OR REPLACE FUNCTION public.receive_stock_transfer(p_transfer uuid, p_lines jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t public.transfers%rowtype; ln record; sent int; received int; all_done boolean;
begin
  select * into t from public.transfers where id=p_transfer and company_id=public.current_company_id() for update;
  if not found or public.current_app_role() not in ('super_admin','admin','stock_keeper','branch') then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role()='branch' and not exists(select 1 from public.locations where id=t.to_location and branch_id=(select branch_id from public.profiles where id=auth.uid())) then raise exception 'FORBIDDEN_DESTINATION'; end if;
  if t.status not in ('in_transit','partially_received') then raise exception 'INVALID_TRANSFER_STATE'; end if;
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    select quantity_sent,quantity_received into sent,received from public.transfer_lines where transfer_id=p_transfer and variant_id=ln.variant_id for update;
    if not found or ln.quantity<0 or received+ln.quantity>sent then raise exception 'INVALID_RECEIVED_QUANTITY'; end if;
    if ln.quantity>0 then
      update public.transfer_lines set quantity_received=quantity_received+ln.quantity where transfer_id=p_transfer and variant_id=ln.variant_id;
      insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
        values(t.company_id,t.to_location,ln.variant_id,'transfer_in',ln.quantity,'transfer',p_transfer,'استلام تحويل');
    end if;
  end loop;
  select bool_and(quantity_received=quantity_sent) into all_done from public.transfer_lines where transfer_id=p_transfer;
  update public.transfers set status=case when all_done then 'completed'::public.transfer_status else 'partially_received'::public.transfer_status end where id=p_transfer;
  -- who received and when, so the transfer timeline is complete for both sides
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(t.company_id,auth.uid(),'transfer.received','transfer',p_transfer::text,
    jsonb_build_object('status',t.status),
    jsonb_build_object('status',case when all_done then 'completed' else 'partially_received' end,'lines',p_lines));
  return case when all_done then 'completed' else 'partially_received' end;
end $function$;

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
  if public.current_app_role() not in ('super_admin','admin','branch','cashier') then raise exception 'FORBIDDEN'; end if;
  if p_event_type not in ('clock_in','clock_out') then raise exception 'INVALID_EVENT'; end if;
  -- A branch account (or a cashier) clocks in and out for itself only. Recording somebody else's day is the office's
  -- work: it is the one attendance action the branch account must not have.
  if p_employee <> uid and public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() = 'branch' and br is distinct from (select branch_id from public.profiles where id = uid) then raise exception 'FORBIDDEN_BRANCH'; end if;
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

CREATE OR REPLACE FUNCTION public.request_attendance_leave(p_employee uuid, p_kind text, p_from date, p_to date, p_start time without time zone DEFAULT NULL::time without time zone, p_end time without time zone DEFAULT NULL::time without time zone, p_reason text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id(); br uuid; v_id uuid; me text := public.current_app_role()::text; nm text;
begin
  if c is null or me is null then raise exception 'FORBIDDEN'; end if;
  select branch_id, full_name into br, nm from public.profiles where id = p_employee and company_id = c and active;
  if not found then raise exception 'INVALID_EMPLOYEE'; end if;
  if p_employee <> auth.uid() and me not in ('super_admin','admin','branch') then raise exception 'FORBIDDEN'; end if;
  if me = 'branch' and p_employee <> auth.uid() and br is distinct from (select pr.branch_id from public.profiles pr where pr.id = auth.uid()) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if p_kind not in ('leave','permission') then raise exception 'INVALID_KIND'; end if;
  if p_from < (now() at time zone 'Africa/Cairo')::date - 7 and me not in ('super_admin','admin','branch') then raise exception 'DATE_TOO_OLD'; end if;
  if exists (select 1 from public.attendance_leaves l where l.employee_id = p_employee and l.kind = p_kind and l.status in ('pending','approved') and l.date_from <= p_to and l.date_to >= p_from
             and (p_kind = 'leave' or (l.start_time < p_end and l.end_time > p_start))) then raise exception 'LEAVE_OVERLAP'; end if;
  insert into public.attendance_leaves(company_id, branch_id, employee_id, kind, date_from, date_to, start_time, end_time, reason, requested_by)
  values (c, br, p_employee, p_kind, p_from, p_to, p_start, p_end, coalesce(p_reason, ''), auth.uid()) returning id into v_id;
  perform public.emit_notification(c, 'leave.requested', 'info', case when p_kind = 'leave' then 'طلب إجازة جديد' else 'طلب إذن جديد' end, nm,
    array['admin','branch'], br, null, 'attendance_leave', v_id::text, 'team_admin', 'leave:' || v_id::text);
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.run_system_checks()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id(); r record; n integer := 0; cnt integer;
begin
  if c is null or public.current_app_role()::text not in ('super_admin','admin','stock_keeper','branch') then raise exception 'FORBIDDEN'; end if;
  -- 1) low / empty stock per branch or online location (threshold: 2 units)
  for r in
    select l.id, l.name, l.branch_id,
           count(*) filter (where b.on_hand <= 0) as zero_cnt,
           count(*) filter (where b.on_hand between 1 and 2) as low_cnt
      from public.inventory_balances b join public.locations l on l.id = b.location_id
     where b.company_id = c and l.active and l.kind in ('branch','online')
     group by l.id, l.name, l.branch_id
    having count(*) filter (where b.on_hand <= 2) > 0
  loop
    if public.emit_notification(c, 'stock.low', case when r.zero_cnt > 0 then 'critical' else 'warning' end, 'تنبيه مخزون: ' || r.name,
         r.zero_cnt || ' صنف نافد و' || r.low_cnt || ' صنف منخفض (٢ قطعة أو أقل)', array['admin','stock_keeper','branch'], r.branch_id, null,
         'location', r.id::text, 'stock', 'lowstock:' || r.id::text || ':' || (now() at time zone 'Africa/Cairo')::date::text) then n := n + 1; end if;
  end loop;
  -- 2) devices that stopped syncing for more than 24 hours
  for r in select d.id, d.branch_id, d.last_seen_at from public.sync_devices d where d.company_id = c and d.active and d.last_seen_at is not null and d.last_seen_at < now() - interval '24 hours' loop
    if public.emit_notification(c, 'device.stale', 'warning', 'جهاز فرع لم يتزامن منذ أكثر من 24 ساعة', 'الجهاز ' || r.id,
         array['admin','branch'], r.branch_id, null, 'sync_device', r.id, 'quotas', 'device:' || r.id || ':' || (now() at time zone 'Africa/Cairo')::date::text) then n := n + 1; end if;
  end loop;
  -- 3) failed server backups in the last 2 days (only admins can read backup_runs)
  if public.current_app_role()::text in ('super_admin','admin') then
    for r in select br.id, left(coalesce(br.error, ''), 160) as err from public.backup_runs br where br.started_at > now() - interval '2 days' and lower(br.status) in ('failed','error') loop
      if public.emit_notification(c, 'backup.failed', 'critical', 'فشل نسخة احتياطية', r.err, array['admin'], null, null, 'backup_run', r.id::text, 'audit', 'backup:' || r.id::text) then n := n + 1; end if;
    end loop;
  end if;
  -- 3b) no successful backup for 36 hours although backups were reported before (a stopped schedule would otherwise go unnoticed)
  if public.current_app_role()::text in ('super_admin','admin') and exists (select 1 from public.backup_runs) then
    if not exists (select 1 from public.backup_runs where status = 'ok' and coalesce(finished_at, started_at) > now() - interval '36 hours') then
      if public.emit_notification(c, 'backup.stale', 'critical', 'لا توجد نسخة احتياطية ناجحة منذ أكثر من 36 ساعة', 'تحقق من السيرفر المحلي وجدول النسخ الاحتياطي', array['admin'], null, null, 'backup_run', null, 'audit',
           'backup-stale:' || (now() at time zone 'Africa/Cairo')::date::text) then n := n + 1; end if;
    end if;
  end if;
  -- 4) online orders waiting for confirmation for more than 2 hours
  select count(*) into cnt from public.online_orders where company_id = c and status = 'pending' and created_at < now() - interval '2 hours';
  if cnt > 0 and public.emit_notification(c, 'order.stale', 'warning', 'طلبات إلكترونية لم تُراجع', cnt || ' طلب بانتظار التأكيد منذ أكثر من ساعتين', array['admin'], null, null, 'online_order', null, 'orders',
       'orders-pending:' || (now() at time zone 'Africa/Cairo')::date::text) then n := n + 1; end if;
  -- 5) employees still clocked in after 14 hours (probably forgot to clock out)
  for r in
    select e.id, e.branch_id, p.full_name from (
      select distinct on (ev.employee_id) ev.id, ev.employee_id, ev.branch_id, ev.event_type, ev.occurred_at
        from public.attendance_events ev where ev.company_id = c and ev.event_type in ('clock_in','clock_out') order by ev.employee_id, ev.occurred_at desc) e
    join public.profiles p on p.id = e.employee_id
    where e.event_type = 'clock_in' and e.occurred_at < now() - interval '14 hours' and p.active
  loop
    if public.emit_notification(c, 'attendance.open', 'warning', 'حضور مفتوح بدون انصراف', r.full_name, array['admin','branch'], r.branch_id, null, 'attendance_event', r.id::text, 'attendance', 'open:' || r.id::text) then n := n + 1; end if;
  end loop;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.seed_company_governance(p_company uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.app_role; perm text; rec record;
begin
  for rec in select * from (values
    ('catalog.manage','super_admin,admin,stock_keeper'),
    ('stock.intake','super_admin,admin,stock_keeper'),
    ('stock.adjust','super_admin,admin,stock_keeper'),
    ('stock.transfer','super_admin,admin,stock_keeper,branch'),
    ('sales.view','super_admin,admin,branch,accountant'),
    ('sales.return','super_admin,admin,branch,cashier'),
    ('customers.manage','super_admin,admin,branch,cashier'),
    ('customers.export','super_admin'),
    ('attendance.manage','super_admin,admin,branch'),
    ('attendance.view_all','super_admin,admin,accountant'),
    ('finance.manage','super_admin,admin,accountant'),
    ('reports.view','super_admin,admin,branch,accountant'),
    ('staff.manage','super_admin,admin'),
    ('settings.manage','super_admin,admin'),
    ('storefront.manage','super_admin,admin'),
    ('devices.manage','super_admin,admin'),
    ('orders.manage','super_admin,admin,branch'),
    ('audit.view','super_admin,admin,accountant')
  ) as t(permission, roles)
  loop
    foreach r in array enum_range(null::public.app_role) loop
      continue when r::text in ('cashier','accountant');
      -- cashier and accountant are retired roles: they are not in the matrix any more, so the seed writes no
      -- rows for them. A row here would hand a retired role a permission nobody can see and nobody can take back.
      insert into public.role_permissions(company_id, role, permission, allowed)
      values (p_company, r, rec.permission, r::text = any(string_to_array(rec.roles, ',')))
      on conflict do nothing;
    end loop;
  end loop;

  insert into public.sensitive_actions(company_id, action_key, level, description) values
    (p_company, 'inventory.policy_change', 'grant_required', 'تغيير وضع مخزون المتجر الإلكتروني'),
    (p_company, 'code.template.structure', 'grant_required', 'تغيير بنية قالب الأكواد بعد وجود أكواد مستخدمة'),
    (p_company, 'roles.manage', 'super_admin', 'تعديل مصفوفة الأدوار والصلاحيات'),
    (p_company, 'staff.admin_manage', 'super_admin', 'إضافة مدير نظام أو تغيير صلاحياته'),
    (p_company, 'device.register', 'grant_required', 'تسجيل جهاز فرع جديد'),
    (p_company, 'attendance.edit_closed_month', 'grant_required', 'تعديل الحضور بعد إغلاق الشهر'),
    (p_company, 'invoice.template_change', 'grant_required', 'تغيير قالب الفاتورة والحقول الضريبية'),
    (p_company, 'price.change_large', 'grant_required', 'تغيير سعر أو خصم فوق الحد المسموح'),
    (p_company, 'record.delete', 'super_admin', 'حذف أي سجل أو تعديل فاتورة مرحّلة'),
    (p_company, 'backup.restore', 'super_admin', 'استعادة نسخة احتياطية'),
    (p_company, 'settings.attendance.accumulation', 'grant_required', 'تغيير طريقة تجميع نقاط الحضور'),
    (p_company, 'settings.pos.max_discount_percent', 'grant_required', 'تغيير الحد الأقصى لخصم الكاشير'),
    (p_company, 'settings.returns.window_days', 'grant_required', 'تغيير مدة الاسترجاع')
  on conflict do nothing;

  insert into public.setting_definitions(company_id, key, label, value_type, min_value, max_value, default_value) values
    (p_company, 'attendance.accumulation', 'تجميع نقاط الحضور (monthly أو cumulative)', 'text', null, null, '"monthly"'),
    (p_company, 'attendance.warning_threshold', 'حد النقاط الذي يظهر عنده تنبيه', 'number', -100, 0, '-4'),
    (p_company, 'attendance.report_threshold', 'حد النقاط الذي يُرفع عنده تقرير للإدارة', 'number', -100, 0, '-8'),
    (p_company, 'attendance.auto_payroll_deduction', 'خصم تلقائي من الراتب (غير مفعل افتراضيًا)', 'boolean', null, null, 'false'),
    (p_company, 'pos.max_discount_percent', 'الحد الأقصى لخصم الكاشير %', 'number', 0, 100, '10'),
    (p_company, 'pos.offline_max_quantity', 'الحد الأقصى للكمية المباعة دون اتصال لكل صنف', 'number', 0, 1000, '5'),
    (p_company, 'returns.window_days', 'مدة الاسترجاع بالأيام', 'number', 0, 365, '14'),
    (p_company, 'returns.max_reprints', 'عدد مرات إعادة طباعة الفاتورة', 'number', 0, 20, '3'),
    (p_company, 'stock.low_threshold', 'حد التنبيه للمخزون المنخفض', 'number', 0, 1000, '3'),
    (p_company, 'store.reservation_minutes', 'مدة حجز طلب المتجر بالدقائق', 'number', 5, 10080, '120'),
    (p_company, 'customers.cashier_sees_full_phone', 'إظهار رقم العميل كاملًا للكاشير', 'boolean', null, null, 'false')
  on conflict do nothing;

  insert into public.feature_flags(company_id, key, enabled, config) values
    (p_company, 'pos', true, '{}'), (p_company, 'inventory', true, '{}'), (p_company, 'transfers', true, '{}'),
    (p_company, 'attendance', true, '{}'), (p_company, 'online_store', true, '{}'), (p_company, 'coupons', false, '{}'),
    (p_company, 'loyalty', false, '{}'), (p_company, 'gift_cards', false, '{}'), (p_company, 'credit_sales', false, '{}'),
    (p_company, 'eta_connector', false, '{}'), (p_company, 'training_mode', true, '{}')
  on conflict do nothing;
end $function$;

CREATE OR REPLACE FUNCTION public.set_employee_schedule(p_employee uuid, p_days jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d jsonb; n integer := 0; v_sched uuid; v_off boolean; v_wd integer; v_br uuid;
begin
  if public.current_app_role() not in ('super_admin','admin','branch') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  select branch_id into v_br from public.profiles where id = p_employee and company_id = public.current_company_id() and active;
  if not found then raise exception 'INVALID_EMPLOYEE'; end if;
  if public.current_app_role() = 'branch' and v_br is distinct from (select branch_id from public.profiles where id = auth.uid()) then raise exception 'FORBIDDEN_BRANCH'; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.trg_notify_red_attendance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare nm text;
begin
  select full_name into nm from public.profiles where id = new.employee_id;
  perform public.emit_notification(new.company_id, 'attendance.red', 'warning',
    case when new.event_type = 'clock_in' then 'تأخير في الحضور' else 'انصراف مبكر' end, coalesce(nm, 'موظف'),
    array['admin','branch'], new.branch_id, null, 'attendance_event', new.id::text, 'attendance', 'att:' || new.id::text);
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.trg_notify_transfer_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare target_branch uuid; label text;
begin
  select branch_id into target_branch from public.locations where id = new.to_location;
  label := case new.status::text when 'approved' then 'تم اعتماد التحويل' when 'preparing' then 'التحويل قيد التجهيز' when 'in_transit' then 'تحويل في الطريق للاستلام'
    when 'partially_received' then 'استلام جزئي للتحويل' when 'completed' then 'اكتمل استلام التحويل' when 'cancelled' then 'أُلغي التحويل' else 'تغيّرت حالة التحويل' end;
  perform public.emit_notification(new.company_id, 'transfer.' || new.status::text,
    case when new.status::text in ('partially_received','cancelled') then 'warning' else 'info' end, label, 'مستند رقم ' || new.document_no,
    array['admin','stock_keeper','branch'], target_branch, null, 'transfer', new.id::text, 'transfers', 'transfer:' || new.id::text || ':' || new.status::text);
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.void_sale(p_sale uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id();
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','branch')
     and not public.has_permission('sales.return') then raise exception 'FORBIDDEN'; end if;
  return public.void_sale_core(c, null, p_sale, p_reason, auth.uid());
end $function$;

drop policy if exists "sale_payments_read" on public.sale_payments;
create policy "sale_payments_read" on public.sale_payments as permissive for select to public using (((sale_id IN ( SELECT s.id
   FROM sales s
  WHERE ((s.company_id = current_company_id()) AND ((current_app_role() <> 'branch'::app_role) OR (s.branch_id = ( SELECT p.branch_id
           FROM profiles p
          WHERE (p.id = auth.uid()))))))) AND (current_app_role() = ANY (ARRAY['super_admin'::app_role, 'admin'::app_role, 'branch'::app_role, 'accountant'::app_role, 'cashier'::app_role]))));

drop policy if exists "online_order_events_company_read" on public.online_order_events;
create policy "online_order_events_company_read" on public.online_order_events as permissive for select to public using (((company_id = current_company_id()) AND (current_app_role() <> 'branch'::app_role)));

drop policy if exists "stock_adjustments_company_select" on public.stock_adjustments;
create policy "stock_adjustments_company_select" on public.stock_adjustments as permissive for select to authenticated using (((company_id = current_company_id()) AND ((current_app_role() <> 'branch'::app_role) OR (location_id IN ( SELECT l.id
   FROM locations l
  WHERE (l.branch_id = ( SELECT p.branch_id
           FROM profiles p
          WHERE (p.id = auth.uid()))))))));

drop policy if exists "stock_adjustment_lines_company_select" on public.stock_adjustment_lines;
create policy "stock_adjustment_lines_company_select" on public.stock_adjustment_lines as permissive for select to authenticated using ((EXISTS ( SELECT 1
   FROM stock_adjustments a
  WHERE ((a.id = stock_adjustment_lines.adjustment_id) AND (a.company_id = current_company_id()) AND ((current_app_role() <> 'branch'::app_role) OR (a.location_id IN ( SELECT l.id
           FROM locations l
          WHERE (l.branch_id = ( SELECT p.branch_id
                   FROM profiles p
                  WHERE (p.id = auth.uid()))))))))));

drop policy if exists "offline_quotas_company" on public.branch_offline_quotas;
create policy "offline_quotas_company" on public.branch_offline_quotas as permissive for all to public using (((branch_id IN ( SELECT b.id
   FROM branches b
  WHERE (b.company_id = current_company_id()))) AND ((current_app_role() <> 'branch'::app_role) OR (branch_id = ( SELECT p.branch_id
   FROM profiles p
  WHERE (p.id = auth.uid())))))) with check ((branch_id IN ( SELECT b.id
   FROM branches b
  WHERE (b.company_id = current_company_id()))));
