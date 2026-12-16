-- 0101 — the same numbers as inventory_balances, without re-adding the ledger.
--
-- Same columns, same order of rows, same meaning; on_hand comes from the rollup and reserved from the live reservations,
-- which are 122 rows and change constantly. inventory_balances stays in place as the definition of the truth and as the
-- thing this view is checked against.

create or replace view public.stock_balances
with (security_invoker = true) as
select
  r.company_id,
  r.location_id,
  r.variant_id,
  r.on_hand,
  coalesce(res.reserved, 0::bigint) as reserved,
  greatest(0::bigint, r.on_hand - coalesce(res.reserved, 0::bigint)) as available_quantity
from public.stock_rollup r
left join (
  select company_id, location_id, variant_id, sum(quantity) as reserved
    from public.stock_reservations
   where status = 'active' and expires_at > now()
   group by company_id, location_id, variant_id
) res on res.company_id = r.company_id and res.location_id = r.location_id and res.variant_id = r.variant_id;

grant select on public.stock_balances to authenticated;

-- Equality against the view it replaces, over every row and in both directions.
create or replace function public.stock_balances_diff()
returns table (location_id uuid, variant_id uuid, rollup_on_hand bigint, view_on_hand bigint, rollup_available bigint, view_available bigint, kind text)
language sql stable security definer set search_path to 'public' as $$
  select coalesce(s.location_id, b.location_id), coalesce(s.variant_id, b.variant_id),
         s.on_hand, b.on_hand, s.available_quantity, b.available_quantity,
         case when s.location_id is null then 'missing_from_rollup' when b.location_id is null then 'extra_in_rollup' else 'different' end
    from public.stock_balances s
    full join public.inventory_balances b
      on b.location_id = s.location_id and b.variant_id = s.variant_id
   where s.location_id is null or b.location_id is null
      or s.on_hand is distinct from b.on_hand
      or s.reserved is distinct from b.reserved
      or s.available_quantity is distinct from b.available_quantity
$$;
revoke all on function public.stock_balances_diff() from public, anon;
grant execute on function public.stock_balances_diff() to authenticated;
