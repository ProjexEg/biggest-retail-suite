-- 0046_fast_inventory_balances.sql
-- The stock screen took more than six seconds. The view ran the reservations aggregate
-- TWICE per row as a correlated subquery (once for reserved, once for available_quantity),
-- so every page meant thousands of small scans. Reservations are now aggregated once and
-- joined, with an index behind it. Same columns, same meaning, same security invoker.
create index if not exists stock_reservations_active_idx
  on public.stock_reservations (company_id, location_id, variant_id)
  where status = 'active';

create or replace view public.inventory_balances with (security_invoker = true) as
select m.company_id,
       m.location_id,
       m.variant_id,
       m.on_hand,
       coalesce(r.reserved, 0::bigint) as reserved,
       greatest(0::bigint, m.on_hand - coalesce(r.reserved, 0::bigint)) as available_quantity
  from (
    select company_id, location_id, variant_id, coalesce(sum(quantity_delta), 0::bigint)::bigint as on_hand
      from public.stock_movements
     group by company_id, location_id, variant_id
  ) m
  left join (
    select company_id, location_id, variant_id, sum(quantity)::bigint as reserved
      from public.stock_reservations
     where status = 'active' and expires_at > now()
     group by company_id, location_id, variant_id
  ) r on r.company_id = m.company_id and r.location_id = m.location_id and r.variant_id = m.variant_id;
