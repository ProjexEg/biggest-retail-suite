-- 0171 changed two things it did not mean to. This is 0171's definition with them put back:
--   1. the fulfil step raised ORDER_RESERVATION_MISSING; every earlier definition (0009 ... 0169) raised
--      ORDER_RESERVATION_EXPIRED, which is the code the orders screen turns into the Arabic sentence and the
--      "إعادة حجز المخزون" button. One code for the whole function again.
--   2. cancelling stopped writing shipping_status='not_shipped' and stopped logging it, so a preparing order
--      cancelled today kept "قيد التحضير" on the shipping line (0141 fixed exactly that).
-- The stock_keeper role check and the preparing -> shipped rule from 0171 are unchanged.
create or replace function public.transition_online_order(p_order uuid,p_status text)
returns void language plpgsql security definer set search_path=public as $$
declare ord public.online_orders%rowtype; res record; role_name public.app_role := public.current_app_role();
begin
  if role_name not in ('super_admin','admin','online_manager','stock_keeper') then raise exception 'FORBIDDEN'; end if;
  select * into ord from public.online_orders where id=p_order and company_id=public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if role_name = 'stock_keeper' and not (ord.status='preparing' and p_status='shipped') then raise exception 'FORBIDDEN'; end if;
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

-- The eleven orders already sitting at preparing are fine; any order cancelled while 0171 was live still carries
-- shipping_status='preparing' on a cancelled row. Put those back in line so the shipping line stops contradicting
-- the status without waiting for a re-save.
update public.online_orders set shipping_status='not_shipped'
 where status='cancelled' and shipping_status<>'not_shipped';
