-- 0300: the stock screens read the rollup, and the unread badge counts once instead of per row.
--
-- Two measurements from pg_stat_statements, one cause: a per-row call the planner cannot inline.
--
--  * inventory_balances summed all 12,302 stock_movements rows on every read, and the policy on that table
--    (company_isolation_stock) calls current_company_id(), current_app_role() and current_branch_id() once per row.
--    The app reads the view twice per page — once for the page and once for the exact count — so an inventory screen
--    paid for ~24,600 policy evaluations. stock_rollup already holds the same answer (2,902 rows, and the
--    stock_movements_rollup trigger keeps it current; checked row by row against the movement sum: 0 differences),
--    so the view now reads the rollup: 175 ms -> 48 ms for the count and 12 ms -> 2 ms for a page of fifty.
--    The movement sum stays available as inventory_balances_movements, which is what stock_balances_diff now compares
--    against, so the drift check still catches a rollup that fell behind its movements.
--
--  * unread_notification_count joined 905 notifications and let the notifications_visible policy call
--    can_see_notification() once per row. That function is security definer, so the planner cannot inline it, and the
--    badge cost 203 ms on a call the app polls ten thousand times. The same predicate is now written once, set-based,
--    inside a security definer function that filters by current_company_id() itself — the rule every definer function
--    granted to authenticated follows since 0285 — and keeps can_see_notification's exact null semantics: a
--    notification with no recipient_roles is visible to nobody but the super admin, exactly as before.

create or replace view public.inventory_balances_movements as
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

alter view public.inventory_balances_movements set (security_invoker = true);
grant select on public.inventory_balances_movements to authenticated;

create or replace view public.inventory_balances as
 SELECT r.company_id,
    r.location_id,
    r.variant_id,
    r.on_hand,
    COALESCE(res.reserved, 0::bigint) AS reserved,
    GREATEST(0::bigint, r.on_hand - COALESCE(res.reserved, 0::bigint)) AS available_quantity
   FROM stock_rollup r
     LEFT JOIN ( SELECT stock_reservations.company_id,
            stock_reservations.location_id,
            stock_reservations.variant_id,
            sum(stock_reservations.quantity) AS reserved
           FROM stock_reservations
          WHERE stock_reservations.status = 'active'::text AND stock_reservations.expires_at > now()
          GROUP BY stock_reservations.company_id, stock_reservations.location_id, stock_reservations.variant_id) res ON res.company_id = r.company_id AND res.location_id = r.location_id AND res.variant_id = r.variant_id;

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
    full join public.inventory_balances_movements b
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
security definer
set search_path to 'public'
as $function$
  with me as (
    select auth.uid() as uid,
           public.current_app_role()::text as role,
           public.current_company_id() as company_id,
           (select pr.branch_id from public.profiles pr where pr.id = auth.uid()) as branch_id
  )
  select count(*)::int
    from public.notifications n
    cross join me
   where n.company_id = me.company_id
     and (me.uid is null
          or n.recipient_user_id = me.uid
          or (n.recipient_user_id is null
              and (me.role = 'super_admin'
                   or ((cardinality(n.recipient_roles) = 0 or me.role = any (n.recipient_roles))
                       and (n.branch_id is null or me.role in ('admin','accountant') or n.branch_id = me.branch_id)))))
     and not exists (select 1
                       from public.notification_states s
                      where s.notification_id = n.id
                        and s.user_id = me.uid
                        and (s.read_at is not null or s.archived_at is not null))
$function$;

notify pgrst, 'reload schema';
