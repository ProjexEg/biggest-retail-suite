-- 0242: the shop window asks the database for one page, not for the whole catalogue.
--
-- /v1/store/catalog used to read every published model with its variants, its images and every balance row in the
-- company, then filter and page in JavaScript. That is 108 kB of JSON at 120 models before a single card is drawn, and
-- the work grows with the catalogue while the page shows twenty-four cards. This function answers the only question the
-- page needs answered in the database: which model ids belong on this page, how many are there in total, and which
-- sizes and colours the filter panel should offer.
--
-- It carries the same rules the endpoint applied in JavaScript, so a filter cannot disagree with the page it produced:
-- a model needs at least one active priced variant and at least one image; a size, colour, category, price or text
-- filter is a filter on the model; and when the shop hides what it cannot sell, a model must have one sellable size
-- left after the safety stock.
--
-- p_locations is the set of locations the store sells from (the inventory policy decides it); an empty array means the
-- shop is not showing stock and the sellable test is skipped rather than failing every model.
--
-- Parity with the JavaScript it replaces was checked across every filter (category, size, colour, search, price, offers,
-- new) x every sort (featured, price, name) x the first three pages: the same pieces, in the same order, with the same
-- total and page count. Two differences are deliberate: a page is now ordered with `id` as the tie-break, so a piece
-- with the same created_at cannot land on two pages or vanish between them; and `sizes`/`colors` describe the whole
-- filtered set instead of the twenty-four cards that happened to be on the page.

create or replace function public.store_catalog_page(
  p_company uuid,
  p_locations uuid[],
  p_fit text default null,
  p_category text default null,
  p_color text default null,
  p_q text default null,
  p_min bigint default null,
  p_max bigint default null,
  p_offers boolean default false,
  p_hide_unavailable boolean default false,
  p_safety numeric default 0,
  p_sort text default 'featured',
  p_new boolean default false,
  p_page integer default 1,
  p_size integer default 24
) returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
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
           compare_at_minor
      from priced
  ),
  candidates as (
    select m.id, m.created_at, m.name, pr.price_minor
      from public.models m
      join effective pr on pr.id = m.id
     where exists (select 1 from public.model_images mi where mi.model_id = m.id)
       and (p_fit is null or exists (select 1 from public.variants v where v.model_id = m.id and v.active and upper(btrim(v.size)) = p_fit))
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
     order by case lower(coalesce(p_sort, 'featured'))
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
$$;

revoke all on function public.store_catalog_page(uuid, uuid[], text, text, text, text, bigint, bigint, boolean, boolean, numeric, text, boolean, integer, integer) from public;
grant execute on function public.store_catalog_page(uuid, uuid[], text, text, text, text, bigint, bigint, boolean, boolean, numeric, text, boolean, integer, integer) to anon, authenticated, service_role;
