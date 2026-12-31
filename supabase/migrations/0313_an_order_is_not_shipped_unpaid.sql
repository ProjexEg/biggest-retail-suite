-- 0313 - an order is not shipped against a payment nobody checked.
--
-- Eleven orders sit in «قيد التجهيز» with an InstaPay transfer marked «بانتظار التحقق», and eleven more are confirmed
-- the same way: the goods would leave before anyone looked at the money. The move to 'shipped' now refuses an order
-- whose payment method is an electronic one and whose payment is not verified.
--
-- What it deliberately does not touch: an order with no payment method at all. 109 rows carry none and all of them are
-- unpaid - that is the counter's own cash, and 24 of them were shipped or delivered exactly that way. Cash on delivery
-- is written the same way, and both keep moving.
--
-- The function is SECURITY DEFINER, so its doors are repeated at the end.
CREATE OR REPLACE FUNCTION public.transition_online_order(p_order uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  ord public.online_orders%rowtype;
  res record;
  role_name public.app_role := public.current_app_role();
  v_shipping text;
begin
  if role_name not in ('super_admin','admin','online_manager','stock_keeper') then raise exception 'FORBIDDEN'; end if;
  select * into ord from public.online_orders where id = p_order and company_id = public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if role_name = 'stock_keeper' and not (ord.status = 'preparing' and p_status = 'shipped') then raise exception 'FORBIDDEN'; end if;
  if not ((ord.status='pending'   and p_status in ('confirmed','cancelled')) or
          (ord.status='confirmed' and p_status in ('preparing','cancelled')) or
          (ord.status='preparing' and p_status in ('shipped','cancelled')) or
          (ord.status='shipped'   and p_status='fulfilled')) then raise exception 'INVALID_ORDER_TRANSITION'; end if;

  -- Goods do not leave the shelf against money nobody has confirmed. The rule is about the money that travels ahead of
  -- the parcel: a transfer or a wallet payment marked «بانتظار التحقق» is cash the shop has to check before it ships.
  -- An order with no payment method is the counter's own cash - 109 rows, all unpaid, which is what cash-on-delivery
  -- looks like in this data - and it keeps moving.
  if p_status = 'shipped'
     and ord.payment_method is not null
     and ord.payment_method not in ('cod', 'cash_on_delivery')
     and coalesce(ord.payment_status, 'unpaid') <> 'paid' then
    raise exception 'PAYMENT_NOT_VERIFIED';
  end if;

  if p_status = 'cancelled' then
    update public.stock_reservations set status = 'cancelled' where order_id = p_order and status = 'active';
  elsif p_status = 'confirmed' then
    if not exists (select 1 from public.stock_reservations where order_id = p_order and status = 'active' and expires_at > now()) then
      raise exception 'ORDER_RESERVATION_EXPIRED';
    end if;
    update public.stock_reservations set expires_at = now() + interval '48 hours' where order_id = p_order and status = 'active';
    update public.online_orders set reserved_until = now() + interval '48 hours' where id = p_order;
  elsif p_status = 'fulfilled' then
    if exists (select 1 from public.online_order_lines ol
                 left join public.stock_reservations sr on sr.order_id = ol.order_id and sr.variant_id = ol.variant_id
                      and sr.status = 'active' and sr.expires_at > now()
                where ol.order_id = p_order and sr.id is null) then raise exception 'ORDER_RESERVATION_EXPIRED'; end if;
    for res in select * from public.stock_reservations where order_id = p_order and status = 'active' for update loop
      insert into public.stock_movements(company_id, location_id, variant_id, kind, quantity_delta, reference_type, reference_id, reason)
      values (ord.company_id, res.location_id, res.variant_id, 'online_sale', -res.quantity, 'online_order', p_order, 'Fulfilled online order');
      update public.stock_reservations set status = 'consumed' where id = res.id;
    end loop;
  end if;

  -- The shipping line follows the order. A cancelled order is not on its way anywhere, and the goods leave the shelf
  -- only when the order is delivered, so 'preparing' is written when preparation starts, not when it is confirmed.
  v_shipping := case p_status
                  when 'preparing' then 'preparing'
                  when 'shipped'   then 'shipped'
                  when 'fulfilled' then 'delivered'
                  when 'cancelled' then 'not_shipped'
                  else ord.shipping_status
                end;

  update public.online_orders set status = p_status, shipping_status = v_shipping where id = p_order;

  insert into public.audit_logs(company_id, actor_id, action, entity, entity_id, before_data, after_data)
  values (ord.company_id, auth.uid(), 'online_order.status_changed', 'online_order', p_order::text,
          jsonb_build_object('status', ord.status, 'shipping_status', ord.shipping_status),
          jsonb_build_object('status', p_status, 'shipping_status', v_shipping));
end $function$;

revoke all on function public.transition_online_order(uuid,text) from public, anon;
grant execute on function public.transition_online_order(uuid,text) to authenticated;
