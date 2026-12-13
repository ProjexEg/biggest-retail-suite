-- 0041_availability_includes_warehouse.sql
-- A branch checking "where can I get this item from" was only shown other branches, and only
-- when they held stock. Most stock sits in the central warehouse, so the panel looked empty for
-- the items that matter most. Availability now includes the main warehouse, and every row carries
-- the exact location id so the request action does not depend on a separate locations lookup
-- (which a branch account cannot fully read).
drop function if exists public.branch_availability(uuid);
create or replace function public.branch_availability(p_variant uuid default null)
returns table (branch_id uuid, branch_name text, variant_id uuid, available bigint, location_id uuid, location_kind text)
language sql stable security definer set search_path = public as $$
  select coalesce(b.id, l.id) as branch_id,
         coalesce(b.name, l.name) as branch_name,
         m.variant_id,
         greatest(0, sum(m.quantity_delta))::bigint as available,
         (array_agg(l.id order by l.id))[1] as location_id,
         (array_agg(l.kind::text order by l.id))[1] as location_kind
  from public.stock_movements m
  join public.locations l on l.id = m.location_id
  left join public.branches b on b.id = l.branch_id
  where m.company_id = public.current_company_id()
    and l.active
    and l.kind in ('branch','main_warehouse')
    and (p_variant is null or m.variant_id = p_variant)
  group by coalesce(b.id, l.id), coalesce(b.name, l.name), m.variant_id
  having greatest(0, sum(m.quantity_delta)) > 0;
$$;
revoke all on function public.branch_availability(uuid) from public, anon;
grant execute on function public.branch_availability(uuid) to authenticated;
