-- SHARED NUMBER: this file and 0060_branch_reads_other_branch_balances.sql both carry 0060. They are applied in filename order, and the
-- ledger records each file by its full name, so 0060_order_holds_until_confirmed_or_cancelled.sql runs second — 0060_branch_reads_other_branch_balances.sql runs the other side of that
-- order. Nothing here depends on the intent of a number; the order is the alphabet. A new migration takes a
-- number nobody has used (see supabase/migrations/README.md).
-- 0060: an online order keeps its stock until it is confirmed-and-delivered or cancelled.
--
-- Until now the hold was a 20-minute timer: the reservation quietly stopped counting once it passed, while the
-- order still read pending, so a size could be sold twice. His decision: the hold belongs to the order. Holds are
-- now written with no expiry ('infinity'), confirming keeps the hold instead of re-arming a 48-hour timer, and only
-- cancelling releases it. Fulfilling an order still turns the hold into a real stock movement.
--
-- Nothing releases a hold on its own. A pending order that nobody touches keeps holding its stock until a person
-- cancels it, which is visible in the admin orders drawer (hold age and the cancel action).

CREATE OR REPLACE FUNCTION public.create_store_order(p_company uuid, p_location uuid, p_customer_name text, p_phone_normalized text, p_address text, p_governorate text, p_items jsonb, p_idempotency_key text, p_source text DEFAULT 'direct'::text, p_campaign text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, order_no text, total_minor bigint, status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare
  v_customer uuid;
  v_order uuid;
  v_order_no text;
  v_total bigint := 0;
  v_line record;
  v_model_price bigint;
  v_size text;
  v_color text;
  v_on_hand bigint;
  v_reserved bigint;
  v_total_available bigint;
  v_safety int := 0;
  v_safety_left int;
  v_take int;
  v_remaining int;
  v_existing public.online_orders%rowtype;
  v_policy_mode int := 4;
  v_policy_locations uuid[] := '{}'::uuid[];
  v_locations uuid[] := '{}'::uuid[];
  v_location uuid;
  v_location_company uuid;
  v_location_kind text;
begin
  if p_company is null or not exists(select 1 from public.companies where id=p_company) then raise exception 'INVALID_COMPANY'; end if;
  if p_idempotency_key is null or length(p_idempotency_key)<16 or length(p_idempotency_key)>100 then raise exception 'INVALID_IDEMPOTENCY_KEY'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 15 then raise exception 'INVALID_ITEMS'; end if;
  if length(trim(coalesce(p_customer_name,''))) < 2 or length(coalesce(p_phone_normalized,'')) < 10 or length(trim(coalesce(p_address,''))) < 5 then raise exception 'INVALID_CUSTOMER'; end if;

  select mode,included_locations,greatest(0,safety_stock)
    into v_policy_mode,v_policy_locations,v_safety
    from public.inventory_policy where company_id=p_company;
  if not found then v_policy_mode:=4; v_policy_locations:='{}'::uuid[]; v_safety:=0; end if;

  if v_policy_mode=4 then
    v_location:=p_location;
    if v_location is null then
      select id into v_location from public.locations
        where company_id=p_company and kind='online' and active=true
          and (cardinality(v_policy_locations)=0 or id=any(v_policy_locations))
        order by id limit 1;
    end if;
    select company_id,kind into v_location_company,v_location_kind
      from public.locations where id=v_location and active=true;
    if v_location_company is distinct from p_company or v_location_kind<>'online' then raise exception 'INVALID_STORE_LOCATION'; end if;
    if cardinality(v_policy_locations)>0 and not (v_location=any(v_policy_locations)) then raise exception 'STORE_LOCATION_NOT_ALLOWED'; end if;
    v_locations:=array[v_location];
  elsif v_policy_mode=1 then
    select coalesce(array_agg(id order by id),'{}'::uuid[]) into v_locations
      from public.locations where company_id=p_company and kind='main_warehouse' and active=true;
  elsif v_policy_mode=2 then
    select coalesce(array_agg(l.id order by array_position(v_policy_locations,l.id)),'{}'::uuid[]) into v_locations
      from public.locations l where l.company_id=p_company and l.active=true and l.id=any(v_policy_locations);
  elsif v_policy_mode=3 then
    select coalesce(array_agg(id order by case kind when 'main_warehouse' then 0 when 'branch' then 1 else 2 end,id),'{}'::uuid[]) into v_locations
      from public.locations where company_id=p_company and active=true;
  elsif v_policy_mode=5 then
    select coalesce(array_agg(id order by id),'{}'::uuid[]) into v_locations
      from public.locations where company_id=p_company and kind='branch' and active=true;
  else
    raise exception 'INVALID_INVENTORY_POLICY';
  end if;
  if cardinality(v_locations)=0 then raise exception 'NO_ELIGIBLE_INVENTORY_LOCATION'; end if;

  select * into v_existing from public.online_orders where idempotency_key=p_idempotency_key limit 1;
  if found then
    if v_existing.company_id<>p_company then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return query select v_existing.id,v_existing.order_no,v_existing.total_minor,v_existing.status;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_company::text||p_phone_normalized,11));
  insert into public.customers(company_id,phone_normalized,name,phone_last4,address,governorate,source,updated_at)
  values(p_company,p_phone_normalized,trim(p_customer_name),right(p_phone_normalized,4),trim(p_address),nullif(trim(p_governorate),''),'online_store',now())
  on conflict(company_id,phone_normalized) do update set
    name=excluded.name,
    address=coalesce(excluded.address,customers.address),
    governorate=coalesce(excluded.governorate,customers.governorate),
    updated_at=now()
  returning customers.id into v_customer;

  v_order:=gen_random_uuid();
  v_order_no:='WEB-'||to_char(now() at time zone 'Africa/Cairo','YYMMDD')||'-'||upper(substr(replace(v_order::text,'-',''),1,6));
  insert into public.online_orders(id,company_id,order_no,customer_id,status,source,source_campaign,subtotal_minor,total_minor,idempotency_key,reserved_until)
  values(v_order,p_company,v_order_no,v_customer,'pending',coalesce(nullif(p_source,''),'direct'),p_campaign,0,0,p_idempotency_key,null);

  for v_line in
    select (item->>'variantId')::uuid as variant_id,sum((item->>'quantity')::integer)::integer as quantity
    from jsonb_array_elements(p_items) item group by (item->>'variantId')::uuid
  loop
    if v_line.quantity<1 or v_line.quantity>150 then raise exception 'INVALID_QUANTITY'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_company::text||v_line.variant_id::text,19));
    select m.base_price_minor, v.size, v.color_name into v_model_price, v_size, v_color
      from public.variants v join public.models m on m.id=v.model_id
      where v.id=v_line.variant_id and v.active=true and m.active=true and m.company_id=p_company;
    if v_model_price is null then raise exception 'UNKNOWN_VARIANT'; end if;

    select coalesce(sum(greatest(0,
      coalesce((select sum(sm.quantity_delta) from public.stock_movements sm where sm.company_id=p_company and sm.location_id=loc.id and sm.variant_id=v_line.variant_id),0)
      - coalesce((select sum(sr.quantity) from public.stock_reservations sr where sr.company_id=p_company and sr.location_id=loc.id and sr.variant_id=v_line.variant_id and sr.status='active' and sr.expires_at>now()),0)
    )),0) into v_total_available
    from unnest(v_locations) as loc(id);
    if v_total_available-v_safety<v_line.quantity then raise exception 'INSUFFICIENT_STOCK:%', coalesce(v_size,'')||'|'||coalesce(v_color,''); end if;

    insert into public.online_order_lines(order_id,variant_id,quantity,unit_price_minor)
      values(v_order,v_line.variant_id,v_line.quantity,v_model_price);
    v_remaining:=v_line.quantity;
    v_safety_left:=v_safety;
    foreach v_location in array v_locations loop
      exit when v_remaining<=0;
      select coalesce(sum(quantity_delta),0) into v_on_hand
        from public.stock_movements where company_id=p_company and location_id=v_location and variant_id=v_line.variant_id;
      select coalesce(sum(quantity),0) into v_reserved
        from public.stock_reservations where company_id=p_company and location_id=v_location and variant_id=v_line.variant_id and status='active' and expires_at>now();
      v_take:=least(v_remaining,greatest(0,coalesce(v_on_hand,0)-coalesce(v_reserved,0)-v_safety_left)::integer);
      v_safety_left:=greatest(0,v_safety_left-greatest(0,coalesce(v_on_hand,0)-coalesce(v_reserved,0))::integer);
      if v_take>0 then
        insert into public.stock_reservations(company_id,order_id,location_id,variant_id,quantity,status,expires_at)
          values(p_company,v_order,v_location,v_line.variant_id,v_take,'active','infinity');
        v_remaining:=v_remaining-v_take;
      end if;
    end loop;
    if v_remaining>0 then raise exception 'INSUFFICIENT_STOCK:%', coalesce(v_size,'')||'|'||coalesce(v_color,''); end if;
    v_total:=v_total+v_model_price*v_line.quantity;
  end loop;

  update public.online_orders set subtotal_minor=v_total,total_minor=v_total where online_orders.id=v_order;
  insert into public.audit_logs(company_id,action,entity,entity_id,after_data)
  values(p_company,'store.order.created','online_order',v_order::text,jsonb_build_object('orderNo',v_order_no,'source',p_source,'totalMinor',v_total,'inventoryMode',v_policy_mode,'inventoryLocations',v_locations));
  return query select v_order,v_order_no,v_total,'pending'::text;
end $function$;

create or replace function public.reserve_online_stock(p_company uuid,p_order uuid,p_location uuid,p_variant uuid,p_quantity int,p_ttl_minutes int default 20)
returns uuid language plpgsql security definer set search_path=public as $$
declare available_qty int; reservation_id uuid; on_hand_qty int; reserved_qty int;
begin
 if p_quantity<=0 or p_quantity>20 then raise exception 'INVALID_QUANTITY'; end if;
 select coalesce(sum(quantity_delta),0) into on_hand_qty from stock_movements where company_id=p_company and location_id=p_location and variant_id=p_variant;
 select coalesce(sum(quantity),0) into reserved_qty from stock_reservations where company_id=p_company and location_id=p_location and variant_id=p_variant and status='active' and expires_at>now();
 select greatest(0,on_hand_qty-reserved_qty-coalesce((select safety_stock from inventory_policy where company_id=p_company),0)) into available_qty;
 if available_qty<p_quantity then raise exception 'INSUFFICIENT_STOCK'; end if;
 insert into stock_reservations(company_id,order_id,location_id,variant_id,quantity,expires_at) values(p_company,p_order,p_location,p_variant,p_quantity,'infinity') returning id into reservation_id;
 return reservation_id;
end $$;

CREATE OR REPLACE FUNCTION public.transition_online_order(p_order uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ord public.online_orders%rowtype; res record; branch_location uuid;
begin
  if public.current_app_role() not in ('super_admin','admin','online_manager') then raise exception 'FORBIDDEN'; end if;
  select * into ord from public.online_orders where id=p_order and company_id=public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if not ((ord.status='pending' and p_status in ('confirmed','cancelled')) or
          (ord.status='confirmed' and p_status in ('preparing','cancelled')) or
          (ord.status='preparing' and p_status in ('shipped','cancelled')) or
          (ord.status='shipped' and p_status='fulfilled')) then raise exception 'INVALID_ORDER_TRANSITION'; end if;
  if p_status='cancelled' then
    update public.stock_reservations set status='cancelled' where order_id=p_order and status='active';
    update public.online_orders set reserved_until=null where id=p_order;
  elsif p_status='confirmed' then
    -- The hold belongs to the order until it is cancelled or fulfilled, so confirming never re-arms a clock.
    if not exists(select 1 from public.stock_reservations where order_id=p_order and status='active') then raise exception 'ORDER_RESERVATION_EXPIRED'; end if;
    update public.stock_reservations set expires_at='infinity' where order_id=p_order and status='active';
    update public.online_orders set reserved_until=null where id=p_order;
  elsif p_status='fulfilled' then
    if exists(select 1 from public.online_order_lines ol left join public.stock_reservations sr on sr.order_id=ol.order_id and sr.variant_id=ol.variant_id and sr.status='active' where ol.order_id=p_order and sr.id is null) then raise exception 'ORDER_RESERVATION_EXPIRED'; end if;
    for res in select * from public.stock_reservations where order_id=p_order and status='active' for update loop
      insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
      values(ord.company_id,res.location_id,res.variant_id,'online_sale',-res.quantity,'online_order',p_order,'Fulfilled online order');
      update public.stock_reservations set status='consumed' where id=res.id;
    end loop;
  end if;
  update public.online_orders set status=p_status where id=p_order;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(ord.company_id,auth.uid(),'online_order.status_changed','online_order',p_order::text,jsonb_build_object('status',ord.status),jsonb_build_object('status',p_status));
end $function$;
