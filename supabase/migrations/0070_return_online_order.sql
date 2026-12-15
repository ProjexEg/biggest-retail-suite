-- 0070 — a shipped online order that comes back.
--
-- Until now a parcel that returned after dispatch had nowhere to go: the order could only move
-- forward to delivered, and the stock stayed deducted. This adds the one missing move, and it
-- follows the rule the cancel path already enforces: the refund has to be recorded before the
-- goods are taken back, so a returned order never leaves money and stock out of step.

create or replace function public.return_online_order(p_order uuid, p_reason text default null)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  ord public.online_orders%rowtype;
  res record;
  moved int := 0;
begin
  if public.current_app_role() not in ('super_admin','admin','online_manager') then raise exception 'FORBIDDEN'; end if;
  select * into ord from public.online_orders where id = p_order and company_id = public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if ord.status not in ('shipped','fulfilled') then raise exception 'INVALID_ORDER_TRANSITION'; end if;
  -- The money moves first, exactly like cancelling a paid order.
  if coalesce(ord.payment_status,'unpaid') <> 'refunded' then raise exception 'REFUND_REQUIRED'; end if;
  for res in select * from public.stock_reservations where order_id = p_order and status in ('consumed','active') for update loop
    insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
    values (ord.company_id, res.location_id, res.variant_id, 'online_return', res.quantity, 'online_order', p_order, coalesce(nullif(trim(coalesce(p_reason,'')),''), 'Returned online order'));
    update public.stock_reservations set status = 'returned' where id = res.id;
    moved := moved + 1;
  end loop;
  if moved = 0 then raise exception 'NO_RESERVATION_TO_RETURN'; end if;
  update public.online_orders set status = 'returned', shipping_status = 'returned' where id = p_order;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values (ord.company_id, auth.uid(), 'online_order.returned', 'online_order', p_order::text,
    jsonb_build_object('status', ord.status, 'shipping_status', ord.shipping_status),
    jsonb_build_object('status','returned','shipping_status','returned','reason',coalesce(p_reason,'')));
  return 'returned';
end $function$;

revoke execute on function public.return_online_order(uuid, text) from public, anon;
grant execute on function public.return_online_order(uuid, text) to authenticated, service_role;
