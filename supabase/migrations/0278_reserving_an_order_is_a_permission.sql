-- 0278: re-reserving an order is the orders.manage permission, not two role names.
--
-- 0032 wrote re_reserve_online_order with `has_permission('orders.manage')`. 0067 rebuilt the same function to relabel
-- lapsed holds and carried a hard role list `('super_admin','admin')` in place of that permission. On a full schema an
-- online manager - who holds orders.manage by default from 0050, and who the console shows the "إعادة حجز المخزون"
-- button to (orders-panel.tsx, canMove) - ran the function and got FORBIDDEN. A custom role holding orders.manage was
-- refused the same way.
--
-- This is 0273's body with that one guard put back: the line is still reserved in twenties, and the super admin and
-- admin paths are unchanged.

create or replace function public.re_reserve_online_order(p_order uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare o public.online_orders%rowtype; ln record; loc uuid; missing text[] := '{}'; n integer := 0; v_left integer; v_take integer;
begin
  -- The guard is the permission, not a list of roles: 0032 wrote it as orders.manage, 0067 replaced it with
  -- ('super_admin','admin') and an online manager holding orders.manage was refused the re-reserve the console shows him.
  if public.current_app_role() is null or not public.has_permission('orders.manage') then raise exception 'FORBIDDEN'; end if;
  select * into o from public.online_orders where id = p_order and company_id = public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if o.status not in ('pending','confirmed') then raise exception 'ORDER_NOT_RESERVABLE'; end if;
  update public.stock_reservations set status = 'expired'
   where order_id = p_order and status = 'active' and expires_at <= now();
  for ln in select ol.variant_id, ol.quantity, v.sku from public.online_order_lines ol join public.variants v on v.id = ol.variant_id where ol.order_id = p_order loop
    if exists (select 1 from public.stock_reservations where order_id = p_order and variant_id = ln.variant_id and status = 'active' and expires_at > now()) then continue; end if;
    select location_id into loc from public.stock_reservations where order_id = p_order and variant_id = ln.variant_id order by created_at desc limit 1;
    if loc is null then select id into loc from public.locations where company_id = o.company_id and kind = 'online' and active limit 1; end if;
    begin
      v_left := ln.quantity;
      while v_left > 0 loop
        v_take := least(v_left, 20);
        perform public.reserve_online_stock(o.company_id, p_order, loc, ln.variant_id, v_take, 120);
        v_left := v_left - v_take;
      end loop;
      n := n + 1;
    exception when others then
      missing := missing || ln.sku;
    end;
  end loop;
  if cardinality(missing) > 0 then raise exception 'ORDER_LINES_UNAVAILABLE: %', array_to_string(missing, ', '); end if;
  perform public.write_audit('online_order.re_reserved', 'online_order', p_order::text, null, jsonb_build_object('lines', n));
  return n;
end $$;
revoke all on function public.re_reserve_online_order(uuid) from public, anon;
grant execute on function public.re_reserve_online_order(uuid) to authenticated;
