-- Two ends of the same hole, proved live: set_variant_price accepted a price of zero, and the store then took an
-- order for it with a total of 0 and a WhatsApp handoff to the shop. An explicit zero price is now refused at
-- the price call, and an order whose computed total is not positive is refused at creation. A null variant
-- price still means "inherit the model price", which is the normal state.

CREATE OR REPLACE FUNCTION public.set_variant_price(p_variant uuid, p_price_minor bigint)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_company uuid; v_before jsonb; v_model uuid; n integer := 0;
begin
  v_company := public.current_company_id();
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  if not public.can_edit_storefront_setting(v_company,'catalog') then raise exception 'FORBIDDEN'; end if;
  if p_price_minor is not null and (p_price_minor <= 0 or p_price_minor > 1000000000) then raise exception 'INVALID_PRICE'; end if;
  select v.model_id into v_model
    from public.variants v join public.models m on m.id = v.model_id
   where v.id = p_variant and m.company_id = v_company;
  if v_model is null then raise exception 'VARIANT_NOT_FOUND'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('sku', sku, 'priceMinor', price_minor)), '[]'::jsonb) into v_before
    from public.variants where id = p_variant;
  update public.variants set price_minor = p_price_minor where id = p_variant;
  get diagnostics n = row_count;
  perform public.write_audit('catalog.variant_price_changed','variant',p_variant::text,v_before,
    jsonb_build_object('priceMinor', p_price_minor));
  return n;
end $function$;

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
  v_hold_mode text := 'until_closed';
  v_hold_minutes int := 20;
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

  select mode,included_locations,greatest(0,safety_stock),coalesce(hold_mode,'until_closed'),coalesce(hold_minutes,20)
    into v_policy_mode,v_policy_locations,v_safety,v_hold_mode,v_hold_minutes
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
  values(v_order,p_company,v_order_no,v_customer,'pending',coalesce(nullif(p_source,''),'direct'),p_campaign,0,0,p_idempotency_key,
    case when v_hold_mode='timed' then now()+make_interval(mins=>greatest(1,v_hold_minutes)) else null end);

  for v_line in
    select (item->>'variantId')::uuid as variant_id,sum((item->>'quantity')::integer)::integer as quantity
    from jsonb_array_elements(p_items) item group by (item->>'variantId')::uuid
  loop
    if v_line.quantity<1 or v_line.quantity>150 then raise exception 'INVALID_QUANTITY'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_company::text||v_line.variant_id::text,19));
    select coalesce(v.price_minor, m.base_price_minor), v.size, v.color_name into v_model_price, v_size, v_color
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
          values(p_company,v_order,v_location,v_line.variant_id,v_take,'active',
            case when v_hold_mode='timed' then now()+make_interval(mins=>greatest(1,v_hold_minutes)) else 'infinity'::timestamptz end);
        v_remaining:=v_remaining-v_take;
      end if;
    end loop;
    if v_remaining>0 then raise exception 'INSUFFICIENT_STOCK:%', coalesce(v_size,'')||'|'||coalesce(v_color,''); end if;
    v_total:=v_total+v_model_price*v_line.quantity;
  end loop;

  -- A free order is not an order: a variant priced at zero, or a model whose base price is zero, would otherwise
  -- let the shop take an order worth nothing and chase it on WhatsApp. Refuse it here, where every caller passes.
  if v_total <= 0 then raise exception 'ORDER_TOTAL_INVALID'; end if;
  update public.online_orders set subtotal_minor=v_total,total_minor=v_total where online_orders.id=v_order;
  insert into public.audit_logs(company_id,action,entity,entity_id,after_data)
  values(p_company,'store.order.created','online_order',v_order::text,jsonb_build_object('orderNo',v_order_no,'source',p_source,'totalMinor',v_total,'inventoryMode',v_policy_mode,'inventoryLocations',v_locations));
  return query select v_order,v_order_no,v_total,'pending'::text;
end $function$;
