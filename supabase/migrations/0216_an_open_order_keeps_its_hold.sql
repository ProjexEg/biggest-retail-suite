-- 0216: an open order keeps its hold.
--
-- The store took a hold on every line and gave it back after twenty minutes: create_store_order built its reservation
-- rows with a hard-coded `now() + interval '20 minutes'` instead of asking the company's hold policy, which every other
-- reservation path in the system already obeys. A customer who ordered at nine in the morning had nothing holding his
-- pieces by half past nine, the same pieces went back on sale, and the stock was sold twice. On the live data that is
-- 121 reservation rows with nothing active among them and 33 open orders holding 58 units on paper only.
--
-- Three things here:
--   1. create_store_order takes the policy's hold, like reserve_online_stock does.
--   2. a one-time backfill holds the open orders again, taking only what is actually available at each location and
--      never more than the line asks for, so the repair cannot create an oversell.
--   3. two deferred constraint triggers refuse the state that caused this: a line added to an open order that nothing
--      holds, and an order reopened into pending/confirmed while nothing holds it. Deferred, because a checkout inserts
--      its lines and its holds in the same transaction and the check belongs at commit, not halfway through.
--
-- Also in this file, from the same data audit: the average invoice is rounded rather than truncated (1,638.07 read
-- where the answer is 1,638.08), the online store stops appearing as a branch in branch performance, and the overview
-- says how many people had a shift today so a zero can be told apart from a day off.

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
  v_on_hand bigint;
  v_reserved bigint;
  v_total_available bigint;
  v_safety int := 0;
  v_safety_left int;
  v_take int;
  v_remaining int;
  v_existing public.online_orders%rowtype;
  v_policy_mode int := 4;
  v_hold_mode text := 'until_closed';
  v_hold_minutes int := 20;
  v_hold_expires timestamptz := 'infinity'::timestamptz;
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
  if not found then v_policy_mode:=4; v_policy_locations:='{}'::uuid[]; v_safety:=0; v_hold_mode:='until_closed'; v_hold_minutes:=20; end if;
  -- 0216: the hold this order takes follows the company's policy, like every other hold in the system. It used to be
  -- hard-coded to 20 minutes here, so every order the store took stopped holding its pieces a quarter of an hour later
  -- and the same piece went back on sale while the order was still open.
  v_hold_expires := case when v_hold_mode = 'timed' then now() + make_interval(mins => greatest(1, coalesce(v_hold_minutes,20)))
                         else 'infinity'::timestamptz end;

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
  values(v_order,p_company,v_order_no,v_customer,'pending',coalesce(nullif(p_source,''),'direct'),p_campaign,0,0,p_idempotency_key,nullif(v_hold_expires,'infinity'::timestamptz));

  for v_line in
    select (item->>'variantId')::uuid as variant_id,sum((item->>'quantity')::integer)::integer as quantity
    from jsonb_array_elements(p_items) item group by (item->>'variantId')::uuid
  loop
    if v_line.quantity<1 or v_line.quantity>150 then raise exception 'INVALID_QUANTITY'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_company::text||v_line.variant_id::text,19));
    select m.base_price_minor into v_model_price
      from public.variants v join public.models m on m.id=v.model_id
      where v.id=v_line.variant_id and v.active=true and m.active=true and m.company_id=p_company;
    if v_model_price is null then raise exception 'UNKNOWN_VARIANT'; end if;

    select coalesce(sum(greatest(0,
      coalesce((select sum(sm.quantity_delta) from public.stock_movements sm where sm.company_id=p_company and sm.location_id=loc.id and sm.variant_id=v_line.variant_id),0)
      - coalesce((select sum(sr.quantity) from public.stock_reservations sr where sr.company_id=p_company and sr.location_id=loc.id and sr.variant_id=v_line.variant_id and sr.status='active' and sr.expires_at>now()),0)
    )),0) into v_total_available
    from unnest(v_locations) as loc(id);
    if v_total_available-v_safety<v_line.quantity then raise exception 'INSUFFICIENT_STOCK'; end if;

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
          values(p_company,v_order,v_location,v_line.variant_id,v_take,'active',v_hold_expires);
        v_remaining:=v_remaining-v_take;
      end if;
    end loop;
    if v_remaining>0 then raise exception 'INSUFFICIENT_STOCK'; end if;
    v_total:=v_total+v_model_price*v_line.quantity;
  end loop;

  update public.online_orders set subtotal_minor=v_total,total_minor=v_total where online_orders.id=v_order;
  insert into public.audit_logs(company_id,action,entity,entity_id,after_data)
  values(p_company,'store.order.created','online_order',v_order::text,jsonb_build_object('orderNo',v_order_no,'source',p_source,'totalMinor',v_total,'inventoryMode',v_policy_mode,'inventoryLocations',v_locations));
  return query select v_order,v_order_no,v_total,'pending'::text;
end $function$

;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. The open orders that are holding nothing get their hold back, within what each location actually has.
-- ---------------------------------------------------------------------------------------------------------------
do $$
declare
  v_company uuid;
  v_hold_mode text;
  v_hold_minutes int;
  v_safety int;
  v_expires timestamptz;
  o record;
  ln record;
  v_location uuid;
  v_on_hand bigint;
  v_reserved bigint;
  v_take int;
  v_need int;
  v_short text[] := '{}'::text[];
  v_orders int := 0;
  v_rows int := 0;
  v_units int := 0;
begin
  for v_company in select id from public.companies loop
    select coalesce(hold_mode,'until_closed'), coalesce(hold_minutes,20), greatest(0,safety_stock)
      into v_hold_mode, v_hold_minutes, v_safety
      from public.inventory_policy where company_id = v_company;
    if not found then v_hold_mode := 'until_closed'; v_hold_minutes := 20; v_safety := 0; end if;
    v_expires := case when v_hold_mode = 'timed' then now() + make_interval(mins => greatest(1, v_hold_minutes))
                      else 'infinity'::timestamptz end;

    for o in
      select id, order_no from public.online_orders
       where company_id = v_company and status in ('pending','confirmed')
       order by created_at
    loop
      v_orders := v_orders + 1;
      for ln in
        select ol.variant_id, v.sku, sum(ol.quantity)::int as need
          from public.online_order_lines ol join public.variants v on v.id = ol.variant_id
         where ol.order_id = o.id
         group by ol.variant_id, v.sku
      loop
        v_need := ln.need - coalesce((select sum(sr.quantity) from public.stock_reservations sr
                                       where sr.order_id = o.id and sr.variant_id = ln.variant_id
                                         and sr.status = 'active' and sr.expires_at > now()), 0);
        continue when v_need <= 0;

        -- Where this order held it before, if it ever did; else the company's online location; else wherever most of
        -- it is. The same order, the same pieces: the repair puts the hold back where the shop would have put it.
        select location_id into v_location from public.stock_reservations
         where order_id = o.id and variant_id = ln.variant_id order by created_at desc limit 1;
        if v_location is null then
          select id into v_location from public.locations
           where company_id = v_company and kind = 'online' and active order by id limit 1;
        end if;
        if v_location is null then
          select location_id into v_location from public.inventory_balances
           where company_id = v_company and variant_id = ln.variant_id
           order by on_hand desc limit 1;
        end if;
        continue when v_location is null;

        select coalesce(sum(quantity_delta),0) into v_on_hand from public.stock_movements
         where company_id = v_company and location_id = v_location and variant_id = ln.variant_id;
        select coalesce(sum(quantity),0) into v_reserved from public.stock_reservations
         where company_id = v_company and location_id = v_location and variant_id = ln.variant_id
           and status = 'active' and expires_at > now();
        v_take := least(v_need, greatest(0, coalesce(v_on_hand,0) - coalesce(v_reserved,0) - v_safety)::int);

        if v_take > 0 then
          insert into public.stock_reservations(company_id, order_id, location_id, variant_id, quantity, status, expires_at)
          values (v_company, o.id, v_location, ln.variant_id, v_take, 'active', v_expires);
          v_rows := v_rows + 1;
          v_units := v_units + v_take;
        end if;
        if v_take < v_need then
          v_short := v_short || (o.order_no || ':' || ln.sku);
        end if;
      end loop;
    end loop;

    if v_rows > 0 or cardinality(v_short) > 0 then
      insert into public.audit_logs(company_id, actor_id, action, entity, entity_id, after_data)
      values (v_company, null, 'online_order.holds_backfilled', 'company', v_company::text,
              jsonb_build_object('openOrders', v_orders, 'reservations', v_rows, 'units', v_units,
                                 'holdMode', v_hold_mode, 'shortOfStock', to_jsonb(v_short)));
    end if;
    v_rows := 0; v_units := 0; v_orders := 0; v_short := '{}'::text[];
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. The state that caused it is refused from now on.
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.assert_open_order_is_held(p_order uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_status text; v_missing text[];
begin
  select status into v_status from public.online_orders where id = p_order;
  if v_status is null or v_status not in ('pending','confirmed') then return; end if;
  select array_agg(x.sku) into v_missing from (
    select v.sku,
           sum(ol.quantity)::int as need,
           coalesce((select sum(sr.quantity) from public.stock_reservations sr
                      where sr.order_id = p_order and sr.variant_id = ol.variant_id
                        and sr.status = 'active' and sr.expires_at > now()), 0)::int as held
      from public.online_order_lines ol join public.variants v on v.id = ol.variant_id
     where ol.order_id = p_order
     group by ol.variant_id, v.sku) x
   where x.held < x.need;
  if v_missing is not null then
    raise exception 'ORDER_LINES_WITHOUT_HOLD: %', array_to_string(v_missing, ', ');
  end if;
end $$;
revoke all on function public.assert_open_order_is_held(uuid) from public, anon, authenticated;

create or replace function public.require_hold_on_new_order_line()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_open_order_is_held(new.order_id);
  return null;
end $$;

-- Deferred: a checkout writes its lines and its holds in one transaction, so the answer is only knowable at commit.
create constraint trigger online_order_lines_are_held
  after insert on public.online_order_lines
  deferrable initially deferred
  for each row execute function public.require_hold_on_new_order_line();

create or replace function public.require_hold_when_an_order_reopens()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('pending','confirmed') and coalesce(old.status,'') not in ('pending','confirmed') then
    perform public.assert_open_order_is_held(new.id);
  end if;
  return null;
end $$;

create constraint trigger an_open_order_is_held
  after update of status on public.online_orders
  deferrable initially deferred
  for each row execute function public.require_hold_when_an_order_reopens();

-- ---------------------------------------------------------------------------------------------------------------
-- 4. The overview: a rounded average, no online store among the branches, and today's scheduled shifts.
-- ---------------------------------------------------------------------------------------------------------------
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
  att_red integer; att_events integer; att_scheduled integer := 0; series jsonb; by_branch jsonb; top_models jsonb; customers_new integer;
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

  -- A voided expense never left the drawer: 0207 puts the money back with its own movement, so counting the original
  -- row here would report money that was spent and then returned as money that is gone. Voided rows are excluded.
  select coalesce(sum(amount_minor), 0) into exp_total from public.expenses
   where company_id = c and created_at >= f and created_at < t and voided_at is null and (b is null or branch_id = b);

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

  -- An account with no branch is the online account, and the storefront sells from the online location's available
  -- (on hand minus what live orders are holding). It used to read every location on hand, which is why the card on its
  -- overview showed a number for stock it cannot sell. A branch account still reads its own branch on hand, the
  -- warehouse its own, and a company-wide admin still reads the whole company: nothing changes for them.
  select coalesce(sum(case when r = 'online_manager' and b is null then ib.available_quantity else ib.on_hand end), 0),
         count(*) filter (where (case when r = 'online_manager' and b is null then ib.available_quantity else ib.on_hand end) <= 0),
         count(*) filter (where (case when r = 'online_manager' and b is null then ib.available_quantity else ib.on_hand end) between 1 and greatest(1, public.setting_number('stock.low_threshold', 3) - 1))
    into st_units, st_out, st_low
    from public.inventory_balances ib join public.locations l on l.id = ib.location_id
   where ib.company_id = c and l.active
     and (case when b is null and r = 'online_manager' then l.kind = 'online' else (b is null or l.branch_id = b) end);

  if r in ('super_admin','admin') then
    select count(*) into pend_appr from public.permission_grants where company_id = c and status = 'pending';
  end if;
  select count(*) into pend_sync from public.outbox where company_id = c and processed_at is null and (b is null or branch_id = b);

  select count(*) filter (where color = 'red'), count(*) into att_red, att_events from public.attendance_events
   where company_id = c and event_type in ('clock_in','clock_out')
     and occurred_at >= date_trunc('day', now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo' and (b is null or branch_id = b);

  -- 0216: how many people had a shift on today's weekday, so the screen can tell "nobody clocked in yet" from
  -- "today is not a working day for anyone". Without it a Friday read as a team that had all failed to show up.
  select count(*) into att_scheduled
    from public.employee_weekly_schedule ws
    join public.profiles pr on pr.id = ws.employee_id
   where pr.company_id = c and pr.active and pr.branch_id is not null
     and ws.weekday = extract(dow from (now() at time zone 'Africa/Cairo'))::int and ws.off_day = false
     and (b is null or pr.branch_id = b);

  select count(*) into customers_new from public.customers where company_id = c and created_at >= f and created_at < t;

  select coalesce(jsonb_agg(jsonb_build_object('date', g.d::date, 'total', coalesce(x.total, 0), 'count', coalesce(x.cnt, 0)) order by g.d), '[]'::jsonb) into series
    from generate_series(p_from, p_to, interval '1 day') g(d)
    left join (select (occurred_at at time zone 'Africa/Cairo')::date as d, sum(total_minor) as total, count(*) as cnt from public.sales_unified
                where company_id = c and status = 'posted' and occurred_at >= f and occurred_at < t and (b is null or branch_id = b) group by 1) x on x.d = g.d::date;

  select coalesce(jsonb_agg(jsonb_build_object('branch_id', br.id, 'name', br.name, 'total', coalesce(x.total, 0), 'count', coalesce(x.cnt, 0)) order by coalesce(x.total, 0) desc), '[]'::jsonb) into by_branch
    from public.branches br
    left join (select branch_id, sum(total_minor) as total, count(*) as cnt from public.sales_unified
                where company_id = c and status = 'posted' and occurred_at >= f and occurred_at < t group by branch_id) x on x.branch_id = br.id
   where br.company_id = c and br.active and (b is null or br.id = b)
     and not exists (select 1 from public.locations l where l.company_id = c and l.branch_id = br.id and l.kind = 'online');

  select coalesce(jsonb_agg(z order by (z->>'revenue')::bigint desc), '[]'::jsonb) into top_models from (
    select jsonb_build_object('model', m.name, 'code', m.code, 'qty', sum(sl.quantity), 'revenue', sum(sl.quantity * sl.unit_price_minor - sl.discount_minor)) as z
      from public.sales_unified s join public.sales_unified_lines sl on sl.sale_id = s.id and sl.source = s.source join public.variants v on v.id = sl.variant_id join public.models m on m.id = v.model_id
     where s.company_id = c and s.status = 'posted' and s.occurred_at >= f and s.occurred_at < t and (b is null or s.branch_id = b)
     group by m.id, m.name, m.code order by sum(sl.quantity * sl.unit_price_minor - sl.discount_minor) desc limit 5) q;

  return jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'branch', b),
    'sales', jsonb_build_object('total_minor', s_total, 'count', s_count, 'avg_ticket_minor', case when s_count > 0 then round(s_total::numeric / s_count)::bigint else 0 end,
                                'returns_minor', ret_total, 'net_minor', s_total - ret_total),
    'profit', jsonb_build_object('estimated_minor', profit, 'cost_coverage_pct', cov),
    'expenses_minor', exp_total,
    'online', jsonb_build_object('by_status', o_status, 'revenue_minor', o_rev, 'revenue_included_in_sales_minor', o_rev, 'orders_value_minor', o_placed, 'paid_minor', o_paid, 'awaiting_payment', o_unpaid),
    'stock', jsonb_build_object('units', st_units, 'out_of_stock_rows', st_out, 'low_stock_rows', st_low),
    'pending', jsonb_build_object('approvals', pend_appr, 'sync', pend_sync),
    'attendance_today', jsonb_build_object('events', att_events, 'red', att_red, 'scheduled', att_scheduled),
    'customers_new', customers_new,
    'series', series, 'by_branch', by_branch, 'top_models', top_models);
end $function$;
