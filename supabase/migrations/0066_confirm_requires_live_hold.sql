-- 0066: confirming an order whose timed hold already lapsed must fail, not quietly re-hold sold stock.
--
-- 0060 dropped the expiry test from the confirm guard because every hold was permanent. With the timed policy
-- back, a lapsed hold means the stock was offered for sale again, so confirming that order would take stock that
-- may no longer exist. The guard checks the clock again; the drawer shows the ended hold and offers re-reserve.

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
    -- Under the timed policy a hold can lapse while the order is still pending: the stock went back on sale, so
    -- confirming must not silently take it back. The admin re-reserves (which checks availability) or cancels.
    if not exists(select 1 from public.stock_reservations where order_id=p_order and status='active' and expires_at>now()) then raise exception 'ORDER_RESERVATION_EXPIRED'; end if;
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
