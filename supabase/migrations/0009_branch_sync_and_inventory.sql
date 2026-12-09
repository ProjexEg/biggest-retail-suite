-- Reliable branch bootstrap, catalog replication, and outbound operation coverage.
create index if not exists change_log_company_seq_idx on public.change_log(company_id,seq);
create index if not exists branch_quota_lookup_idx on public.branch_offline_quotas(branch_id,variant_id,valid_until);

create or replace function public.write_change_log()
returns trigger language plpgsql security definer set search_path=public as $$
declare row_data jsonb; company uuid;
begin
  row_data:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  if tg_table_name='models' then company:=(row_data->>'company_id')::uuid;
  elsif tg_table_name='variants' then select company_id into company from public.models where id=(row_data->>'model_id')::uuid;
  elsif tg_table_name='branch_offline_quotas' then select company_id into company from public.branches where id=(row_data->>'branch_id')::uuid;
  elsif tg_table_name='customers' then company:=(row_data->>'company_id')::uuid;
  else if tg_op='DELETE' then return old; else return new; end if; end if;
  if company is not null then
    insert into public.change_log(company_id,entity,entity_id,operation,payload)
    values(company,tg_table_name,(row_data->>'id')::uuid,tg_op,row_data);
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;

drop trigger if exists models_change_log on public.models;
create trigger models_change_log after insert or update or delete on public.models for each row execute function public.write_change_log();
drop trigger if exists variants_change_log on public.variants;
create trigger variants_change_log after insert or update or delete on public.variants for each row execute function public.write_change_log();
drop trigger if exists branch_quotas_change_log on public.branch_offline_quotas;
create trigger branch_quotas_change_log after insert or update or delete on public.branch_offline_quotas for each row execute function public.write_change_log();
drop trigger if exists customers_change_log on public.customers;
create trigger customers_change_log after insert or update or delete on public.customers for each row execute function public.write_change_log();

create or replace function public.process_branch_outbox(p_branch uuid,p_device text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  ev record; payload jsonb; line jsonb; payment jsonb; company uuid; branch_location uuid;
  sale_uuid uuid; return_uuid uuid; canonical_customer uuid; quota_row uuid;
  sold_qty int; returned_qty int; unit_price bigint; actual_time time; schedule_row record; v_rule_key text; points_value numeric;
  processed_count int:=0; skipped_count int:=0; total_payments bigint; line_qty int;
begin
  select company_id into company from public.branches where id=p_branch and active=true;
  if company is null then raise exception 'UNKNOWN_BRANCH'; end if;
  select id into branch_location from public.locations where branch_id=p_branch and kind='branch' and active=true limit 1;
  for ev in select * from public.outbox where branch_id=p_branch and device_id=p_device and processed_at is null order by created_at,id for update loop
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
  end loop;
  update public.sync_devices set last_seen_at=now() where id=p_device and branch_id=p_branch;
  return jsonb_build_object('processed',processed_count,'alreadyApplied',skipped_count);
end $$;


create or replace view public.inventory_balances with (security_invoker=true) as
select sm.company_id,sm.location_id,sm.variant_id,
       coalesce(sum(sm.quantity_delta),0)::bigint as on_hand,
       coalesce((select sum(sr.quantity) from public.stock_reservations sr where sr.company_id=sm.company_id and sr.location_id=sm.location_id and sr.variant_id=sm.variant_id and sr.status='active' and sr.expires_at>now()),0)::bigint as reserved,
       greatest(0,coalesce(sum(sm.quantity_delta),0)-coalesce((select sum(sr.quantity) from public.stock_reservations sr where sr.company_id=sm.company_id and sr.location_id=sm.location_id and sr.variant_id=sm.variant_id and sr.status='active' and sr.expires_at>now()),0))::bigint as available_quantity
from public.stock_movements sm
group by sm.company_id,sm.location_id,sm.variant_id;

grant select on public.inventory_balances to authenticated,service_role;

create or replace function public.provision_branch_offline_quota(p_branch uuid,p_lines jsonb,p_valid_until timestamptz)
returns int language plpgsql security definer set search_path=public as $$
declare c uuid:=public.current_company_id(); ln record; branch_location uuid; stock_qty bigint; reserved_qty bigint; existing_consumed int; affected int:=0;
begin
  if c is null or public.current_app_role() not in ('super_admin','admin','stock_keeper') then raise exception 'FORBIDDEN'; end if;
  if not exists(select 1 from public.branches where id=p_branch and company_id=c and active) then raise exception 'INVALID_BRANCH'; end if;
  if p_valid_until<=now() or p_valid_until>now()+interval '30 days' then raise exception 'INVALID_QUOTA_EXPIRY'; end if;
  select id into branch_location from public.locations where branch_id=p_branch and company_id=c and kind='branch' and active limit 1;
  if branch_location is null then raise exception 'BRANCH_LOCATION_MISSING'; end if;
  if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>500 then raise exception 'INVALID_LINES'; end if;
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    if ln.quantity<1 or ln.quantity>100000 or not exists(select 1 from public.variants v join public.models m on m.id=v.model_id where v.id=ln.variant_id and m.company_id=c and v.active and m.active) then raise exception 'INVALID_QUOTA_LINE'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_branch::text||ln.variant_id::text,41));
    select coalesce(sum(quantity_delta),0) into stock_qty from public.stock_movements where company_id=c and location_id=branch_location and variant_id=ln.variant_id;
    select coalesce(sum(quantity),0) into reserved_qty from public.stock_reservations where company_id=c and location_id=branch_location and variant_id=ln.variant_id and status='active' and expires_at>now();
    if ln.quantity>greatest(0,stock_qty-reserved_qty) then raise exception 'QUOTA_EXCEEDS_AVAILABLE_STOCK'; end if;
    select consumed into existing_consumed from public.branch_offline_quotas where branch_id=p_branch and variant_id=ln.variant_id for update;
    insert into public.branch_offline_quotas(branch_id,variant_id,allocated,consumed,valid_until,version)
    values(p_branch,ln.variant_id,coalesce(existing_consumed,0)+ln.quantity,coalesce(existing_consumed,0),p_valid_until,1)
    on conflict(branch_id,variant_id) do update set allocated=public.branch_offline_quotas.consumed+excluded.allocated-excluded.consumed,
      valid_until=excluded.valid_until,version=public.branch_offline_quotas.version+1;
    affected:=affected+1;
  end loop;
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
  values(c,auth.uid(),p_branch,'branch.offline_quota.provisioned','branch_offline_quota',p_branch::text,jsonb_build_object('lines',p_lines,'validUntil',p_valid_until));
  return affected;
end $$;

create or replace function public.create_expense(p_branch uuid,p_cashbox uuid,p_category text,p_amount_minor bigint,p_description text)
returns uuid language plpgsql security definer set search_path=public as $$
declare c uuid:=public.current_company_id(); eid uuid; uid uuid:=auth.uid();
begin
  if c is null or public.current_app_role() not in ('super_admin','admin','accountant','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if p_amount_minor<=0 or p_amount_minor>100000000000 or length(trim(p_category))<2 or length(trim(coalesce(p_description,'')))<3 then raise exception 'INVALID_EXPENSE'; end if;
  if p_branch is not null and not exists(select 1 from public.branches where id=p_branch and company_id=c and active) then raise exception 'INVALID_BRANCH'; end if;
  if public.current_app_role()='branch_manager' and p_branch is distinct from (select branch_id from public.profiles where id=uid) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if p_cashbox is not null and not exists(select 1 from public.cashboxes where id=p_cashbox and company_id=c and active and (p_branch is null or branch_id=p_branch)) then raise exception 'INVALID_CASHBOX'; end if;
  insert into public.expenses(company_id,branch_id,cashbox_id,category,amount_minor,description,created_by)
  values(c,p_branch,p_cashbox,trim(p_category),p_amount_minor,trim(p_description),uid) returning id into eid;
  if p_cashbox is not null then
    insert into public.cashbox_movements(cashbox_id,kind,amount_minor,reference_type,reference_id,created_by,reason)
    values(p_cashbox,'expense',p_amount_minor,'expense',eid,uid,trim(p_description));
  end if;
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
  values(c,uid,p_branch,'expense.created','expense',eid::text,jsonb_build_object('category',p_category,'amountMinor',p_amount_minor));
  return eid;
end $$;

revoke all on function public.provision_branch_offline_quota(uuid,jsonb,timestamptz) from public,anon;
revoke all on function public.create_expense(uuid,uuid,text,bigint,text) from public,anon;
grant execute on function public.provision_branch_offline_quota(uuid,jsonb,timestamptz) to authenticated;
grant execute on function public.provision_branch_offline_quota(uuid,jsonb,timestamptz) to service_role;
grant execute on function public.create_expense(uuid,uuid,text,bigint,text) to authenticated;

revoke all on function public.write_change_log() from public,anon,authenticated;
revoke all on function public.process_branch_outbox(uuid,text) from public,anon,authenticated;
grant execute on function public.process_branch_outbox(uuid,text) to service_role;

create or replace function public.transition_online_order(p_order uuid,p_status text)
returns void language plpgsql security definer set search_path=public as $$
declare ord public.online_orders%rowtype; res record; branch_location uuid;
begin
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  select * into ord from public.online_orders where id=p_order and company_id=public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if not ((ord.status='pending' and p_status in ('confirmed','cancelled')) or
          (ord.status='confirmed' and p_status in ('preparing','cancelled')) or
          (ord.status='preparing' and p_status in ('shipped','cancelled')) or
          (ord.status='shipped' and p_status='fulfilled')) then raise exception 'INVALID_ORDER_TRANSITION'; end if;
  if p_status='cancelled' then
    update public.stock_reservations set status='cancelled' where order_id=p_order and status='active';
  elsif p_status='confirmed' then
    if not exists(select 1 from public.stock_reservations where order_id=p_order and status='active' and expires_at>now()) then raise exception 'ORDER_RESERVATION_EXPIRED'; end if;
    update public.stock_reservations set expires_at=now()+interval '48 hours' where order_id=p_order and status='active';
    update public.online_orders set reserved_until=now()+interval '48 hours' where id=p_order;
  elsif p_status='fulfilled' then
    if exists(select 1 from public.online_order_lines ol left join public.stock_reservations sr on sr.order_id=ol.order_id and sr.variant_id=ol.variant_id and sr.status='active' and sr.expires_at>now() where ol.order_id=p_order and sr.id is null) then raise exception 'ORDER_RESERVATION_EXPIRED'; end if;
    for res in select * from public.stock_reservations where order_id=p_order and status='active' for update loop
      insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
      values(ord.company_id,res.location_id,res.variant_id,'online_sale',-res.quantity,'online_order',p_order,'Fulfilled online order');
      update public.stock_reservations set status='consumed' where id=res.id;
    end loop;
  end if;
  update public.online_orders set status=p_status where id=p_order;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(ord.company_id,auth.uid(),'online_order.status_changed','online_order',p_order::text,jsonb_build_object('status',ord.status),jsonb_build_object('status',p_status));
end $$;
revoke all on function public.transition_online_order(uuid,text) from public,anon;
grant execute on function public.transition_online_order(uuid,text) to authenticated;
