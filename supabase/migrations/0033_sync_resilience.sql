-- 0033: (1) a poison outbox event no longer blocks the branch queue; (2) the "pending sync" metric counts events that were
-- received but not processed (the old received_at column is never filled); (3) admins can list and retry quarantined events.
alter table public.outbox add column if not exists quarantined_at timestamptz;
alter table public.outbox add column if not exists error text;
create index if not exists outbox_pending_idx on public.outbox(company_id, branch_id) where processed_at is null;

create or replace function public.process_branch_outbox(p_branch uuid,p_device text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  ev record; payload jsonb; line jsonb; payment jsonb; company uuid; branch_location uuid;
  sale_uuid uuid; return_uuid uuid; canonical_customer uuid; quota_row uuid;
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
          select id into quota_row from public.branch_offline_quotas
          where branch_id=p_branch and variant_id=(line->>'variantId')::uuid and valid_until>=(payload->>'occurredAt')::timestamptz for update;
          if quota_row is null then raise exception 'OFFLINE_QUOTA_NOT_CONFIGURED'; end if;
          update public.branch_offline_quotas set consumed=consumed+line_qty
          where id=quota_row and consumed+line_qty<=allocated;
          if not found then raise exception 'OFFLINE_QUOTA_EXCEEDED'; end if;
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

create or replace function public.admin_overview_stats(p_from date, p_to date, p_branch uuid default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid := p_branch;
  f timestamptz; t timestamptz; is_admin boolean;
  s_total bigint; s_count integer; ret_total bigint; profit bigint; cov numeric; exp_total bigint;
  o_status jsonb := '{}'::jsonb; o_rev bigint := 0; o_paid bigint := 0; o_unpaid integer := 0;
  st_units bigint; st_out integer; st_low integer; pend_appr integer := 0; pend_sync integer;
  att_red integer; att_events integer; series jsonb; by_branch jsonb; top_models jsonb; customers_new integer;
begin
  if c is null or r is null then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 400 then raise exception 'RANGE_TOO_LARGE'; end if;
  is_admin := r in ('super_admin','admin','accountant');
  if not is_admin then b := (select pr.branch_id from public.profiles pr where pr.id = auth.uid()); end if;
  if b is not null and not exists (select 1 from public.branches where id = b and company_id = c) then raise exception 'INVALID_BRANCH'; end if;
  f := p_from::timestamp at time zone 'Africa/Cairo';
  t := (p_to + 1)::timestamp at time zone 'Africa/Cairo';

  select count(*), coalesce(sum(total_minor), 0) into s_count, s_total from public.sales
   where company_id = c and not training and status = 'posted' and occurred_at >= f and occurred_at < t and (b is null or branch_id = b);

  select coalesce(sum(rl.refund_minor), 0) into ret_total
    from public.returns rt join public.return_lines rl on rl.return_id = rt.id join public.sales s on s.id = rt.original_sale_id
   where s.company_id = c and rt.created_at >= f and rt.created_at < t and (b is null or rt.branch_id = b);

  -- Estimated gross profit = line revenue - line discount - quantity * model cost; coverage tells how many lines had a cost.
  select coalesce(sum(sl.quantity * sl.unit_price_minor - sl.discount_minor - sl.quantity * coalesce(m.cost_minor, 0)), 0),
         coalesce(round(100.0 * count(m.cost_minor) / nullif(count(*), 0), 1), 0)
    into profit, cov
    from public.sales s join public.sale_lines sl on sl.sale_id = s.id join public.variants v on v.id = sl.variant_id join public.models m on m.id = v.model_id
   where s.company_id = c and not s.training and s.status = 'posted' and s.occurred_at >= f and s.occurred_at < t and (b is null or s.branch_id = b);

  select coalesce(sum(amount_minor), 0) into exp_total from public.expenses
   where company_id = c and created_at >= f and created_at < t and (b is null or branch_id = b);

  if b is null then
    select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb) into o_status
      from (select status, count(*) as n from public.online_orders where company_id = c and created_at >= f and created_at < t group by status) x;
    select coalesce(sum(total_minor), 0) into o_rev from public.online_orders where company_id = c and created_at >= f and created_at < t and status <> 'cancelled';
    select coalesce(sum(total_minor), 0) into o_paid from public.online_orders where company_id = c and created_at >= f and created_at < t and payment_status = 'paid';
    select count(*) into o_unpaid from public.online_orders where company_id = c and status not in ('cancelled') and payment_status in ('unpaid','awaiting_verification') and created_at >= f and created_at < t;
  end if;

  select coalesce(sum(ib.on_hand), 0), count(*) filter (where ib.on_hand <= 0), count(*) filter (where ib.on_hand between 1 and 2)
    into st_units, st_out, st_low
    from public.inventory_balances ib join public.locations l on l.id = ib.location_id
   where ib.company_id = c and l.active and (b is null or l.branch_id = b);

  if r in ('super_admin','admin') then
    select count(*) into pend_appr from public.permission_grants where company_id = c and status = 'pending';
  end if;
  select count(*) into pend_sync from public.outbox where company_id = c and processed_at is null and (b is null or branch_id = b);

  select count(*) filter (where color = 'red'), count(*) into att_red, att_events from public.attendance_events
   where company_id = c and event_type in ('clock_in','clock_out')
     and occurred_at >= date_trunc('day', now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo' and (b is null or branch_id = b);

  select count(*) into customers_new from public.customers where company_id = c and created_at >= f and created_at < t;

  select coalesce(jsonb_agg(jsonb_build_object('date', g.d::date, 'total', coalesce(x.total, 0), 'count', coalesce(x.cnt, 0)) order by g.d), '[]'::jsonb) into series
    from generate_series(p_from, p_to, interval '1 day') g(d)
    left join (select (occurred_at at time zone 'Africa/Cairo')::date as d, sum(total_minor) as total, count(*) as cnt from public.sales
                where company_id = c and not training and status = 'posted' and occurred_at >= f and occurred_at < t and (b is null or branch_id = b) group by 1) x on x.d = g.d::date;

  select coalesce(jsonb_agg(jsonb_build_object('branch_id', br.id, 'name', br.name, 'total', coalesce(x.total, 0), 'count', coalesce(x.cnt, 0)) order by coalesce(x.total, 0) desc), '[]'::jsonb) into by_branch
    from public.branches br
    left join (select branch_id, sum(total_minor) as total, count(*) as cnt from public.sales
                where company_id = c and not training and status = 'posted' and occurred_at >= f and occurred_at < t group by branch_id) x on x.branch_id = br.id
   where br.company_id = c and br.active and (b is null or br.id = b);

  select coalesce(jsonb_agg(z order by (z->>'revenue')::bigint desc), '[]'::jsonb) into top_models from (
    select jsonb_build_object('model', m.name, 'code', m.code, 'qty', sum(sl.quantity), 'revenue', sum(sl.quantity * sl.unit_price_minor - sl.discount_minor)) as z
      from public.sales s join public.sale_lines sl on sl.sale_id = s.id join public.variants v on v.id = sl.variant_id join public.models m on m.id = v.model_id
     where s.company_id = c and not s.training and s.status = 'posted' and s.occurred_at >= f and s.occurred_at < t and (b is null or s.branch_id = b)
     group by m.id, m.name, m.code order by sum(sl.quantity * sl.unit_price_minor - sl.discount_minor) desc limit 5) q;

  return jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'branch', b),
    'sales', jsonb_build_object('total_minor', s_total, 'count', s_count, 'avg_ticket_minor', case when s_count > 0 then s_total / s_count else 0 end,
                                'returns_minor', ret_total, 'net_minor', s_total - ret_total),
    'profit', jsonb_build_object('estimated_minor', profit, 'cost_coverage_pct', cov),
    'expenses_minor', exp_total,
    'online', jsonb_build_object('by_status', o_status, 'revenue_minor', o_rev, 'paid_minor', o_paid, 'awaiting_payment', o_unpaid),
    'stock', jsonb_build_object('units', st_units, 'out_of_stock_rows', st_out, 'low_stock_rows', st_low),
    'pending', jsonb_build_object('approvals', pend_appr, 'sync', pend_sync),
    'attendance_today', jsonb_build_object('events', att_events, 'red', att_red),
    'customers_new', customers_new,
    'series', series, 'by_branch', by_branch, 'top_models', top_models);
end $$;

create or replace function public.admin_failed_outbox()
returns table(id uuid, branch_name text, device_id text, event_type text, error text, created_at timestamptz, quarantined_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if public.current_app_role() is null or public.current_app_role()::text not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  return query
  select o.id, b.name, o.device_id, o.event_type, o.error, o.created_at, o.quarantined_at
    from public.outbox o join public.branches b on b.id = o.branch_id
   where o.company_id = public.current_company_id() and o.quarantined_at is not null and o.processed_at is null
   order by o.quarantined_at desc limit 200;
end $$;
revoke all on function public.admin_failed_outbox() from public, anon;
grant execute on function public.admin_failed_outbox() to authenticated;

-- Retry after the cause was fixed (e.g. the cashier profile or location was repaired). Processes the whole device queue again.
create or replace function public.retry_quarantined_outbox(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.outbox%rowtype; res jsonb;
begin
  if public.current_app_role() is null or public.current_app_role()::text not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  select * into o from public.outbox where id = p_id and company_id = public.current_company_id() and quarantined_at is not null and processed_at is null for update;
  if not found then raise exception 'EVENT_NOT_FOUND'; end if;
  -- the whole device queue is released: later events may depend on the failed one and are processed in their original order
  update public.outbox set quarantined_at = null, error = null where branch_id = o.branch_id and device_id = o.device_id and quarantined_at is not null and processed_at is null;
  res := public.process_branch_outbox(o.branch_id, o.device_id);
  perform public.write_audit('outbox.retry', 'outbox', p_id::text, jsonb_build_object('event_type', o.event_type, 'error', o.error), res, o.branch_id);
  return res;
end $$;
revoke all on function public.retry_quarantined_outbox(uuid) from public, anon;
grant execute on function public.retry_quarantined_outbox(uuid) to authenticated;

notify pgrst, 'reload schema';
