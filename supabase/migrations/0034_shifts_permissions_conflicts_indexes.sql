-- 0034: shifts review + administrative close, permissions for the attendance/shift/sync actions, offline-sale conflict handling,
-- backup staleness alert and performance indexes.

-- ===== A. Offline sales are never rejected: quota differences become reconciliation conflicts =====
create table if not exists public.sync_conflicts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid not null references public.branches(id),
  device_id text not null,
  event_id uuid not null,
  kind text not null check (kind in ('quota_not_configured','quota_exceeded')),
  variant_id uuid not null references public.variants(id),
  quantity integer not null check (quantity > 0),
  detail text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id),
  resolution_note text,
  unique (event_id, variant_id, kind)
);
create index if not exists sync_conflicts_open_idx on public.sync_conflicts(company_id, created_at desc) where resolved_at is null;
alter table public.sync_conflicts enable row level security;
revoke all on public.sync_conflicts from anon, authenticated;

create or replace function public.process_branch_outbox(p_branch uuid,p_device text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  ev record; payload jsonb; line jsonb; payment jsonb; company uuid; branch_location uuid;
  sale_uuid uuid; return_uuid uuid; canonical_customer uuid; quota_row uuid; quota_remaining int;
  sold_qty int; returned_qty int; unit_price bigint; actual_time time; schedule_row record; v_rule_key text; points_value numeric;
  processed_count int:=0; quarantined_count int:=0; skipped_count int:=0; total_payments bigint; line_qty int;
begin
  select company_id into company from public.branches where id=p_branch and active=true;
  if company is null then raise exception 'UNKNOWN_BRANCH'; end if;
  select id into branch_location from public.locations where branch_id=p_branch and kind='branch' and active=true limit 1;
  for ev in select * from public.outbox where branch_id=p_branch and device_id=p_device and processed_at is null and quarantined_at is null order by created_at,id for update loop
   begin
    payload:=ev.payload;
    if ev.event_type='customer.upsert' then
      insert into public.customers(id,company_id,phone_normalized,name,phone_last4,updated_at)
      values((payload->>'id')::uuid,company,payload->>'phoneNormalized',payload->>'name',right(payload->>'phoneNormalized',4),coalesce((payload->>'updatedAt')::timestamptz,now()))
      on conflict(company_id,phone_normalized) do update
      set name=case when excluded.updated_at>=customers.updated_at then excluded.name else customers.name end,
          updated_at=greatest(customers.updated_at,excluded.updated_at)
      returning id into canonical_customer;
      insert into public.sync_customer_id_map(company_id,local_customer_id,canonical_customer_id,branch_id)
      values(company,(payload->>'id')::uuid,canonical_customer,p_branch)
      on conflict(company_id,local_customer_id) do update set canonical_customer_id=excluded.canonical_customer_id;

    elsif ev.event_type='sale.posted' then
      sale_uuid:=(payload->>'saleId')::uuid;
      if exists(select 1 from public.sales where id=sale_uuid) then
        skipped_count:=skipped_count+1;
      else
        if branch_location is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
        canonical_customer:=null;
        if nullif(payload->>'customerId','') is not null then
          select canonical_customer_id into canonical_customer from public.sync_customer_id_map
          where company_id=company and local_customer_id=(payload->>'customerId')::uuid;
          if canonical_customer is null and exists(select 1 from public.customers where id=(payload->>'customerId')::uuid and company_id=company) then canonical_customer:=(payload->>'customerId')::uuid; end if;
        end if;
        insert into public.sales(id,company_id,branch_id,device_id,invoice_no,customer_id,subtotal_minor,discount_minor,tax_minor,total_minor,paid_minor,training,status,occurred_at)
        values(sale_uuid,company,p_branch,p_device,payload->>'invoiceNo',canonical_customer,(payload->>'totalMinor')::bigint,0,0,(payload->>'totalMinor')::bigint,coalesce((payload->>'paidMinor')::bigint,(payload->>'totalMinor')::bigint),false,'posted',(payload->>'occurredAt')::timestamptz);
        for line in select * from jsonb_array_elements(payload->'lines') loop
          line_qty:=(line->>'quantity')::int;
          if line_qty<1 or line_qty>1000 then raise exception 'INVALID_SALE_LINE'; end if;
          insert into public.sale_lines(sale_id,variant_id,quantity,unit_price_minor)
          values(sale_uuid,(line->>'variantId')::uuid,line_qty,(line->>'unitPriceMinor')::bigint);
          -- A sale that already happened at the counter is ALWAYS recorded: the customer paid and left with the goods. When the offline
          -- quota was missing, expired or exceeded, the sale stays and the difference becomes a reconciliation conflict for the admins.
          quota_row:=null; quota_remaining:=0;
          select id, allocated-consumed into quota_row, quota_remaining from public.branch_offline_quotas
          where branch_id=p_branch and variant_id=(line->>'variantId')::uuid and valid_until>=(payload->>'occurredAt')::timestamptz for update;
          if quota_row is null then
            insert into public.sync_conflicts(company_id,branch_id,device_id,event_id,kind,variant_id,quantity,detail)
            values(company,p_branch,p_device,ev.id,'quota_not_configured',(line->>'variantId')::uuid,line_qty,'invoice '||coalesce(payload->>'invoiceNo','?')||': no valid offline quota at sale time')
            on conflict (event_id,variant_id,kind) do nothing;
            perform public.emit_notification(company,'sync.conflict','warning','تعارض مخزون من بيع دون اتصال','invoice '||coalesce(payload->>'invoiceNo','?')||': لا توجد حصة صالحة وقت البيع',array['admin','stock_keeper'],p_branch,null,'sync_conflict',ev.id::text,'quotas','conflict:'||ev.id::text);
          else
            update public.branch_offline_quotas set consumed=consumed+least(line_qty,quota_remaining) where id=quota_row;
            if line_qty>quota_remaining then
              insert into public.sync_conflicts(company_id,branch_id,device_id,event_id,kind,variant_id,quantity,detail)
              values(company,p_branch,p_device,ev.id,'quota_exceeded',(line->>'variantId')::uuid,line_qty-quota_remaining,'invoice '||coalesce(payload->>'invoiceNo','?')||': sold '||line_qty||' but only '||quota_remaining||' were left in the quota')
              on conflict (event_id,variant_id,kind) do nothing;
              perform public.emit_notification(company,'sync.conflict','warning','تعارض مخزون من بيع دون اتصال','invoice '||coalesce(payload->>'invoiceNo','?')||': بيع أكثر من الحصة المتبقية',array['admin','stock_keeper'],p_branch,null,'sync_conflict',ev.id::text,'quotas','conflict:'||ev.id::text);
            end if;
          end if;
          insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,device_id,created_at)
          values(company,branch_location,(line->>'variantId')::uuid,'sale',-line_qty,'sale',sale_uuid,p_device,(payload->>'occurredAt')::timestamptz);
        end loop;
        total_payments:=0;
        if jsonb_typeof(payload->'payments')='array' then
          for payment in select * from jsonb_array_elements(payload->'payments') loop
            if (payment->>'amountMinor')::bigint<0 then raise exception 'INVALID_PAYMENT'; end if;
            insert into public.sale_payments(sale_id,method,amount_minor,reference)
            values(sale_uuid,coalesce(payment->>'method','cash'),(payment->>'amountMinor')::bigint,nullif(payment->>'reference',''));
            total_payments:=total_payments+(payment->>'amountMinor')::bigint;
          end loop;
        else
          total_payments:=coalesce((payload->>'paidMinor')::bigint,(payload->>'totalMinor')::bigint);
          insert into public.sale_payments(sale_id,method,amount_minor) values(sale_uuid,'cash',total_payments);
        end if;
        if total_payments<>coalesce((payload->>'paidMinor')::bigint,(payload->>'totalMinor')::bigint) then raise exception 'PAYMENT_TOTAL_MISMATCH'; end if;
      end if;

    elsif ev.event_type='return.posted' then
      return_uuid:=(payload->>'returnId')::uuid;
      if not exists(select 1 from public.returns where id=return_uuid) then
        if branch_location is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
        if not exists(select 1 from public.sales where id=(payload->>'saleId')::uuid and branch_id=p_branch and training=false) then raise exception 'RETURN_SALE_NOT_FOUND'; end if;
        insert into public.returns(id,original_sale_id,branch_id,document_no,reason)
        values(return_uuid,(payload->>'saleId')::uuid,p_branch,payload->>'documentNo',payload->>'reason');
        for line in select * from jsonb_array_elements(payload->'lines') loop
          sold_qty:=0; returned_qty:=0; unit_price:=0;
          select coalesce(sum(quantity),0) into sold_qty from public.sale_lines where sale_id=(payload->>'saleId')::uuid and variant_id=(line->>'variantId')::uuid;
          select coalesce(sum(rl.quantity),0) into returned_qty from public.return_lines rl join public.returns r on r.id=rl.return_id where r.original_sale_id=(payload->>'saleId')::uuid and rl.variant_id=(line->>'variantId')::uuid;
          select unit_price_minor into unit_price from public.sale_lines where sale_id=(payload->>'saleId')::uuid and variant_id=(line->>'variantId')::uuid order by id limit 1;
          line_qty:=(line->>'quantity')::int;
          if line_qty<1 or returned_qty+line_qty>sold_qty then raise exception 'RETURN_QUANTITY_EXCEEDED'; end if;
          insert into public.return_lines(return_id,variant_id,quantity,refund_minor) values(return_uuid,(line->>'variantId')::uuid,line_qty,coalesce((line->>'refundMinor')::bigint,unit_price*line_qty));
          insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,device_id,created_at,reason)
          values(company,branch_location,(line->>'variantId')::uuid,'return_in',line_qty,'return',return_uuid,p_device,(payload->>'occurredAt')::timestamptz,payload->>'reason');
        end loop;
        insert into public.audit_logs(company_id,branch_id,action,entity,entity_id,after_data)
        values(company,p_branch,'sale.returned','return',return_uuid::text,payload);
      else
        skipped_count:=skipped_count+1;
      end if;

    elsif ev.event_type='attendance.recorded' then
      if not exists(select 1 from public.attendance_events where id=(payload->>'eventId')::uuid) then
        if not exists(select 1 from public.profiles where id=(payload->>'employeeId')::uuid and company_id=company and branch_id=p_branch and active=true) then raise exception 'ATTENDANCE_EMPLOYEE_INVALID'; end if;
        actual_time:=((payload->>'occurredAt')::timestamptz at time zone 'Africa/Cairo')::time;
        select s.start_time,s.end_time,s.grace_minutes,s.early_leave_grace_minutes into schedule_row
        from public.employee_weekly_schedule e join public.attendance_schedules s on s.id=e.schedule_id
        where e.employee_id=(payload->>'employeeId')::uuid and e.weekday=extract(dow from (payload->>'occurredAt')::timestamptz at time zone 'Africa/Cairo')::int and not e.off_day and s.active limit 1;
        if payload->>'eventType'='clock_in' then
          if schedule_row.start_time is null then v_rule_key:='clock_in_on_time';
          elsif actual_time<schedule_row.start_time then v_rule_key:='clock_in_early';
          elsif actual_time>schedule_row.start_time+make_interval(mins=>schedule_row.grace_minutes) then v_rule_key:='clock_in_late';
          else v_rule_key:='clock_in_on_time'; end if;
        elsif payload->>'eventType'='clock_out' then
          if schedule_row.end_time is null then v_rule_key:='clock_out_on_time';
          elsif actual_time<schedule_row.end_time-make_interval(mins=>schedule_row.early_leave_grace_minutes) then v_rule_key:='clock_out_early';
          elsif actual_time>schedule_row.end_time then v_rule_key:='clock_out_overtime';
          else v_rule_key:='clock_out_on_time'; end if;
        else raise exception 'INVALID_ATTENDANCE_EVENT'; end if;
        select points into points_value from public.attendance_point_rules where company_id=company and attendance_point_rules.rule_key=v_rule_key and active order by version desc limit 1;
        insert into public.attendance_events(id,company_id,branch_id,employee_id,device_id,event_type,occurred_at,clock_source,points,reason)
        values((payload->>'eventId')::uuid,company,p_branch,(payload->>'employeeId')::uuid,p_device,payload->>'eventType',(payload->>'occurredAt')::timestamptz,coalesce(payload->>'clockSource','branch-pos'),coalesce(points_value,0),payload->>'reason');
      else skipped_count:=skipped_count+1; end if;

    elsif ev.event_type='shift.opened' then
      if not exists(select 1 from public.cash_shifts where id=(payload->>'shiftId')::uuid) then
        if not exists(select 1 from public.profiles where id=(payload->>'cashierId')::uuid and company_id=company and branch_id=p_branch and active=true) then raise exception 'SHIFT_CASHIER_INVALID'; end if;
        insert into public.cash_shifts(id,branch_id,device_id,cashier_id,opened_at,opening_cash_minor)
        values((payload->>'shiftId')::uuid,p_branch,p_device,(payload->>'cashierId')::uuid,(payload->>'openedAt')::timestamptz,(payload->>'openingCashMinor')::bigint);
      else skipped_count:=skipped_count+1; end if;

    elsif ev.event_type='shift.closed' then
      update public.cash_shifts set closed_at=(payload->>'closedAt')::timestamptz,expected_cash_minor=(payload->>'expectedCashMinor')::bigint,actual_cash_minor=(payload->>'actualCashMinor')::bigint,variance_minor=(payload->>'varianceMinor')::bigint
      where id=(payload->>'shiftId')::uuid and branch_id=p_branch and device_id=p_device and closed_at is null;
      if not found and not exists(select 1 from public.cash_shifts where id=(payload->>'shiftId')::uuid and closed_at is not null) then raise exception 'SHIFT_NOT_FOUND'; end if;

    else
      raise exception 'UNSUPPORTED_BRANCH_EVENT:%',ev.event_type;
    end if;
    update public.outbox set processed_at=now() where id=ev.id;
    processed_count:=processed_count+1;
   exception when others then
    -- one bad event must never block the rest of the branch queue: undo only this event, quarantine it and alert the admins
    update public.outbox set quarantined_at=now(), error=left(sqlerrm,500) where id=ev.id;
    quarantined_count:=quarantined_count+1;
    perform public.emit_notification(company,'sync.event_failed','critical','فشل معالجة عملية من الفرع', ev.event_type || ': ' || left(sqlerrm,160),
      array['admin'], p_branch, null, 'outbox', ev.id::text, 'quotas', 'outbox-fail:' || ev.id::text);
   end;
  end loop;
  update public.sync_devices set last_seen_at=now() where id=p_device and branch_id=p_branch;
  return jsonb_build_object('processed',processed_count,'alreadyApplied',skipped_count,'quarantined',quarantined_count);
end $$;

create or replace function public.admin_sync_conflicts()
returns table(id uuid, branch_name text, device_id text, kind text, sku text, model_name text, size text, color_name text, quantity integer, detail text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if public.current_app_role() is null or not public.has_permission('sync.resolve_conflicts') then raise exception 'FORBIDDEN'; end if;
  return query
  select c.id, b.name, c.device_id, c.kind, v.sku, m.name, v.size, v.color_name, c.quantity, c.detail, c.created_at
    from public.sync_conflicts c join public.branches b on b.id = c.branch_id join public.variants v on v.id = c.variant_id join public.models m on m.id = v.model_id
   where c.company_id = public.current_company_id() and c.resolved_at is null
   order by c.created_at desc limit 200;
end $$;
revoke all on function public.admin_sync_conflicts() from public, anon;
grant execute on function public.admin_sync_conflicts() to authenticated;

-- The admin reviewed the difference (usually followed by a stock adjustment or a new quota) and documents the decision.
create or replace function public.resolve_sync_conflict(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare c public.sync_conflicts%rowtype;
begin
  if public.current_app_role() is null or not public.has_permission('sync.resolve_conflicts') then raise exception 'FORBIDDEN'; end if;
  if coalesce(length(trim(p_note)), 0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  select * into c from public.sync_conflicts where id = p_id and company_id = public.current_company_id() and resolved_at is null for update;
  if not found then raise exception 'CONFLICT_NOT_FOUND'; end if;
  update public.sync_conflicts set resolved_at = now(), resolved_by = auth.uid(), resolution_note = trim(p_note) where id = p_id;
  perform public.write_audit('sync.conflict_resolved', 'sync_conflict', p_id::text, to_jsonb(c), jsonb_build_object('note', trim(p_note)), c.branch_id);
end $$;
revoke all on function public.resolve_sync_conflict(uuid,text) from public, anon;
grant execute on function public.resolve_sync_conflict(uuid,text) to authenticated;

-- ===== B. Cash shifts: review and administrative close =====
alter table public.cash_shifts
  add column if not exists reviewed_by uuid references public.profiles(id),
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_note text,
  add column if not exists force_closed boolean not null default false,
  add column if not exists force_closed_by uuid references public.profiles(id);

create or replace function public.review_cash_shift(p_shift uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s public.cash_shifts%rowtype; my_branch uuid;
begin
  if public.current_app_role() is null or not public.has_permission('shifts.review') then raise exception 'FORBIDDEN'; end if;
  select cs.* into s from public.cash_shifts cs join public.branches b on b.id = cs.branch_id where cs.id = p_shift and b.company_id = public.current_company_id() for update of cs;
  if not found then raise exception 'SHIFT_NOT_FOUND'; end if;
  if public.current_app_role()::text not in ('super_admin','admin','accountant') then
    select branch_id into my_branch from public.profiles where id = auth.uid();
    if s.branch_id is distinct from my_branch then raise exception 'FORBIDDEN_BRANCH'; end if;
  end if;
  if s.closed_at is null then raise exception 'SHIFT_STILL_OPEN'; end if;
  if s.reviewed_at is not null then raise exception 'ALREADY_REVIEWED'; end if;
  if s.cashier_id = auth.uid() then raise exception 'CANNOT_REVIEW_OWN_SHIFT'; end if;
  if coalesce(s.variance_minor, 0) <> 0 and coalesce(length(trim(p_note)), 0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  update public.cash_shifts set reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(trim(p_note), '') where id = p_shift;
  perform public.write_audit('cash_shift.reviewed', 'cash_shift', p_shift::text, jsonb_build_object('variance_minor', s.variance_minor, 'expected_cash_minor', s.expected_cash_minor, 'actual_cash_minor', s.actual_cash_minor), jsonb_build_object('note', p_note), s.branch_id);
end $$;
revoke all on function public.review_cash_shift(uuid,text) from public, anon;
grant execute on function public.review_cash_shift(uuid,text) to authenticated;

-- Closes a shift the cashier forgot (or could not) close. Expected cash = opening cash + cash payments of the shift's sales - refunds of the branch since opening.
create or replace function public.force_close_cash_shift(p_shift uuid, p_actual_cash_minor bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.cash_shifts%rowtype; cash_in bigint; refunds bigint; expected bigint; variance bigint;
begin
  if public.current_app_role() is null or not public.has_permission('shifts.force_close') then raise exception 'FORBIDDEN'; end if;
  if p_actual_cash_minor is null or p_actual_cash_minor < 0 then raise exception 'INVALID_AMOUNT'; end if;
  if coalesce(length(trim(p_reason)), 0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  select cs.* into s from public.cash_shifts cs join public.branches b on b.id = cs.branch_id where cs.id = p_shift and b.company_id = public.current_company_id() for update of cs;
  if not found then raise exception 'SHIFT_NOT_FOUND'; end if;
  if s.closed_at is not null then raise exception 'SHIFT_ALREADY_CLOSED'; end if;
  select coalesce(sum(sp.amount_minor), 0) into cash_in from public.sale_payments sp join public.sales sa on sa.id = sp.sale_id
   where sa.branch_id = s.branch_id and sa.device_id = s.device_id and not sa.training and sa.occurred_at >= s.opened_at and sp.method = 'cash';
  select coalesce(sum(rl.refund_minor), 0) into refunds from public.returns rt join public.return_lines rl on rl.return_id = rt.id
   where rt.branch_id = s.branch_id and rt.created_at >= s.opened_at;
  expected := s.opening_cash_minor + cash_in - refunds;
  variance := p_actual_cash_minor - expected;
  update public.cash_shifts set closed_at = now(), expected_cash_minor = expected, actual_cash_minor = p_actual_cash_minor, variance_minor = variance, force_closed = true, force_closed_by = auth.uid() where id = p_shift;
  perform public.write_audit('cash_shift.force_closed', 'cash_shift', p_shift::text, jsonb_build_object('closed_at', null), jsonb_build_object('expected_cash_minor', expected, 'actual_cash_minor', p_actual_cash_minor, 'variance_minor', variance, 'reason', trim(p_reason)), s.branch_id);
  perform public.emit_notification(public.current_company_id(), 'shift.force_closed', case when variance <> 0 then 'warning' else 'info' end, 'إغلاق إداري لوردية', 'فرق الخزينة: ' || (variance / 100.0)::numeric(12,2) || ' ج.م — ' || left(trim(p_reason), 100),
    array['admin','accountant'], s.branch_id, null, 'cash_shift', p_shift::text, 'shifts', 'shift-force:' || p_shift::text);
  return jsonb_build_object('expected_cash_minor', expected, 'actual_cash_minor', p_actual_cash_minor, 'variance_minor', variance);
end $$;
revoke all on function public.force_close_cash_shift(uuid,bigint,text) from public, anon;
grant execute on function public.force_close_cash_shift(uuid,bigint,text) to authenticated;

-- ===== C. Permission matrix for attendance, shift and sync actions =====
insert into public.role_permissions(company_id, role, permission, allowed)
select c.id, r.role::public.app_role, p.permission, (r.role = any (string_to_array(p.roles, ',')))
  from public.companies c
  cross join (values
    ('attendance.leave_decide','super_admin,admin,branch_manager'), ('attendance.dispute_decide','super_admin,admin,branch_manager'),
    ('attendance.generate_absences','super_admin,admin,branch_manager'), ('attendance.recalculate','super_admin,admin'),
    ('shifts.review','super_admin,admin,accountant,branch_manager'), ('shifts.force_close','super_admin,admin'),
    ('sync.retry_outbox','super_admin,admin'), ('sync.resolve_conflicts','super_admin,admin')) as p(permission, roles)
  cross join (values ('super_admin'),('admin'),('branch_manager'),('cashier'),('stock_keeper'),('accountant')) as r(role)
on conflict (company_id, role, permission) do nothing;

create or replace function public.decide_attendance_leave(p_id uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare l public.attendance_leaves%rowtype;
begin
  if public.current_app_role() is null or not public.has_permission('attendance.leave_decide') then raise exception 'FORBIDDEN'; end if;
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
  if public.current_app_role() is null or not public.has_permission('attendance.dispute_decide') then raise exception 'FORBIDDEN'; end if;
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
  if public.current_app_role() is null or not public.has_permission('attendance.generate_absences') then raise exception 'FORBIDDEN'; end if;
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

create or replace function public.recalculate_attendance_period(p_from date, p_to date, p_reason text, p_branch uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id(); e record; cur numeric; nw record; delta numeric; checked integer := 0; fixed integer := 0; skipped integer := 0; today date := (now() at time zone 'Africa/Cairo')::date;
begin
  if public.current_app_role() is null or not public.has_permission('attendance.recalculate') then raise exception 'FORBIDDEN'; end if;
  if coalesce(length(trim(p_reason)), 0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  if p_to >= today or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 62 then raise exception 'RANGE_TOO_LARGE'; end if;
  for e in select * from public.attendance_events ev
            where ev.company_id = c and ev.event_type in ('clock_in','clock_out') and ev.rule_key is not null
              and (ev.occurred_at at time zone 'Africa/Cairo')::date between p_from and p_to and (p_branch is null or ev.branch_id = p_branch)
            order by ev.occurred_at loop
    checked := checked + 1;
    if exists (select 1 from public.attendance_month_closures mc where mc.company_id = c
                and mc.year = extract(year from e.occurred_at at time zone 'Africa/Cairo')::int and mc.month = extract(month from e.occurred_at at time zone 'Africa/Cairo')::int) then
      skipped := skipped + 1; continue;
    end if;
    select e.points + coalesce(sum(co.points), 0) into cur from public.attendance_events co where co.corrects_event_id = e.id;
    select * into nw from public.attendance_classify(c, e.employee_id, e.event_type, e.occurred_at);
    delta := coalesce(nw.points, 0) - cur;
    if delta <> 0 then
      insert into public.attendance_events(company_id, branch_id, employee_id, device_id, event_type, occurred_at, clock_source, points, reason, corrects_event_id, color)
      values (e.company_id, e.branch_id, e.employee_id, 'admin-web', 'correction', e.occurred_at, 'admin-web', delta, 'إعادة احتساب: ' || trim(p_reason), e.id, 'grey');
      fixed := fixed + 1;
    end if;
  end loop;
  perform public.write_audit('attendance.recalculated', 'attendance_period', p_from::text || '..' || p_to::text, null,
    jsonb_build_object('reason', trim(p_reason), 'checked', checked, 'corrections', fixed, 'skipped_closed_months', skipped, 'branch', p_branch), p_branch);
  return jsonb_build_object('checked', checked, 'corrections', fixed, 'skipped_closed_months', skipped);
end $$;

create or replace function public.admin_failed_outbox()
returns table(id uuid, branch_name text, device_id text, event_type text, error text, created_at timestamptz, quarantined_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if public.current_app_role() is null or not public.has_permission('sync.retry_outbox') then raise exception 'FORBIDDEN'; end if;
  return query
  select o.id, b.name, o.device_id, o.event_type, o.error, o.created_at, o.quarantined_at
    from public.outbox o join public.branches b on b.id = o.branch_id
   where o.company_id = public.current_company_id() and o.quarantined_at is not null and o.processed_at is null
   order by o.quarantined_at desc limit 200;
end $$;

create or replace function public.retry_quarantined_outbox(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.outbox%rowtype; res jsonb;
begin
  if public.current_app_role() is null or not public.has_permission('sync.retry_outbox') then raise exception 'FORBIDDEN'; end if;
  select * into o from public.outbox where id = p_id and company_id = public.current_company_id() and quarantined_at is not null and processed_at is null for update;
  if not found then raise exception 'EVENT_NOT_FOUND'; end if;
  -- the whole device queue is released: later events may depend on the failed one and are processed in their original order
  update public.outbox set quarantined_at = null, error = null where branch_id = o.branch_id and device_id = o.device_id and quarantined_at is not null and processed_at is null;
  res := public.process_branch_outbox(o.branch_id, o.device_id);
  perform public.write_audit('outbox.retry', 'outbox', p_id::text, jsonb_build_object('event_type', o.event_type, 'error', o.error), res, o.branch_id);
  return res;
end $$;

create or replace function public.run_system_checks()
returns integer language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id(); r record; n integer := 0; cnt integer;
begin
  if c is null or public.current_app_role()::text not in ('super_admin','admin','stock_keeper','branch_manager') then raise exception 'FORBIDDEN'; end if;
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
         r.zero_cnt || ' صنف نافد و' || r.low_cnt || ' صنف منخفض (٢ قطعة أو أقل)', array['admin','stock_keeper','branch_manager'], r.branch_id, null,
         'location', r.id::text, 'stock', 'lowstock:' || r.id::text || ':' || (now() at time zone 'Africa/Cairo')::date::text) then n := n + 1; end if;
  end loop;
  -- 2) devices that stopped syncing for more than 24 hours
  for r in select d.id, d.branch_id, d.last_seen_at from public.sync_devices d where d.company_id = c and d.active and d.last_seen_at is not null and d.last_seen_at < now() - interval '24 hours' loop
    if public.emit_notification(c, 'device.stale', 'warning', 'جهاز فرع لم يتزامن منذ أكثر من 24 ساعة', 'الجهاز ' || r.id,
         array['admin','branch_manager'], r.branch_id, null, 'sync_device', r.id, 'quotas', 'device:' || r.id || ':' || (now() at time zone 'Africa/Cairo')::date::text) then n := n + 1; end if;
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
    if public.emit_notification(c, 'attendance.open', 'warning', 'حضور مفتوح بدون انصراف', r.full_name, array['admin','branch_manager'], r.branch_id, null, 'attendance_event', r.id::text, 'attendance', 'open:' || r.id::text) then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ===== D. Indexes for the queries the admin tables, reports and sync actually run =====
do $$
declare spec record; cols text[]; ok boolean;
begin
  for spec in select * from (values
    ('sale_lines_sale_idx','sale_lines','sale_id'), ('sale_lines_variant_idx','sale_lines','variant_id'),
    ('sale_payments_sale_idx','sale_payments','sale_id'),
    ('sales_customer_idx','sales','customer_id'), ('sales_company_branch_occurred_idx','sales','company_id, branch_id, occurred_at desc'),
    ('returns_branch_created_idx','returns','branch_id, created_at desc'), ('returns_original_sale_idx','returns','original_sale_id'),
    ('return_lines_return_idx','return_lines','return_id'), ('return_lines_variant_idx','return_lines','variant_id'),
    ('audit_logs_company_created_idx','audit_logs','company_id, created_at desc'), ('audit_logs_entity_idx','audit_logs','company_id, entity, entity_id'),
    ('cashbox_movements_box_created_idx','cashbox_movements','cashbox_id, created_at desc'),
    ('attendance_absences_company_date_idx','attendance_absences','company_id, absence_date desc'),
    ('online_order_lines_order_idx','online_order_lines','order_id'), ('online_order_lines_variant_idx','online_order_lines','variant_id'),
    ('online_orders_customer_idx','online_orders','customer_id'),
    ('stock_intakes_company_created_idx','stock_intakes','company_id, created_at desc'), ('stock_intake_lines_intake_idx','stock_intake_lines','intake_id'), ('stock_intake_lines_variant_idx','stock_intake_lines','variant_id'),
    ('transfers_company_created_idx','transfers','company_id, created_at desc'), ('transfers_company_status_idx','transfers','company_id, status'),
    ('transfer_lines_transfer_idx','transfer_lines','transfer_id'), ('transfer_lines_variant_idx','transfer_lines','variant_id'),
    ('expenses_company_created_idx','expenses','company_id, created_at desc'), ('expenses_branch_created_idx','expenses','branch_id, created_at desc'),
    ('cash_shifts_branch_opened_idx','cash_shifts','branch_id, opened_at desc'), ('cash_shifts_cashier_idx','cash_shifts','cashier_id'),
    ('profiles_company_branch_idx','profiles','company_id, branch_id'), ('permission_grants_company_status_idx','permission_grants','company_id, status'),
    ('attendance_leaves_company_status_idx','attendance_leaves','company_id, status, date_from desc'), ('notification_states_user_idx','notification_states','user_id')
  ) as v(idx, tbl, idxcols) loop
    cols := string_to_array(replace(regexp_replace(spec.idxcols, '\s+(asc|desc)\y', '', 'gi'), ' ', ''), ',');
    select count(*) = cardinality(cols) into ok from information_schema.columns where table_schema = 'public' and table_name = spec.tbl and column_name = any (cols);
    if ok then execute format('create index if not exists %I on public.%I (%s)', spec.idx, spec.tbl, spec.idxcols); end if;
  end loop;
end $$;
create index if not exists outbox_device_pending_idx on public.outbox(branch_id, device_id, created_at) where processed_at is null;

-- Trigram indexes make the admin's contains-search (ILIKE '%text%') fast on large tables. Skipped silently where pg_trgm is unavailable.
do $$
begin
  create extension if not exists pg_trgm;
  create index if not exists customers_name_trgm_idx on public.customers using gin (name gin_trgm_ops);
  create index if not exists customers_phone_trgm_idx on public.customers using gin (phone_normalized gin_trgm_ops);
  create index if not exists sales_invoice_trgm_idx on public.sales using gin (invoice_no gin_trgm_ops);
  create index if not exists online_orders_no_trgm_idx on public.online_orders using gin (order_no gin_trgm_ops);
  create index if not exists transfers_doc_trgm_idx on public.transfers using gin (document_no gin_trgm_ops);
exception when others then
  raise notice 'pg_trgm indexes skipped: %', sqlerrm;
end $$;

notify pgrst, 'reload schema';
