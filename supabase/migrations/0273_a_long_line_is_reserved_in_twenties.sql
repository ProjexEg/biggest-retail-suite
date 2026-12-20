-- 0273: re-reserving an order line longer than twenty is not "unavailable".
--
-- create_store_order accepts a line of up to 150 of one variant (0227, line 145). reserve_online_stock refuses any
-- quantity above 20 in one call (0226, line 15). re_reserve_online_order (0067) hands the whole line quantity to that
-- function, so an order for 25 of one variant that lapses its hold could never be re-reserved: the call raised
-- INVALID_QUANTITY, the per-line handler caught it, and the admin was told ORDER_LINES_UNAVAILABLE for stock that was
-- on the shelf.
--
-- The cap stays where it is - a single call still may not take more than twenty - and the line is reserved in
-- twenties instead. Each call re-reads the availability, so a line that cannot be covered in full still fails, and the
-- raise at the end rolls the whole re-reservation back as before. Nothing else in the function changes.

create or replace function public.re_reserve_online_order(p_order uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare o public.online_orders%rowtype; ln record; loc uuid; missing text[] := '{}'; n integer := 0; v_left integer; v_take integer;
begin
  if public.current_app_role() is null or public.current_app_role()::text not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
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
