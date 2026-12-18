-- 0190: the return window is the database's rule, not the screen's.
--
-- The period the office sets (returns.window_days, default 14) was enforced in one place only: post_sale_return, the
-- function behind the admin returns screen. Every other way a return can be created walked past it - the till's queued
-- return arrives as an outbox event and process_branch_outbox inserted the row itself, and return_online_order (the
-- returns on an online order, in the orders drawer) never looked at the sale's date at all. A window that one caller
-- honours and another ignores is not a window.
--
-- So the rule moves to the row: a trigger on public.returns refuses any return whose sale is older than the company's
-- window, whoever writes it - the RPC, the till's event, or anything that comes later. The two existing callers keep
-- their own checks (post_sale_return raises the same code first), and the till keeps its early check so the cashier is
-- told before the paper is queued.
--
-- The window is read for the sale's company, not for whoever is calling: a queued till event arrives with no user
-- session, and reading "the current company" there would silently fall back to the default 14 days instead of the
-- number the office set.

create or replace function public.return_window_days(p_company uuid)
returns integer
language sql stable security definer set search_path = public as $$
  select greatest(0, coalesce(
    (select (v.value #>> '{}')::numeric from public.settings_versions v
      where v.company_id = p_company and v.key = 'returns.window_days' order by v.version desc limit 1),
    (select d.default_value::numeric from public.setting_definitions d
      where d.company_id = p_company and d.key = 'returns.window_days'),
    14)::int);
$$;
revoke all on function public.return_window_days(uuid) from public, anon;
grant execute on function public.return_window_days(uuid) to authenticated;

create or replace function public.returns_respect_the_window()
returns trigger
language plpgsql security definer set search_path = public as $$
declare v_at timestamptz; v_company uuid;
begin
  select s.occurred_at, s.company_id into v_at, v_company from public.sales s where s.id = new.original_sale_id;
  if v_at is null then raise exception 'RETURN_SALE_NOT_FOUND'; end if;
  if v_at < now() - make_interval(days => public.return_window_days(v_company)) then
    raise exception 'RETURN_WINDOW_EXPIRED';
  end if;
  return new;
end $$;
revoke all on function public.returns_respect_the_window() from public, anon, authenticated;

drop trigger if exists returns_respect_the_window on public.returns;
create trigger returns_respect_the_window before insert on public.returns
for each row execute function public.returns_respect_the_window();

-- An online order is returned against the day it reached the customer, not the day it was placed. An order that was
-- shipped and never delivered has no delivery day, and the window has not started: that parcel comes back in transit,
-- which is a cancellation of the delivery, not a return of goods the customer kept.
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
  delivered_at timestamptz;
begin
  if public.current_app_role() not in ('super_admin','admin','online_manager') then raise exception 'FORBIDDEN'; end if;
  select * into ord from public.online_orders where id = p_order and company_id = public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if ord.status not in ('shipped','fulfilled') then raise exception 'INVALID_ORDER_TRANSITION'; end if;
  select max(e.created_at) into delivered_at from public.online_order_events e
   where e.order_id = p_order and e.kind = 'status' and e.to_value = 'fulfilled';
  if delivered_at is not null and delivered_at < now() - make_interval(days => public.return_window_days(ord.company_id)) then
    raise exception 'RETURN_WINDOW_EXPIRED';
  end if;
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
