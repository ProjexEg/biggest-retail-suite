-- Rollback for 0310: the shop's search compares the raw text again.
-- What it costs: «هودى» stops finding «هودي», and every other fold the customer types by habit.

CREATE OR REPLACE FUNCTION public.store_catalog_page(p_company uuid, p_locations uuid[], p_fit text DEFAULT NULL::text, p_category text DEFAULT NULL::text, p_color text DEFAULT NULL::text, p_q text DEFAULT NULL::text, p_min bigint DEFAULT NULL::bigint, p_max bigint DEFAULT NULL::bigint, p_offers boolean DEFAULT false, p_hide_unavailable boolean DEFAULT false, p_safety numeric DEFAULT 0, p_sort text DEFAULT 'featured'::text, p_new boolean DEFAULT false, p_page integer DEFAULT 1, p_size integer DEFAULT 24)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with sellable as (
    select sb.variant_id, sum(sb.available_quantity) as available
      from public.stock_balances sb
     where sb.company_id = p_company
       and sb.location_id = any (coalesce(p_locations, array[]::uuid[]))
     group by sb.variant_id
  ),
  -- The price the card shows is the cheapest size the customer can actually buy, so the sort and the filter have to
  -- use that same number: sorting on a price the card does not show put a 395 piece above a 380 one.
  priced as (
    select m.id,
           min(coalesce(v.price_minor, m.base_price_minor)) as price_all,
           min(case when (s.available - greatest(0, coalesce(p_safety, 0))) > 0
                    then coalesce(v.price_minor, m.base_price_minor) end) as price_sellable,
           max(m.compare_at_minor) as compare_at_minor
      from public.models m
      join public.variants v on v.model_id = m.id and v.active and v.price_minor is not null
      left join sellable s on s.variant_id = v.id
     where m.company_id = p_company
       and m.active and m.published
       and m.audience = 'men' and m.fit_segment = 'big_tall'
     group by m.id
  ),
  effective as (
    select id,
           case when p_hide_unavailable then coalesce(price_sellable, price_all) else price_all end as price_minor,
           compare_at_minor,
           -- A size a customer can actually buy right now. price_sellable is the cheapest such size, so a model with
           -- none has null here. The default order opens the shop with what it can sell.
           (price_sellable is not null) as has_stock
      from priced
  ),
  candidates as (
    select m.id, m.created_at, m.name, pr.price_minor, pr.has_stock
      from public.models m
      join effective pr on pr.id = m.id
     where (p_fit is null or exists (select 1 from public.variants v where v.model_id = m.id and v.active and upper(btrim(v.size)) = p_fit))
       and (p_category is null or exists (select 1 from public.categories c
                                           where c.id = m.category_id and (c.slug = p_category or c.name = p_category)))
       and (p_color is null or exists (select 1 from public.variants v where v.model_id = m.id and v.active and v.color_name = p_color))
       and (p_min is null or pr.price_minor >= p_min)
       and (p_max is null or pr.price_minor <= p_max)
       and (not p_offers or (pr.compare_at_minor is not null and pr.compare_at_minor > pr.price_minor))
       and (not p_new or m.is_new_arrival)
       and (p_q is null or m.name ilike '%' || p_q || '%' or m.code ilike '%' || p_q || '%'
            or exists (select 1 from public.categories c where c.id = m.category_id and c.name ilike '%' || p_q || '%'))
       and (not p_hide_unavailable or exists (
             select 1
               from public.variants v
               join sellable s on s.variant_id = v.id
              where v.model_id = m.id and v.active and v.price_minor is not null
                and (s.available - greatest(0, coalesce(p_safety, 0))) > 0))
  ),
  ordered as (
    select id, created_at, name, price_minor from candidates
     -- Only the default order changes. A customer who asks for price or name still gets exactly that, and the office's
     -- own ordering is untouched: this is the order the shop opens with, and opening it on pieces that cannot be bought
     -- costs the sale before the customer ever sees the price.
     order by case lower(coalesce(p_sort, 'featured'))
                when 'featured' then (case when has_stock then 0 else 1 end) end asc nulls last,
              case lower(coalesce(p_sort, 'featured'))
                when 'price-low' then price_minor end asc nulls last,
              case lower(coalesce(p_sort, 'featured'))
                when 'price-high' then price_minor end desc nulls last,
              case lower(coalesce(p_sort, 'featured'))
                when 'name' then name end asc nulls last,
              -- 'featured' is the order the shop has always shown: newest first. Pinning the featured pieces to the
              -- top would have changed the front of the grid on the day this shipped.
              created_at desc, id asc
  ),
  page as (
    select id from ordered
     limit greatest(1, least(coalesce(p_size, 24), 60))
    offset greatest(0, (greatest(1, coalesce(p_page, 1)) - 1) * greatest(1, least(coalesce(p_size, 24), 60)))
  ),
  facets as (
    select array(select distinct btrim(v.size) from public.variants v join candidates c on c.id = v.model_id
                  where v.active and nullif(btrim(v.size), '') is not null order by 1) as sizes,
           array(select distinct v.color_name from public.variants v join candidates c on c.id = v.model_id
                  where v.active and nullif(btrim(v.color_name), '') is not null order by 1) as colors
  )
  select jsonb_build_object(
    'total', (select count(*) from candidates),
    'ids', coalesce((select jsonb_agg(id) from (select id from page) z), '[]'::jsonb),
    'sizes', coalesce((select to_jsonb(sizes) from facets), '[]'::jsonb),
    'colors', coalesce((select to_jsonb(colors) from facets), '[]'::jsonb));
$function$;
revoke all on function public.store_catalog_page(uuid, uuid[], text, text, text, text, bigint, bigint, boolean, boolean, numeric, text, boolean, integer, integer) from public;
grant execute on function public.store_catalog_page(uuid, uuid[], text, text, text, text, bigint, bigint, boolean, boolean, numeric, text, boolean, integer, integer) to anon, authenticated, service_role;
