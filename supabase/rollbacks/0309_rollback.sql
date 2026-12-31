-- Rollback for 0309.
--
-- The view goes back to reading the movement ledger: the definition of the truth, at the cost of an aggregate per
-- call. The indexes are dropped with it; they cost nothing to keep but they are this file's to remove.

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

grant select on public.inventory_balances to authenticated, service_role;

drop index if exists public.notification_states_notification_idx;
drop index if exists public.notifications_recipient_idx;
drop index if exists public.notifications_branch_idx;
drop index if exists public.models_company_category_idx;
drop index if exists public.variants_model_idx;
