-- 0067: a lapsed hold is relabelled before it is replaced.
--
-- When a timed hold runs out and the admin re-reserves, the old row stayed 'active' with a past expiry. Nothing
-- counted it, but a reader saw two active holds for one line. Re-reserving now marks the lapsed rows expired first,
-- so the reservation list shows one live hold and the history of the one that ran out.

create or replace function public.re_reserve_online_order(p_order uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare o public.online_orders%rowtype; ln record; loc uuid; missing text[] := '{}'; n integer := 0;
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
revoke all on function public.re_reserve_online_order(uuid) from public, anon;
grant execute on function public.re_reserve_online_order(uuid) to authenticated;
