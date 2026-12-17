-- Keep one row per location and variant. A branch and its warehouse can share a branch id;
-- merging their totals before assigning a kind could label warehouse stock as branch stock.
-- Preserve the existing API shape and eligibility rules.
create or replace function public.branch_availability(p_variant uuid default null)
returns table (branch_id uuid, branch_name text, variant_id uuid, available bigint, location_id uuid, location_kind text)
language sql stable security definer set search_path = public as $$
  select coalesce(b.id, l.id) as branch_id,
         coalesce(b.name, l.name) as branch_name,
         m.variant_id,
         greatest(0, sum(m.quantity_delta))::bigint as available,
         l.id as location_id,
         l.kind as location_kind
  from public.stock_movements m
  join public.locations l on l.id = m.location_id
  left join public.branches b on b.id = l.branch_id
  where m.company_id = public.current_company_id()
    and l.active
    and l.kind in ('branch','main_warehouse')
    and (p_variant is null or m.variant_id = p_variant)
    and (l.kind <> 'main_warehouse' or public.current_app_role() in ('super_admin','admin','stock_keeper'))
  group by l.id, l.kind, b.id, b.name, l.name, m.variant_id
  having greatest(0, sum(m.quantity_delta)) > 0;
$$;
revoke all on function public.branch_availability(uuid) from public, anon;
grant execute on function public.branch_availability(uuid) to authenticated;
