-- 0032: put the new sensitive actions under the role/permission matrix (editable by the super admin) instead of fixed role lists.
--   orders.manage         re-reserve stock for an online order
--   orders.verify_payment verify / change the payment status of an online order
--   customers.merge       merge duplicate customers
-- Defaults reproduce the previous behaviour; super_admin always passes has_permission().
insert into public.role_permissions(company_id, role, permission, allowed)
select c.id, r.role::public.app_role, p.permission, (r.role = any (string_to_array(p.roles, ',')))
  from public.companies c
  cross join (values ('orders.manage','super_admin,admin'), ('orders.verify_payment','super_admin,admin,accountant'), ('customers.merge','super_admin,admin')) as p(permission, roles)
  cross join (values ('super_admin'),('admin'),('branch_manager'),('cashier'),('stock_keeper'),('accountant')) as r(role)
on conflict (company_id, role, permission) do nothing;

create or replace function public.set_order_payment_status(p_order uuid, p_status text, p_method text default null, p_reference text default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare o public.online_orders%rowtype; ok boolean;
begin
  if public.current_app_role() is null or not public.has_permission('orders.verify_payment') then raise exception 'FORBIDDEN'; end if;
  if p_status not in ('unpaid','awaiting_verification','paid','failed','refunded') then raise exception 'INVALID_PAYMENT_STATUS'; end if;
  select * into o from public.online_orders where id = p_order and company_id = public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  ok := (o.payment_status = 'unpaid' and p_status in ('awaiting_verification','paid','failed'))
     or (o.payment_status = 'awaiting_verification' and p_status in ('paid','failed','unpaid'))
     or (o.payment_status = 'failed' and p_status in ('unpaid','awaiting_verification'))
     or (o.payment_status = 'paid' and p_status = 'refunded');
  if not ok then raise exception 'INVALID_PAYMENT_TRANSITION'; end if;
  if o.status = 'cancelled' and p_status in ('paid','awaiting_verification') then raise exception 'ORDER_CANCELLED'; end if;
  p_reference := nullif(trim(coalesce(p_reference, '')), ''); p_note := nullif(trim(coalesce(p_note, '')), '');
  if p_status in ('paid','refunded') and coalesce(length(coalesce(p_reference, p_note)), 0) < 3 then raise exception 'PAYMENT_EVIDENCE_REQUIRED'; end if;
  perform set_config('app.payment_rpc', '1', true);
  update public.online_orders set payment_status = p_status,
         payment_method = coalesce(nullif(trim(p_method), ''), payment_method),
         payment_reference = coalesce(p_reference, p_note, payment_reference),
         payment_verified_by = case when p_status = 'paid' then auth.uid() else payment_verified_by end,
         payment_verified_at = case when p_status = 'paid' then now() else payment_verified_at end
   where id = p_order;
  perform set_config('app.payment_rpc', '0', true);
  perform public.write_audit('online_order.payment_changed', 'online_order', p_order::text,
    jsonb_build_object('payment_status', o.payment_status),
    jsonb_build_object('payment_status', p_status, 'method', p_method, 'reference', p_reference, 'note', p_note));
end $$;

create or replace function public.re_reserve_online_order(p_order uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare o public.online_orders%rowtype; ln record; loc uuid; missing text[] := '{}'; n integer := 0;
begin
  if public.current_app_role() is null or not public.has_permission('orders.manage') then raise exception 'FORBIDDEN'; end if;
  select * into o from public.online_orders where id = p_order and company_id = public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if o.status not in ('pending','confirmed') then raise exception 'ORDER_NOT_RESERVABLE'; end if;
  for ln in select ol.variant_id, ol.quantity, v.sku from public.online_order_lines ol join public.variants v on v.id = ol.variant_id where ol.order_id = p_order loop
    if exists (select 1 from public.stock_reservations where order_id = p_order and variant_id = ln.variant_id and status = 'active' and expires_at > now()) then continue; end if;
    select location_id into loc from public.stock_reservations where order_id = p_order and variant_id = ln.variant_id order by created_at desc limit 1;
    if loc is null then select id into loc from public.locations where company_id = o.company_id and kind = 'online' and active limit 1; end if;
    begin
      perform public.reserve_online_stock(o.company_id, p_order, loc, ln.variant_id, ln.quantity, 120);
      n := n + 1;
    exception when others then
      missing := missing || ln.sku;
    end;
  end loop;
  if cardinality(missing) > 0 then raise exception 'ORDER_LINES_UNAVAILABLE: %', array_to_string(missing, ', '); end if;
  perform public.write_audit('online_order.re_reserved', 'online_order', p_order::text, null, jsonb_build_object('lines', n));
  return n;
end $$;

create or replace function public.merge_customers(p_keep uuid, p_drop uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id(); keep public.customers%rowtype; drop_c public.customers%rowtype; moved integer;
begin
  if public.current_app_role() is null or not public.has_permission('customers.merge') then raise exception 'FORBIDDEN'; end if;
  if p_keep = p_drop then raise exception 'SAME_CUSTOMER'; end if;
  if coalesce(length(trim(p_reason)), 0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  select * into keep from public.customers where id = p_keep and company_id = c and merged_into is null for update;
  if not found then raise exception 'KEEP_CUSTOMER_NOT_FOUND'; end if;
  select * into drop_c from public.customers where id = p_drop and company_id = c and merged_into is null for update;
  if not found then raise exception 'DROP_CUSTOMER_NOT_FOUND'; end if;
  -- the duplicate's phone becomes an alias of the survivor (so lookups by that number resolve to the survivor)
  update public.customers set phone_normalized = 'merged:' || p_drop::text, merged_into = p_keep, merged_at = now(), updated_at = now() where id = p_drop;
  insert into public.customer_phone_aliases(customer_id, phone_normalized) values (p_keep, drop_c.phone_normalized) on conflict (phone_normalized) do update set customer_id = excluded.customer_id;
  update public.customer_phone_aliases set customer_id = p_keep where customer_id = p_drop;
  update public.online_orders set customer_id = p_keep where customer_id = p_drop and company_id = c;
  get diagnostics moved = row_count;
  update public.sync_customer_id_map set canonical_customer_id = p_keep where canonical_customer_id = p_drop and company_id = c;
  update public.customers set tags = (select coalesce(array_agg(distinct t), '{}') from unnest(keep.tags || drop_c.tags) t), updated_at = now() where id = p_keep;
  perform public.write_audit('customer.merged', 'customer', p_keep::text, jsonb_build_object('merged_customer', p_drop, 'name', drop_c.name, 'phone', drop_c.phone_normalized),
    jsonb_build_object('survivor', p_keep, 'orders_moved', moved, 'reason', trim(p_reason)));
end $$;

notify pgrst, 'reload schema';
