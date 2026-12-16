-- 0138: the drawer the till moved is the drawer the office books.
--
-- The till writes a cash.moved event for every payout, drop and top-up. No migration and no cloud function handled it, so
-- the shop refused it and the events sat blocked. The office's drawer was missing every movement the till made while the
-- till's own close included them, so the two disagreed by exactly those amounts: the same silent divergence as the
-- unbooked refund, one level down.
--
-- Two halves, because both were needed:
--   1. process_branch_outbox handles cash.moved, in the 0094 style: drop books as transfer_out, payout as expense,
--      top-up as transfer_in, all against the branch's active cashbox, keyed on the till's own movement id so a retry
--      cannot book it twice, and stamped with the event's own occurredAt so it lands inside the right shift.
--   2. close_cash_shift counted only refund and expense as money out. It now counts every kind that moves cash:
--      refund, expense and transfer_out out; income and transfer_in in. Without this the movements would land and the
--      close would still be wrong by the top-ups.
--
-- Both functions are rebuilt from the definitions live before this file: the dispatcher as 0131 left it (void case,
-- cashbox guard, held-return link and the shift guard all carried through), the close as it stood.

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
  if not found or (sh.cashier_id<>auth.uid() and public.current_app_role() not in ('super_admin','admin','branch_manager')) then raise exception 'FORBIDDEN'; end if;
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

CREATE OR REPLACE FUNCTION public.process_branch_outbox(p_branch uuid, p_device text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  ev record; payload jsonb; line jsonb; payment jsonb; company uuid; branch_location uuid;
  sale_uuid uuid; return_uuid uuid; canonical_customer uuid; quota_row uuid; quota_remaining int;
  sold_qty int; returned_qty int; unit_price bigint; actual_time time; schedule_row record; v_rule_key text; points_value numeric;
  processed_count int:=0; quarantined_count int:=0; skipped_count int:=0; total_payments bigint; line_qty int; v_refund bigint; v_box uuid;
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

        -- A return rung at the branch before this sale reached the cloud is held by its invoice number; now it can point
        -- at the sale it belongs to. (The console's 0121/0122 added this; carried here so applying this file after them
        -- cannot drop it.)
        perform public.link_unmatched_returns(company, p_branch, payload->>'invoiceNo');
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
        -- The money left the drawer at the branch, so the cloud ledger has to show it: a POS refund used to reach the
        -- cloud with a return row and a stock movement but no cashbox movement, so the till read high by the refund.
        -- Keyed on the return itself, so a retry of the same event cannot write a second refund.
        select coalesce(sum(refund_minor),0) into v_refund from public.return_lines where return_id=return_uuid;
        if v_refund > 0 and not exists (select 1 from public.cashbox_movements where reference_type='return' and reference_id=return_uuid) then
          -- A refund is money out of a drawer, and a drawer belongs to a shift. The till refuses a return when no shift
          -- is open (SHIFT_REQUIRED, «افتح وردية قبل تسجيل مرتجع.»); the cloud refused nothing, so a queued return
          -- could still post a refund into a cashbox nobody is accountable for. Same code, same sentence, and the
          -- event stays in the till's queue with the reason instead of half-applying.
          if not exists (select 1 from public.cash_shifts cs where cs.branch_id=p_branch and cs.closed_at is null) then
            raise exception 'SHIFT_REQUIRED';
          end if;
          select cb.id into v_box from public.cashboxes cb where cb.company_id=company and cb.branch_id=p_branch and cb.active order by cb.name limit 1;
          -- A refund with nowhere to land is money leaving the drawer with nothing recording it: the return
          -- would exist, the stock would come back, and the till would read high by the refund for ever. So the
          -- event is refused instead, and the cashier is told which branch is missing its cashbox.
          if v_box is null then raise exception 'CASHBOX_NOT_CONFIGURED'; end if;
          insert into public.cashbox_movements(cashbox_id,kind,amount_minor,reference_type,reference_id,created_by,reason)
          values(v_box,'refund',v_refund,'return',return_uuid,null,'استرداد مرتجع '||coalesce(payload->>'documentNo',''));
        end if;
        insert into public.audit_logs(company_id,branch_id,action,entity,entity_id,after_data)
        values(company,p_branch,'sale.returned','return',return_uuid::text,payload);
      else
        skipped_count:=skipped_count+1;
      end if;

    elsif ev.event_type='cash.moved' then
      -- Every payout, drop and top-up the till made. Nothing handled this event before, so the shop refused it and the
      -- events sat blocked: the office's drawer was missing every movement the till had made, and the two disagreed by
      -- exactly those amounts at the close. Keyed on the till's own movement id, so a retry cannot book it twice.
      if payload ? 'movementId' and not exists (select 1 from public.cashbox_movements where reference_type='cash_movement' and reference_id=(payload->>'movementId')::uuid) then
        select cb.id into v_box from public.cashboxes cb where cb.company_id=company and cb.branch_id=p_branch and cb.active order by cb.name limit 1;
        if v_box is null then raise exception 'CASHBOX_NOT_CONFIGURED'; end if;
        if coalesce(payload->>'kind','') not in ('drop','payout','topup') then raise exception 'INVALID_CASH_MOVEMENT_KIND'; end if;
        insert into public.cashbox_movements(id,cashbox_id,kind,amount_minor,reference_type,reference_id,created_by,reason,created_at)
        values((payload->>'movementId')::uuid, v_box,
               case payload->>'kind' when 'drop' then 'transfer_out' when 'payout' then 'expense' else 'transfer_in' end,
               (payload->>'amountMinor')::bigint, 'cash_movement', (payload->>'movementId')::uuid, null,
               coalesce(payload->>'reason','') || case when payload->>'cashierName' is null then '' else ' — ' || (payload->>'cashierName') end,
               coalesce((payload->>'occurredAt')::timestamptz, now()));
        insert into public.audit_logs(company_id,branch_id,action,entity,entity_id,after_data)
        values(company,p_branch,'cash.moved','cash_movement',payload->>'movementId',payload);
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
      where id=(payload->>'shiftId')::uuid and branch_id=p_branch and closed_at is null;
      if not found and not exists(select 1 from public.cash_shifts where id=(payload->>'shiftId')::uuid and closed_at is not null) then raise exception 'SHIFT_NOT_FOUND'; end if;

    elsif ev.event_type='stock.received' then
      if branch_location is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
      perform public.apply_stock_received(company,p_branch,branch_location,p_device,payload);

    elsif ev.event_type='stock.supplier_returned' then
      if branch_location is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
      perform public.apply_stock_supplier_returned(company,p_branch,branch_location,p_device,payload);

    elsif ev.event_type='sale.voided' then
      -- A void rung at the till used to fall through to UNSUPPORTED_BRANCH_EVENT and be quarantined, so the office kept
      -- counting the invoice as revenue. It now lands as the same state the console writes.
      if branch_location is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
      perform public.apply_sale_voided(company, p_branch, payload);

    elsif ev.event_type='stock.counted' then
      if branch_location is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
      perform public.apply_stock_counted(company,p_branch,branch_location,p_device,payload);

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
end $function$;
