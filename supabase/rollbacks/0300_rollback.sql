-- Rollback for 0300: the movement-sum view goes back to being inventory_balances, the drift check reads it again,
-- and the unread badge goes back to the join the notifications_visible policy guards.

drop view if exists public.inventory_balances_movements;

create or replace view public.inventory_balances as
 SELECT m.company_id,
    m.location_id,
    m.variant_id,
    m.on_hand,
    COALESCE(r.reserved, 0::bigint) AS reserved,
    GREATEST(0::bigint, m.on_hand - COALESCE(r.reserved, 0::bigint)) AS available_quantity
   FROM ( SELECT stock_movements.company_id,
            stock_movements.location_id,
            stock_movements.variant_id,
            COALESCE(sum(stock_movements.quantity_delta), 0::bigint) AS on_hand
           FROM stock_movements
          GROUP BY stock_movements.company_id, stock_movements.location_id, stock_movements.variant_id) m
     LEFT JOIN ( SELECT stock_reservations.company_id,
            stock_reservations.location_id,
            stock_reservations.variant_id,
            sum(stock_reservations.quantity) AS reserved
           FROM stock_reservations
          WHERE stock_reservations.status = 'active'::text AND stock_reservations.expires_at > now()
          GROUP BY stock_reservations.company_id, stock_reservations.location_id, stock_reservations.variant_id) r ON r.company_id = m.company_id AND r.location_id = m.location_id AND r.variant_id = m.variant_id;

alter view public.inventory_balances set (security_invoker = true);

create or replace function public.stock_balances_diff()
returns TABLE(location_id uuid, variant_id uuid, rollup_on_hand bigint, view_on_hand bigint, rollup_available bigint, view_available bigint, kind text)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce(s.location_id, b.location_id), coalesce(s.variant_id, b.variant_id),
         s.on_hand, b.on_hand, s.available_quantity, b.available_quantity,
         case when s.location_id is null then 'missing_from_rollup' when b.location_id is null then 'extra_in_rollup' else 'different' end
    from public.stock_balances s
    full join public.inventory_balances b
      on b.location_id = s.location_id and b.variant_id = s.variant_id
   where (s.location_id is null or b.location_id is null
      or s.on_hand is distinct from b.on_hand
      or s.reserved is distinct from b.reserved
      or s.available_quantity is distinct from b.available_quantity)
     -- A diagnostic is still a reader: a signed-in person sees their own company's differences, and only the
     -- server key (no account) sees every company.
     and (auth.uid() is null or coalesce(s.company_id, b.company_id) = public.current_company_id())
$function$;

create or replace function public.unread_notification_count()
returns integer
language sql
stable
set search_path to 'public'
as $function$
  select count(*)::int from public.notifications n
   left join public.notification_states s on s.notification_id = n.id and s.user_id = auth.uid()
   where s.read_at is null and s.archived_at is null
$function$;

notify pgrst, 'reload schema';
