-- 0150: the functions that still read the dropped training column.
--
-- 0149 dropped sales.training. Six functions still named it, and one of them is a trigger on sales insert, so a sale
-- could no longer be written at all. Each is rebuilt from its live definition with only the training test removed:
-- there is no training data left to exclude, so every one of those conditions is now always true.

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
        insert into public.sales(id,company_id,branch_id,device_id,invoice_no,customer_id,subtotal_minor,discount_minor,tax_minor,total_minor,paid_minor,status,occurred_at)
        values(sale_uuid,company,p_branch,p_device,payload->>'invoiceNo',canonical_customer,(payload->>'totalMinor')::bigint,0,0,(payload->>'totalMinor')::bigint,coalesce((payload->>'paidMinor')::bigint,(payload->>'totalMinor')::bigint),'posted',(payload->>'occurredAt')::timestamptz);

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
        if not exists(select 1 from public.sales where id=(payload->>'saleId')::uuid and branch_id=p_branch) then raise exception 'RETURN_SALE_NOT_FOUND'; end if;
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

CREATE OR REPLACE FUNCTION public.audit_sale_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, after_data)
  values (new.company_id, auth.uid(), new.branch_id, 'sale.posted', 'sale', new.id::text,
          jsonb_build_object('invoiceNo', new.invoice_no, 'totalMinor', new.total_minor, 'paidMinor', new.paid_minor,
                             'deviceId', new.device_id, 'occurredAt', new.occurred_at));
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.post_sale_return(p_sale uuid, p_document_no text DEFAULT NULL::text, p_reason text DEFAULT NULL::text, p_lines jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.sales%rowtype; c uuid:=public.current_company_id(); rid uuid; ln record; ln_sale record; sold int; returned int; refund bigint:=0; location_id uuid; v_doc text; v_box uuid; v_gross bigint; v_ratio numeric; v_taken int; v_avail int; v_use int; v_skip int; v_line_refund numeric; v_refund_line bigint; v_existing uuid; v_refunded bigint; v_paid_left bigint;
begin
  -- The role gate comes before the sale is read: otherwise a caller with no right to return anything could tell a
  -- real sale id from a fake one by the error he gets, and would lock a row he cannot touch.
  -- Who may take a return is the office's own permission matrix, not a list of role names: the branch signs in with
  -- one account, and a role the company never invented must not be what decides whether a refund can be given.
  if not public.has_permission('sales.return') then raise exception 'FORBIDDEN'; end if;
  select * into s from public.sales where id=p_sale and company_id=c for update;
  if not found then raise exception 'SALE_NOT_RETURNABLE'; end if;
  -- A voided invoice is not revenue and its goods are already back on the shelf; a return against it would refund money
  -- a second time and take the stock out again.
  if s.status = 'void' then raise exception 'SALE_VOIDED'; end if;
  -- The company's return window, which sat on the settings screen and was read by nothing.
  if s.occurred_at < now() - make_interval(days => greatest(0, public.setting_number('returns.window_days', 14)::int)) then
    raise exception 'RETURN_WINDOW_EXPIRED';
  end if;
  if s.branch_id is distinct from (select branch_id from public.profiles where id=auth.uid()) and public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN_BRANCH'; end if;
  -- A refund takes money out of a drawer, and a drawer belongs to a shift. The till refuses a return with no open shift
  -- and says «افتح وردية قبل تسجيل مرتجع.»; this path wrote the refund regardless. The check sits before the first
  -- write, so a refusal leaves no return, no stock movement and no cashbox row behind.
  if s.paid_minor > 0 and not exists (select 1 from public.cash_shifts cs where cs.branch_id=s.branch_id and cs.closed_at is null) then
    raise exception 'SHIFT_REQUIRED';
  end if;
  -- The same request sent twice (a retry, a reload mid-save, a double click) must not post a second return: the number
  -- the caller minted identifies the request, so a repeat hands back the return that already exists.
  if nullif(trim(coalesce(p_document_no,'')),'') is not null then
    select r.id into v_existing from public.returns r where r.branch_id=s.branch_id and r.document_no=upper(trim(p_document_no));
    if v_existing is not null then
      if exists(select 1 from public.returns r where r.id=v_existing and r.original_sale_id=p_sale) then return v_existing; end if;
      raise exception 'RETURN_DOCUMENT_NO_EXISTS';
    end if;
  end if;
  v_doc := coalesce(nullif(upper(trim(coalesce(p_document_no,''))),''), public.next_document_no('RETURN'));
  select id into location_id from public.locations where branch_id=s.branch_id and kind='branch' and active limit 1;
  if location_id is null then raise exception 'BRANCH_LOCATION_MISSING'; end if;
  insert into public.returns(original_sale_id,branch_id,document_no,reason) values(p_sale,s.branch_id,v_doc,p_reason) returning id into rid;
  -- Money already paid back on this sale, and what is left of the money the customer actually handed over.
  select coalesce(sum(rl.refund_minor),0) into v_refunded from public.return_lines rl join public.returns r on r.id=rl.return_id where r.original_sale_id=p_sale;
  v_paid_left := greatest(s.paid_minor - v_refunded, 0);
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    select coalesce(sum(quantity),0) into sold from public.sale_lines where sale_id=p_sale and variant_id=ln.variant_id;
    select coalesce(sum(rl.quantity),0) into returned from public.return_lines rl join public.returns r on r.id=rl.return_id where r.original_sale_id=p_sale and rl.variant_id=ln.variant_id;
    -- The refund is the share the customer actually paid for these units: the invoice's own discount and VAT are
    -- applied the same way the invoice applied them, and the ratio is what was collected over what was invoiced.
    select coalesce(sum(l.quantity*l.unit_price_minor),0) into v_gross from public.sale_lines l where l.sale_id=p_sale;
    v_ratio := case when v_gross>0 then s.paid_minor::numeric/v_gross else 1 end;
    -- Units are taken from the sale's own lines in order, so a variant sold twice on one invoice at two prices refunds
    -- each unit at the price of the line it came from. `returned` units are already consumed from the front.
    v_taken := 0; v_line_refund := 0::numeric; v_skip := returned;
    for ln_sale in select l.id, l.quantity, l.unit_price_minor from public.sale_lines l
                   where l.sale_id=p_sale and l.variant_id=ln.variant_id order by l.id loop
      exit when v_taken >= ln.quantity;
      v_avail := greatest(ln_sale.quantity - least(v_skip, ln_sale.quantity), 0);
      v_skip := greatest(v_skip - ln_sale.quantity, 0);
      v_use := least(v_avail, ln.quantity - v_taken);
      if v_use > 0 then
        v_line_refund := v_line_refund + (v_use::numeric * ln_sale.unit_price_minor);
        v_taken := v_taken + v_use;
      end if;
    end loop;
    if v_taken < ln.quantity then raise exception 'RETURN_QUANTITY_EXCEEDED'; end if;
    -- Never more than what is left of the collected money on this sale.
    v_refund_line := least(round(v_line_refund * v_ratio)::bigint, v_paid_left);
    v_paid_left := v_paid_left - v_refund_line;
    refund:=refund+v_refund_line;
    insert into public.return_lines(return_id,variant_id,quantity,refund_minor) values(rid,ln.variant_id,ln.quantity,v_refund_line);
    if ln.quantity<1 or returned+ln.quantity>sold then raise exception 'RETURN_QUANTITY_EXCEEDED'; end if;

    insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
      values(c,location_id,ln.variant_id,'return_in',ln.quantity,'return',rid,p_reason);
  end loop;
  -- The money left the till with the customer, so the cashbox has to show it.
  select cb.id into v_box from public.cashboxes cb
   where cb.company_id = c and cb.branch_id = s.branch_id and cb.active
   order by cb.name limit 1;
  if v_box is not null and refund > 0 then
    insert into public.cashbox_movements(cashbox_id,kind,amount_minor,reference_type,reference_id,created_by,reason)
    values(v_box,'refund',refund,'return',rid,auth.uid(),'استرداد مرتجع '||v_doc);
  end if;
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
    values(c,auth.uid(),s.branch_id,'sale.returned','return',rid::text,jsonb_build_object('saleId',p_sale,'refundMinor',refund,'reason',p_reason));
  return rid;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_overview_stats(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid := p_branch;
  f timestamptz; t timestamptz; is_admin boolean;
  s_total bigint; s_count integer; ret_total bigint; profit bigint; cov numeric; exp_total bigint;
  o_status jsonb := '{}'::jsonb; o_rev bigint := 0; o_placed bigint := 0; o_paid bigint := 0; o_unpaid integer := 0;
  st_units bigint; st_out integer; st_low integer; pend_appr integer := 0; pend_sync integer;
  att_red integer; att_events integer; series jsonb; by_branch jsonb; top_models jsonb; customers_new integer;
  held_open integer := 0; held_expired integer := 0;
begin
  if c is null or r is null then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 400 then raise exception 'RANGE_TOO_LARGE'; end if;
  is_admin := r in ('super_admin','admin','accountant');
  if not is_admin then b := (select pr.branch_id from public.profiles pr where pr.id = auth.uid()); end if;
  if b is not null and not exists (select 1 from public.branches where id = b and company_id = c) then raise exception 'INVALID_BRANCH'; end if;
  f := p_from::timestamp at time zone 'Africa/Cairo';
  t := (p_to + 1)::timestamp at time zone 'Africa/Cairo';

  select count(*), coalesce(sum(total_minor), 0) into s_count, s_total from public.sales_unified
   where company_id = c and status = 'posted' and occurred_at >= f and occurred_at < t and (b is null or branch_id = b);

  select coalesce(sum(rl.refund_minor), 0) into ret_total
    from public.returns rt join public.return_lines rl on rl.return_id = rt.id join public.sales s on s.id = rt.original_sale_id
   where s.company_id = c and rt.created_at >= f and rt.created_at < t and (b is null or rt.branch_id = b);

  -- Estimated gross profit = line revenue - line discount - quantity * model cost; coverage tells how many lines had a cost.
  select coalesce(sum(sl.quantity * sl.unit_price_minor - sl.discount_minor - sl.quantity * coalesce(m.cost_minor, 0)), 0),
         coalesce(round(100.0 * count(m.cost_minor) / nullif(count(*), 0), 1), 0)
    into profit, cov
    from public.sales_unified s join public.sales_unified_lines sl on sl.sale_id = s.id and sl.source = s.source join public.variants v on v.id = sl.variant_id join public.models m on m.id = v.model_id
   where s.company_id = c and s.status = 'posted' and s.occurred_at >= f and s.occurred_at < t and (b is null or s.branch_id = b);

  select coalesce(sum(amount_minor), 0) into exp_total from public.expenses
   where company_id = c and created_at >= f and created_at < t and (b is null or branch_id = b);

  if b is null then
    select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb) into o_status
      from (select status, count(*) as n from public.online_orders where company_id = c and created_at >= f and created_at < t group by status) x;
    -- Online revenue now also sits inside the sales totals below, so this reads the same view to keep the two numbers
  -- from disagreeing on one screen: o_rev is the part already counted as a sale, o_placed is the wider pipeline.
  select coalesce(sum(total_minor), 0) into o_rev from public.sales_unified where company_id = c and source = 'online' and occurred_at >= f and occurred_at < t;
  select coalesce(sum(total_minor), 0) into o_placed from public.online_orders where company_id = c and created_at >= f and created_at < t and status <> 'cancelled';
    select coalesce(sum(total_minor), 0) into o_paid from public.online_orders where company_id = c and created_at >= f and created_at < t and payment_status = 'paid';
    select count(*) into o_unpaid from public.online_orders where company_id = c and status not in ('cancelled') and payment_status in ('unpaid','awaiting_verification') and created_at >= f and created_at < t;
  end if;

  select coalesce(sum(ib.on_hand), 0), count(*) filter (where ib.on_hand <= 0), count(*) filter (where ib.on_hand between 1 and greatest(1, public.setting_number('stock.low_threshold', 3) - 1))
    into st_units, st_out, st_low
    from public.inventory_balances ib join public.locations l on l.id = ib.location_id
   where ib.company_id = c and l.active and (b is null or l.branch_id = b);

  if r in ('super_admin','admin') then
    select count(*) into pend_appr from public.permission_grants where company_id = c and status = 'pending';
  end if;
  select count(*) into pend_sync from public.outbox where company_id = c and processed_at is null and (b is null or branch_id = b);

  -- A return held for an invoice that has not arrived is invisible unless it is counted: it is stock that came back and
  -- money nobody has matched to a sale. Open means still waiting; expired means the wait is over and somebody has to
  -- chase the paper. Neither number moves stock or cash; they only stop the rows from going quiet.
  select count(*) filter (where r.held_expired_at is null), count(*) filter (where r.held_expired_at is not null)
    into held_open, held_expired
    from public.returns r join public.branches br on br.id = r.branch_id
   where br.company_id = c and r.original_sale_id is null and (b is null or r.branch_id = b);

  select count(*) filter (where color = 'red'), count(*) into att_red, att_events from public.attendance_events
   where company_id = c and event_type in ('clock_in','clock_out')
     and occurred_at >= date_trunc('day', now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo' and (b is null or branch_id = b);

  select count(*) into customers_new from public.customers where company_id = c and created_at >= f and created_at < t;

  select coalesce(jsonb_agg(jsonb_build_object('date', g.d::date, 'total', coalesce(x.total, 0), 'count', coalesce(x.cnt, 0)) order by g.d), '[]'::jsonb) into series
    from generate_series(p_from, p_to, interval '1 day') g(d)
    left join (select (occurred_at at time zone 'Africa/Cairo')::date as d, sum(total_minor) as total, count(*) as cnt from public.sales_unified
                where company_id = c and status = 'posted' and occurred_at >= f and occurred_at < t and (b is null or branch_id = b) group by 1) x on x.d = g.d::date;

  select coalesce(jsonb_agg(jsonb_build_object('branch_id', br.id, 'name', br.name, 'total', coalesce(x.total, 0), 'count', coalesce(x.cnt, 0)) order by coalesce(x.total, 0) desc), '[]'::jsonb) into by_branch
    from public.branches br
    left join (select branch_id, sum(total_minor) as total, count(*) as cnt from public.sales_unified
                where company_id = c and status = 'posted' and occurred_at >= f and occurred_at < t group by branch_id) x on x.branch_id = br.id
   where br.company_id = c and br.active and (b is null or br.id = b);

  select coalesce(jsonb_agg(z order by (z->>'revenue')::bigint desc), '[]'::jsonb) into top_models from (
    select jsonb_build_object('model', m.name, 'code', m.code, 'qty', sum(sl.quantity), 'revenue', sum(sl.quantity * sl.unit_price_minor - sl.discount_minor)) as z
      from public.sales_unified s join public.sales_unified_lines sl on sl.sale_id = s.id and sl.source = s.source join public.variants v on v.id = sl.variant_id join public.models m on m.id = v.model_id
     where s.company_id = c and s.status = 'posted' and s.occurred_at >= f and s.occurred_at < t and (b is null or s.branch_id = b)
     group by m.id, m.name, m.code order by sum(sl.quantity * sl.unit_price_minor - sl.discount_minor) desc limit 5) q;

  return jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'branch', b),
    'sales', jsonb_build_object('total_minor', s_total, 'count', s_count, 'avg_ticket_minor', case when s_count > 0 then s_total / s_count else 0 end,
                                'returns_minor', ret_total, 'net_minor', s_total - ret_total),
    'profit', jsonb_build_object('estimated_minor', profit, 'cost_coverage_pct', cov),
    'expenses_minor', exp_total,
    'online', jsonb_build_object('by_status', o_status, 'revenue_minor', o_rev, 'revenue_included_in_sales_minor', o_rev, 'orders_value_minor', o_placed, 'paid_minor', o_paid, 'awaiting_payment', o_unpaid),
    'stock', jsonb_build_object('units', st_units, 'out_of_stock_rows', st_out, 'low_stock_rows', st_low),
    'pending', jsonb_build_object('approvals', pend_appr, 'sync', pend_sync, 'held_returns', held_open, 'held_returns_expired', held_expired),
    'attendance_today', jsonb_build_object('events', att_events, 'red', att_red),
    'customers_new', customers_new,
    'series', series, 'by_branch', by_branch, 'top_models', top_models);
end $function$;

CREATE OR REPLACE FUNCTION public.force_close_cash_shift(p_shift uuid, p_actual_cash_minor bigint, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.cash_shifts%rowtype; cash_in bigint; refunds bigint; expected bigint; variance bigint;
begin
  if public.current_app_role() is null or not public.has_permission('shifts.force_close') then raise exception 'FORBIDDEN'; end if;
  if p_actual_cash_minor is null or p_actual_cash_minor < 0 then raise exception 'INVALID_AMOUNT'; end if;
  if coalesce(length(trim(p_reason)), 0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  select cs.* into s from public.cash_shifts cs join public.branches b on b.id = cs.branch_id where cs.id = p_shift and b.company_id = public.current_company_id() for update of cs;
  if not found then raise exception 'SHIFT_NOT_FOUND'; end if;
  if s.closed_at is not null then raise exception 'SHIFT_ALREADY_CLOSED'; end if;
  select coalesce(sum(sp.amount_minor), 0) into cash_in from public.sale_payments sp join public.sales sa on sa.id = sp.sale_id
   where sa.branch_id = s.branch_id and sa.device_id = s.device_id and sa.occurred_at >= s.opened_at and sp.method = 'cash';
  select coalesce(sum(rl.refund_minor), 0) into refunds from public.returns rt join public.return_lines rl on rl.return_id = rt.id
   where rt.branch_id = s.branch_id and rt.created_at >= s.opened_at;
  expected := s.opening_cash_minor + cash_in - refunds;
  variance := p_actual_cash_minor - expected;
  update public.cash_shifts set closed_at = now(), expected_cash_minor = expected, actual_cash_minor = p_actual_cash_minor, variance_minor = variance, force_closed = true, force_closed_by = auth.uid() where id = p_shift;
  perform public.write_audit('cash_shift.force_closed', 'cash_shift', p_shift::text, jsonb_build_object('closed_at', null), jsonb_build_object('expected_cash_minor', expected, 'actual_cash_minor', p_actual_cash_minor, 'variance_minor', variance, 'reason', trim(p_reason)), s.branch_id);
  perform public.emit_notification(public.current_company_id(), 'shift.force_closed', case when variance <> 0 then 'warning' else 'info' end, 'إغلاق إداري لوردية', 'فرق الخزينة: ' || (variance / 100.0)::numeric(12,2) || ' ج.م — ' || left(trim(p_reason), 100),
    array['admin','accountant'], s.branch_id, null, 'cash_shift', p_shift::text, 'shifts', 'shift-force:' || p_shift::text);
  return jsonb_build_object('expected_cash_minor', expected, 'actual_cash_minor', p_actual_cash_minor, 'variance_minor', variance);
end $function$;
