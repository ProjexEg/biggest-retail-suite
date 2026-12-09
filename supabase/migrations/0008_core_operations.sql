-- Transactional business operations used by the admin and branch modules.
create or replace function public.current_app_role()
returns public.app_role language sql stable security definer set search_path=public as $$
  select role from public.profiles where id=auth.uid() and active=true limit 1
$$;

create or replace function public.can_access_branch(p_branch uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.profiles p where p.id=auth.uid() and p.active=true and p.company_id=(select company_id from public.branches where id=p_branch)
    and (p.role in ('super_admin','admin') or p.branch_id=p_branch))
$$;

-- Intake: goods are registered as a stock document, not as purchases or suppliers.
create or replace function public.post_stock_intake(p_location uuid,p_document_no text,p_lines jsonb,p_reason text default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare c uuid:=public.current_company_id(); uid uuid:=auth.uid(); intake_id uuid; ln record; v_branch uuid;
begin
  if c is null or public.current_app_role() not in ('super_admin','admin','stock_keeper') then raise exception 'FORBIDDEN'; end if;
  if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>500 then raise exception 'INVALID_LINES'; end if;
  if not exists(select 1 from public.locations where id=p_location and company_id=c and active=true) then raise exception 'INVALID_LOCATION'; end if;
  select branch_id into v_branch from public.locations where id=p_location;
  insert into public.stock_intakes(company_id,document_no,location_id,status,created_by) values(c,p_document_no,p_location,'posted',uid) returning id into intake_id;
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    if ln.quantity<1 or ln.quantity>100000 then raise exception 'INVALID_QUANTITY'; end if;
    if not exists(select 1 from public.variants v join public.models m on m.id=v.model_id where v.id=ln.variant_id and m.company_id=c and v.active and m.active) then raise exception 'INVALID_VARIANT'; end if;
    insert into public.stock_intake_lines(intake_id,variant_id,quantity) values(intake_id,ln.variant_id,ln.quantity);
    insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
      values(c,p_location,ln.variant_id,'intake',ln.quantity,'stock_intake',intake_id,p_reason);
  end loop;
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
    values(c,uid,v_branch,'stock.intake.posted','stock_intake',intake_id::text,jsonb_build_object('documentNo',p_document_no,'lines',p_lines));
  return intake_id;
end $$;

create or replace function public.create_stock_transfer(p_from uuid,p_to uuid,p_document_no text,p_lines jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
declare c uuid:=public.current_company_id(); uid uuid:=auth.uid(); transfer_id uuid; ln record;
begin
  if c is null or public.current_app_role() not in ('super_admin','admin','stock_keeper') then raise exception 'FORBIDDEN'; end if;
  if p_from=p_to or not exists(select 1 from public.locations where id=p_from and company_id=c and active) or not exists(select 1 from public.locations where id=p_to and company_id=c and active) then raise exception 'INVALID_LOCATIONS'; end if;
  if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<1 then raise exception 'INVALID_LINES'; end if;
  insert into public.transfers(company_id,document_no,from_location,to_location,status,created_by) values(c,p_document_no,p_from,p_to,'draft',uid) returning id into transfer_id;
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    if ln.quantity<1 or not exists(select 1 from public.variants v join public.models m on m.id=v.model_id where v.id=ln.variant_id and m.company_id=c and v.active and m.active) then raise exception 'INVALID_TRANSFER_LINE'; end if;
    insert into public.transfer_lines(transfer_id,variant_id,quantity_sent) values(transfer_id,ln.variant_id,ln.quantity);
  end loop;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,after_data) values(c,uid,'transfer.created','transfer',transfer_id::text,jsonb_build_object('from',p_from,'to',p_to,'lines',p_lines));
  return transfer_id;
end $$;

create or replace function public.dispatch_stock_transfer(p_transfer uuid)
returns void language plpgsql security definer set search_path=public as $$
declare t public.transfers%rowtype; ln record; c uuid:=public.current_company_id(); available bigint;
begin
  select * into t from public.transfers where id=p_transfer and company_id=c for update;
  if not found or public.current_app_role() not in ('super_admin','admin','stock_keeper') then raise exception 'FORBIDDEN'; end if;
  if t.status not in ('draft','approved','preparing') then raise exception 'INVALID_TRANSFER_STATE'; end if;
  for ln in select variant_id,quantity_sent from public.transfer_lines where transfer_id=p_transfer loop
    perform pg_advisory_xact_lock(hashtextextended(t.from_location::text||ln.variant_id::text, 29));
    select coalesce(sum(quantity_delta),0) into available from public.stock_movements where company_id=c and location_id=t.from_location and variant_id=ln.variant_id;
    select available-coalesce(sum(quantity),0) into available from public.stock_reservations where location_id=t.from_location and variant_id=ln.variant_id and status='active' and expires_at>now();
    if available<ln.quantity_sent then raise exception 'INSUFFICIENT_STOCK'; end if;
    insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
      values(c,t.from_location,ln.variant_id,'transfer_out',-ln.quantity_sent,'transfer',p_transfer,'إرسال تحويل');
  end loop;
  update public.transfers set status='in_transit' where id=p_transfer;
end $$;

create or replace function public.receive_stock_transfer(p_transfer uuid,p_lines jsonb)
returns text language plpgsql security definer set search_path=public as $$
declare t public.transfers%rowtype; ln record; sent int; received int; all_done boolean;
begin
  select * into t from public.transfers where id=p_transfer and company_id=public.current_company_id() for update;
  if not found or public.current_app_role() not in ('super_admin','admin','stock_keeper','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role()='branch_manager' and not exists(select 1 from public.locations where id=t.to_location and branch_id=(select branch_id from public.profiles where id=auth.uid())) then raise exception 'FORBIDDEN_DESTINATION'; end if;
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
  return case when all_done then 'completed' else 'partially_received' end;
end $$;

create or replace function public.post_sale_return(p_sale uuid,p_document_no text,p_reason text,p_lines jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
declare s public.sales%rowtype; c uuid:=public.current_company_id(); rid uuid; ln record; sold int; returned int; unit_price bigint; refund bigint:=0; location_id uuid;
begin
  select * into s from public.sales where id=p_sale and company_id=c for update;
  if not found or s.training then raise exception 'SALE_NOT_RETURNABLE'; end if;
  if public.current_app_role() not in ('super_admin','admin','branch_manager','cashier') then raise exception 'FORBIDDEN'; end if;
  if s.branch_id is distinct from (select branch_id from public.profiles where id=auth.uid()) and public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN_BRANCH'; end if;
  select id into location_id from public.locations where branch_id=s.branch_id and kind='branch' and active limit 1;
  if location_id is null then raise exception 'BRANCH_LOCATION_MISSING'; end if;
  insert into public.returns(original_sale_id,branch_id,document_no,reason) values(p_sale,s.branch_id,p_document_no,p_reason) returning id into rid;
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    select coalesce(sum(quantity),0) into sold from public.sale_lines where sale_id=p_sale and variant_id=ln.variant_id;
    select coalesce(sum(rl.quantity),0) into returned from public.return_lines rl join public.returns r on r.id=rl.return_id where r.original_sale_id=p_sale and rl.variant_id=ln.variant_id;
    select unit_price_minor into unit_price from public.sale_lines where sale_id=p_sale and variant_id=ln.variant_id order by id limit 1;
    if ln.quantity<1 or returned+ln.quantity>sold then raise exception 'RETURN_QUANTITY_EXCEEDED'; end if;
    refund:=refund+(unit_price*ln.quantity);
    insert into public.return_lines(return_id,variant_id,quantity,refund_minor) values(rid,ln.variant_id,ln.quantity,unit_price*ln.quantity);
    insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
      values(c,location_id,ln.variant_id,'return_in',ln.quantity,'return',rid,p_reason);
  end loop;
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
    values(c,auth.uid(),s.branch_id,'sale.returned','return',rid::text,jsonb_build_object('saleId',p_sale,'refundMinor',refund,'reason',p_reason));
  return rid;
end $$;

create or replace function public.record_attendance(p_employee uuid,p_event_type text,p_occurred_at timestamptz,p_clock_source text,p_reason text default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare c uuid:=public.current_company_id(); br uuid; uid uuid:=auth.uid(); last_type text; sched record; target_time time; actual_time time; v_rule_key text; score numeric:=0; event_id uuid;
begin
  select company_id,branch_id into c,br from public.profiles where id=p_employee and active=true;
  if c is null or c<>public.current_company_id() then raise exception 'INVALID_EMPLOYEE'; end if;
  if public.current_app_role() not in ('super_admin','admin','branch_manager','cashier') then raise exception 'FORBIDDEN'; end if;
  if p_event_type not in ('clock_in','clock_out','correction') then raise exception 'INVALID_EVENT'; end if;
  if p_employee<>uid and public.current_app_role() not in ('super_admin','admin','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role()='branch_manager' and br<>(select branch_id from public.profiles where id=uid) then raise exception 'FORBIDDEN_BRANCH'; end if;
  select event_type into last_type from public.attendance_events where employee_id=p_employee order by occurred_at desc limit 1;
  if p_event_type='clock_in' and last_type='clock_in' then raise exception 'ALREADY_CLOCKED_IN'; end if;
  if p_event_type='clock_out' and (last_type is null or last_type='clock_out') then raise exception 'NOT_CLOCKED_IN'; end if;
  actual_time:=(p_occurred_at at time zone 'Africa/Cairo')::time;
  select s.start_time,s.end_time,s.grace_minutes,s.early_leave_grace_minutes into sched
    from public.employee_weekly_schedule e join public.attendance_schedules s on s.id=e.schedule_id
    where e.employee_id=p_employee and e.weekday=extract(dow from p_occurred_at at time zone 'Africa/Cairo')::int and not e.off_day and s.active limit 1;
  if p_event_type='clock_in' then
    if sched.start_time is null then v_rule_key:='clock_in_on_time';
    elsif actual_time < sched.start_time then v_rule_key:='clock_in_early';
    elsif actual_time > sched.start_time + make_interval(mins=>sched.grace_minutes) then v_rule_key:='clock_in_late';
    else v_rule_key:='clock_in_on_time'; end if;
  elsif p_event_type='clock_out' then
    if sched.end_time is null then v_rule_key:='clock_out_on_time';
    elsif actual_time < sched.end_time - make_interval(mins=>sched.early_leave_grace_minutes) then v_rule_key:='clock_out_early';
    elsif actual_time > sched.end_time then v_rule_key:='clock_out_overtime';
    else v_rule_key:='clock_out_on_time'; end if;
  else v_rule_key:='correction'; end if;
  select points into score from public.attendance_point_rules where company_id=c and rule_key=v_rule_key and active order by version desc limit 1;
  insert into public.attendance_events(company_id,branch_id,employee_id,device_id,event_type,occurred_at,clock_source,points,reason)
  values(c,br,p_employee,coalesce((select 'admin-web'::text), 'admin-web'),p_event_type,p_occurred_at,p_clock_source,coalesce(score,0),p_reason)
  returning id into event_id;
  return event_id;
end $$;

create or replace function public.request_permission(p_permission text,p_scope text,p_reason text)
returns uuid language plpgsql security definer set search_path=public as $$
declare gid uuid;
begin
  if public.current_company_id() is null or coalesce(length(trim(p_reason)),0)<8 then raise exception 'INVALID_PERMISSION_REQUEST'; end if;
  insert into public.permission_grants(company_id,permission,scope,requested_by,status,remaining_uses,reason)
  values(public.current_company_id(),p_permission,p_scope,auth.uid(),'pending',1,trim(p_reason)) returning id into gid;
  return gid;
end $$;

create or replace function public.decide_permission(p_grant uuid,p_approve boolean,p_minutes int default 30,p_uses int default 1)
returns void language plpgsql security definer set search_path=public as $$
begin
  if public.current_app_role()<>'super_admin' then raise exception 'SUPER_ADMIN_REQUIRED'; end if;
  if p_minutes<1 or p_minutes>1440 or p_uses<1 or p_uses>10 then raise exception 'INVALID_GRANT'; end if;
  update public.permission_grants set status=case when p_approve then 'approved' else 'rejected' end,approved_by=auth.uid(),remaining_uses=case when p_approve then p_uses else 0 end,expires_at=case when p_approve then now()+make_interval(mins=>p_minutes) else now() end
  where id=p_grant and company_id=public.current_company_id() and status='pending';
  if not found then raise exception 'REQUEST_NOT_PENDING'; end if;
end $$;

create or replace function public.consume_permission(p_grant uuid,p_permission text,p_scope text)
returns boolean language plpgsql security definer set search_path=public as $$
declare g public.permission_grants%rowtype;
begin
  select * into g from public.permission_grants where id=p_grant and company_id=public.current_company_id() for update;
  if not found or g.requested_by<>auth.uid() or g.permission<>p_permission or g.scope<>p_scope or g.status<>'approved' or g.expires_at<=now() or g.remaining_uses<1 then return false; end if;
  update public.permission_grants set remaining_uses=remaining_uses-1,status=case when remaining_uses-1<=0 then 'used' else 'approved' end where id=p_grant;
  return true;
end $$;

create or replace function public.open_cash_shift(p_opening_cash_minor bigint,p_device_id text)
returns uuid language plpgsql security definer set search_path=public as $$
declare br uuid; sid uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,31));
  if p_opening_cash_minor<0 or p_opening_cash_minor>100000000000 then raise exception 'INVALID_OPENING_CASH'; end if;
  select branch_id into br from public.profiles where id=auth.uid() and active;
  if br is null or public.current_app_role() not in ('super_admin','admin','branch_manager','cashier') then raise exception 'FORBIDDEN'; end if;
  if exists(select 1 from public.cash_shifts where cashier_id=auth.uid() and closed_at is null) then raise exception 'SHIFT_ALREADY_OPEN'; end if;
  insert into public.cash_shifts(branch_id,device_id,cashier_id,opened_at,opening_cash_minor) values(br,p_device_id,auth.uid(),now(),p_opening_cash_minor) returning id into sid;
  return sid;
end $$;

create or replace function public.close_cash_shift(p_shift uuid,p_actual_cash_minor bigint)
returns bigint language plpgsql security definer set search_path=public as $$
declare sh public.cash_shifts%rowtype; variance bigint;
begin
  select cs.* into sh from public.cash_shifts cs join public.branches b on b.id=cs.branch_id where cs.id=p_shift and b.company_id=public.current_company_id() for update;
  if not found or (sh.cashier_id<>auth.uid() and public.current_app_role() not in ('super_admin','admin','branch_manager')) then raise exception 'FORBIDDEN'; end if;
  if sh.closed_at is not null then raise exception 'SHIFT_ALREADY_CLOSED'; end if;
  select sh.opening_cash_minor + coalesce(sum(sp.amount_minor),0) into variance from public.sale_payments sp join public.sales s on s.id=sp.sale_id where s.branch_id=sh.branch_id and s.device_id=sh.device_id and s.occurred_at>=sh.opened_at and s.occurred_at<=now() and sp.method='cash';
  variance:=p_actual_cash_minor-coalesce(variance,sh.opening_cash_minor);
  update public.cash_shifts set closed_at=now(),actual_cash_minor=p_actual_cash_minor,variance_minor=variance where id=p_shift;
  return variance;
end $$;

-- Sensitive business changes are only executed through the audited functions above.
revoke all on function public.post_stock_intake(uuid,text,jsonb,text) from public,anon;
revoke all on function public.create_stock_transfer(uuid,uuid,text,jsonb) from public,anon;
revoke all on function public.dispatch_stock_transfer(uuid) from public,anon;
revoke all on function public.receive_stock_transfer(uuid,jsonb) from public,anon;
revoke all on function public.post_sale_return(uuid,text,text,jsonb) from public,anon;
revoke all on function public.record_attendance(uuid,text,timestamptz,text,text) from public,anon;
revoke all on function public.request_permission(text,text,text) from public,anon;
revoke all on function public.decide_permission(uuid,boolean,int,int) from public,anon;
revoke all on function public.consume_permission(uuid,text,text) from public,anon;
revoke all on function public.open_cash_shift(bigint,text) from public,anon;
revoke all on function public.close_cash_shift(uuid,bigint) from public,anon;
grant execute on function public.post_stock_intake(uuid,text,jsonb,text) to authenticated;
grant execute on function public.create_stock_transfer(uuid,uuid,text,jsonb) to authenticated;
grant execute on function public.dispatch_stock_transfer(uuid) to authenticated;
grant execute on function public.receive_stock_transfer(uuid,jsonb) to authenticated;
grant execute on function public.post_sale_return(uuid,text,text,jsonb) to authenticated;
grant execute on function public.record_attendance(uuid,text,timestamptz,text,text) to authenticated;
grant execute on function public.request_permission(text,text,text) to authenticated;
grant execute on function public.decide_permission(uuid,boolean,int,int) to authenticated;
grant execute on function public.consume_permission(uuid,text,text) to authenticated;
grant execute on function public.open_cash_shift(bigint,text) to authenticated;
grant execute on function public.close_cash_shift(uuid,bigint) to authenticated;

-- Do not let a branch manager read other branches' finance/attendance records.
drop policy if exists company_isolation_shifts on public.cash_shifts;
create policy company_isolation_shifts on public.cash_shifts for select using (
  branch_id in(select id from public.branches where company_id=public.current_company_id())
  and (public.current_app_role() in ('super_admin','admin') or branch_id=(select branch_id from public.profiles where id=auth.uid()))
);
drop policy if exists company_isolation_attendance on public.attendance_events;
create policy company_isolation_attendance on public.attendance_events for select using (
  company_id=public.current_company_id() and (public.current_app_role() in ('super_admin','admin') or branch_id=(select branch_id from public.profiles where id=auth.uid()))
);
drop policy if exists company_isolation_sales on public.sales;
create policy company_isolation_sales on public.sales for select using (
  company_id=public.current_company_id() and (public.current_app_role() in ('super_admin','admin','accountant','stock_keeper') or branch_id=(select branch_id from public.profiles where id=auth.uid()))
);
drop policy if exists company_isolation_stock on public.stock_movements;
create policy company_isolation_stock on public.stock_movements for select using (
  company_id=public.current_company_id() and (public.current_app_role() in ('super_admin','admin','accountant','stock_keeper') or location_id in(select id from public.locations where branch_id=(select branch_id from public.profiles where id=auth.uid())))
);
