-- 0071 — returning an order must not invent stock.
--
-- 0070 returned every hold as if the goods had left the shelf, but stock is only deducted when the
-- order is delivered (transition_online_order writes online_sale at 'fulfilled' and consumes the hold).
-- A parcel that comes back after dispatch but before delivery still has an active hold, so 0070 added
-- a unit that was never taken: measured live, a shipped order returned pushed on_hand 14 -> 15.
--
-- This replaces the function: a consumed hold gets its stock back, an active hold is simply released.

create or replace function public.return_online_order(p_order uuid, p_reason text default null)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  ord public.online_orders%rowtype;
  res record;
  came_back int := 0;
  released int := 0;
  handled int := 0;
begin
  if public.current_app_role() not in ('super_admin','admin','online_manager') then raise exception 'FORBIDDEN'; end if;
  select * into ord from public.online_orders where id = p_order and company_id = public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if ord.status not in ('shipped','fulfilled') then raise exception 'INVALID_ORDER_TRANSITION'; end if;
  -- The money moves first, exactly like cancelling a paid order.
  if coalesce(ord.payment_status,'unpaid') <> 'refunded' then raise exception 'REFUND_REQUIRED'; end if;
  for res in select * from public.stock_reservations where order_id = p_order and status in ('consumed','active') for update loop
    if res.status = 'consumed' then
      -- Delivered: the units were deducted, so they come back to the location they left.
      insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
      values (ord.company_id, res.location_id, res.variant_id, 'online_return', res.quantity, 'online_order', p_order, coalesce(nullif(trim(coalesce(p_reason,'')),''), 'Returned online order'));
      update public.stock_reservations set status = 'returned' where id = res.id;
      came_back := came_back + 1;
    else
      -- Shipped but never delivered: the units never left, so only the hold goes away.
      update public.stock_reservations set status = 'cancelled' where id = res.id;
      released := released + 1;
    end if;
    handled := handled + 1;
  end loop;
  if handled = 0 then raise exception 'NO_RESERVATION_TO_RETURN'; end if;
  update public.online_orders set status = 'returned', shipping_status = 'returned' where id = p_order;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values (ord.company_id, auth.uid(), 'online_order.returned', 'online_order', p_order::text,
    jsonb_build_object('status', ord.status, 'shipping_status', ord.shipping_status),
    jsonb_build_object('status','returned','shipping_status','returned','reason',coalesce(p_reason,''),
                       'units_returned_to_stock',came_back,'holds_released',released));
  return 'returned';
end $function$;

revoke execute on function public.return_online_order(uuid, text) from public, anon;
grant execute on function public.return_online_order(uuid, text) to authenticated, service_role;
