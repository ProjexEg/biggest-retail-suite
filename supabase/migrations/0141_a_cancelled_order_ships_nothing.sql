-- 0141: a cancelled order stops claiming a shipment stage.
--
-- transition_online_order wrote the new status and nothing else, so an order cancelled while it read «قيد التجهيز»
-- kept shipping_status='preparing' on the row: the orders list, the drawer and the export all showed a cancelled
-- order that was still being prepared. Cancelling now writes status='cancelled' and shipping_status='not_shipped'
-- in the same statement, and says so in the audit row. Nothing else about the transition changes.

create or replace function public.transition_online_order(p_order uuid,p_status text)
returns void language plpgsql security definer set search_path=public as $$
declare ord public.online_orders%rowtype; res record; branch_location uuid;
begin
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  select * into ord from public.online_orders where id=p_order and company_id=public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if not ((ord.status='pending' and p_status in ('confirmed','cancelled')) or
          (ord.status='confirmed' and p_status in ('preparing','cancelled')) or
          (ord.status='preparing' and p_status in ('shipped','cancelled')) or
          (ord.status='shipped' and p_status='fulfilled')) then raise exception 'INVALID_ORDER_TRANSITION'; end if;
  if p_status='cancelled' then
    update public.stock_reservations set status='cancelled' where order_id=p_order and status='active';
  elsif p_status='confirmed' then
    if not exists(select 1 from public.stock_reservations where order_id=p_order and status='active' and expires_at>now()) then raise exception 'ORDER_RESERVATION_EXPIRED'; end if;
    update public.stock_reservations set expires_at=now()+interval '48 hours' where order_id=p_order and status='active';
    update public.online_orders set reserved_until=now()+interval '48 hours' where id=p_order;
  elsif p_status='fulfilled' then
    if exists(select 1 from public.online_order_lines ol left join public.stock_reservations sr on sr.order_id=ol.order_id and sr.variant_id=ol.variant_id and sr.status='active' and sr.expires_at>now() where ol.order_id=p_order and sr.id is null) then raise exception 'ORDER_RESERVATION_EXPIRED'; end if;
    for res in select * from public.stock_reservations where order_id=p_order and status='active' for update loop
      insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
      values(ord.company_id,res.location_id,res.variant_id,'online_sale',-res.quantity,'online_order',p_order,'Fulfilled online order');
      update public.stock_reservations set status='consumed' where id=res.id;
    end loop;
  end if;
  if p_status='cancelled' then
    update public.online_orders set status=p_status, shipping_status='not_shipped' where id=p_order;
  else
    update public.online_orders set status=p_status where id=p_order;
  end if;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(ord.company_id,auth.uid(),'online_order.status_changed','online_order',p_order::text,
         jsonb_build_object('status',ord.status,'shipping_status',ord.shipping_status),
         jsonb_build_object('status',p_status,'shipping_status',case when p_status='cancelled' then 'not_shipped' else ord.shipping_status end));
end $$;
revoke all on function public.transition_online_order(uuid,text) from public,anon;
grant execute on function public.transition_online_order(uuid,text) to authenticated;
