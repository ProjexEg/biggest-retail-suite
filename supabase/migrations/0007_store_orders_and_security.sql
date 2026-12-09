-- BIGGEST: transactional public checkout, inventory reservation locking and tenant-safe operations.
-- Run after migrations 0001-0006.

create index if not exists stock_movements_company_location_variant_idx
  on public.stock_movements(company_id, location_id, variant_id, created_at desc);
create index if not exists stock_reservations_order_status_idx
  on public.stock_reservations(order_id, status);
create index if not exists online_orders_company_created_idx
  on public.online_orders(company_id, created_at desc);
create index if not exists sales_company_occurred_idx
  on public.sales(company_id, occurred_at desc);

-- A single transaction validates current variant, price and available quantity, then creates a pending order.
-- Advisory locks prevent two web checkouts from reserving the same final unit simultaneously.
create or replace function public.create_store_order(
  p_company uuid,
  p_location uuid,
  p_customer_name text,
  p_phone_normalized text,
  p_address text,
  p_governorate text,
  p_items jsonb,
  p_idempotency_key text,
  p_source text default 'direct',
  p_campaign text default null
) returns table(id uuid, order_no text, total_minor bigint, status text)
language plpgsql security definer set search_path=public as $$
declare
  v_customer uuid;
  v_order uuid;
  v_order_no text;
  v_total bigint := 0;
  v_line record;
  v_model_price bigint;
  v_on_hand bigint;
  v_reserved bigint;
  v_safety int := 0;
  v_existing public.online_orders%rowtype;
  v_location_company uuid;
  v_location_kind text;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 15 then
    raise exception 'INVALID_ITEMS';
  end if;
  if length(trim(p_customer_name)) < 2 or length(p_phone_normalized) < 10 or length(trim(p_address)) < 5 then
    raise exception 'INVALID_CUSTOMER';
  end if;
  select company_id, kind into v_location_company, v_location_kind
  from public.locations where id = p_location and active = true;
  if v_location_company is distinct from p_company or v_location_kind not in ('online','main_warehouse','branch') then
    raise exception 'INVALID_STORE_LOCATION';
  end if;
  select * into v_existing from public.online_orders where idempotency_key = p_idempotency_key limit 1;
  if found then
    if v_existing.company_id <> p_company then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return query select v_existing.id, v_existing.order_no, v_existing.total_minor, v_existing.status;
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_company::text || p_phone_normalized, 11));
  insert into public.customers(company_id, phone_normalized, name, phone_last4, address, governorate, source, updated_at)
  values(p_company, p_phone_normalized, trim(p_customer_name), right(p_phone_normalized,4), trim(p_address), nullif(trim(p_governorate),''), 'online_store', now())
  on conflict(company_id,phone_normalized) do update set
    name = excluded.name,
    address = coalesce(excluded.address, customers.address),
    governorate = coalesce(excluded.governorate, customers.governorate),
    updated_at = now()
  returning customers.id into v_customer;
  v_order := gen_random_uuid();
  v_order_no := 'WEB-' || to_char(now() at time zone 'Africa/Cairo','YYMMDD') || '-' || upper(substr(replace(v_order::text,'-',''),1,6));
  select safety_stock into v_safety from public.inventory_policy where company_id=p_company;
  insert into public.online_orders(id,company_id,order_no,customer_id,status,source,source_campaign,subtotal_minor,total_minor,idempotency_key,reserved_until)
  values(v_order,p_company,v_order_no,v_customer,'pending',coalesce(nullif(p_source,''),'direct'),p_campaign,0,0,p_idempotency_key,now()+interval '20 minutes');

  for v_line in select (x->>'variantId')::uuid as variant_id, (x->>'quantity')::int as quantity from jsonb_array_elements(p_items) x loop
    if v_line.quantity < 1 or v_line.quantity > 10 then raise exception 'INVALID_QUANTITY'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_company::text || v_line.variant_id::text || p_location::text, 19));
    select m.base_price_minor into v_model_price
    from public.variants v join public.models m on m.id=v.model_id
    where v.id=v_line.variant_id and v.active=true and m.active=true and m.company_id=p_company;
    if v_model_price is null then raise exception 'UNKNOWN_VARIANT'; end if;
    select coalesce(sum(quantity_delta),0) into v_on_hand
      from public.stock_movements where company_id=p_company and location_id=p_location and variant_id=v_line.variant_id;
    select coalesce(sum(quantity),0) into v_reserved
      from public.stock_reservations where company_id=p_company and location_id=p_location and variant_id=v_line.variant_id and status='active' and expires_at>now();
    if v_on_hand - v_reserved - v_safety < v_line.quantity then raise exception 'INSUFFICIENT_STOCK'; end if;
    insert into public.online_order_lines(order_id,variant_id,quantity,unit_price_minor)
      values(v_order,v_line.variant_id,v_line.quantity,v_model_price);
    insert into public.stock_reservations(company_id,order_id,location_id,variant_id,quantity,status,expires_at)
      values(p_company,v_order,p_location,v_line.variant_id,v_line.quantity,'active',now()+interval '20 minutes');
    v_total := v_total + v_model_price * v_line.quantity;
  end loop;
  update public.online_orders set subtotal_minor=v_total,total_minor=v_total where online_orders.id=v_order;
  insert into public.audit_logs(company_id,action,entity,entity_id,after_data)
  values(p_company,'store.order.created','online_order',v_order::text,jsonb_build_object('orderNo',v_order_no,'source',p_source,'totalMinor',v_total));
  return query select v_order, v_order_no, v_total, 'pending'::text;
end $$;
revoke all on function public.create_store_order(uuid,uuid,text,text,text,text,jsonb,text,text,text) from public, anon, authenticated;
grant execute on function public.create_store_order(uuid,uuid,text,text,text,text,jsonb,text,text,text) to service_role;

create or replace function public.release_expired_store_reservations()
returns integer language plpgsql security definer set search_path=public as $$
declare n integer;
begin
  update public.stock_reservations set status='expired'
  where status='active' and expires_at <= now();
  get diagnostics n = row_count;
  update public.online_orders set status='cancelled'
  where status='pending' and reserved_until <= now();
  return n;
end $$;
revoke all on function public.release_expired_store_reservations() from public, anon, authenticated;
grant execute on function public.release_expired_store_reservations() to service_role;

-- Enforce immutable source documents. Corrections must use returns/reversal movements, not destructive updates.
create or replace function public.prevent_posted_sale_mutation()
returns trigger language plpgsql as $$
begin
  if old.status='posted' and (to_jsonb(new)-'status') is distinct from (to_jsonb(old)-'status') then
    raise exception 'POSTED_SALE_IS_IMMUTABLE';
  end if;
  return new;
end $$;
drop trigger if exists sales_immutable_after_post on public.sales;
create trigger sales_immutable_after_post before update on public.sales
for each row execute function public.prevent_posted_sale_mutation();

-- Basic RLS write checks for child data. Policies intentionally defer privileged mutations to authenticated roles.
drop policy if exists model_images_company on public.model_images;
create policy model_images_company on public.model_images for all
  using (model_id in (select id from public.models where company_id=public.current_company_id()))
  with check (model_id in (select id from public.models where company_id=public.current_company_id()));

drop policy if exists variants_company on public.variants;
create policy variants_company on public.variants for all
  using (model_id in (select id from public.models where company_id=public.current_company_id()))
  with check (model_id in (select id from public.models where company_id=public.current_company_id()));

-- Narrow service-only sync credentials and reservations from public browser roles.
revoke all on public.sync_devices from anon, authenticated;
revoke all on public.outbox from anon;
revoke all on public.stock_reservations from anon;
