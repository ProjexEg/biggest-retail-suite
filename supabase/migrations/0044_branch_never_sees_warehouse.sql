-- 0044_branch_never_sees_warehouse.sql
-- A branch sees other branches' availability only. The main warehouse's stock is the stock
-- manager's and the admin's business: a branch must not learn whether the warehouse holds an
-- item, in any screen or API response. When an item is nowhere, the branch asks for it blindly
-- and the request goes to the warehouse (stock manager) and the admin together.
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
    -- the warehouse is visible only to the roles that own it
    and (l.kind <> 'main_warehouse' or public.current_app_role() in ('super_admin','admin','stock_keeper'))
  group by coalesce(b.id, l.id), coalesce(b.name, l.name), m.variant_id
  having greatest(0, sum(m.quantity_delta)) > 0;
$$;
revoke all on function public.branch_availability(uuid) from public, anon;
grant execute on function public.branch_availability(uuid) to authenticated;

-- A branch asking the warehouse for something it cannot see. No quantities are returned or
-- required beyond what the branch wants; the warehouse and the admin are notified by the
-- transfer trigger that already fires on a new transfer.
create or replace function public.request_from_warehouse(p_variant uuid, p_quantity integer default 1)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.current_company_id();
  my_location uuid;
  wh_location uuid;
begin
  if c is null or not public.is_branch_user() then raise exception 'FORBIDDEN'; end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 1000 then raise exception 'INVALID_QUANTITY'; end if;
  select id into my_location from public.locations
   where company_id = c and active and kind = 'branch'
     and branch_id = (select branch_id from public.profiles where id = auth.uid())
   limit 1;
  if my_location is null then raise exception 'BRANCH_LOCATION_MISSING'; end if;
  select id into wh_location from public.locations
   where company_id = c and active and kind = 'main_warehouse' limit 1;
  if wh_location is null then raise exception 'WAREHOUSE_MISSING'; end if;
  return public.create_stock_transfer(wh_location, my_location, null,
    jsonb_build_array(jsonb_build_object('variantId', p_variant, 'quantity', p_quantity)));
end $$;
revoke all on function public.request_from_warehouse(uuid,integer) from public, anon;
grant execute on function public.request_from_warehouse(uuid,integer) to authenticated;
