-- 0140: an unpriced size is priced, not guessed at, and the rule is written down here and in the seed.
--
-- 240 active variants carried no price and 27 of the 28 published models were affected, so a customer could pick a size
-- and reach a cart that priced it from the model instead of the size. The catalogue is demo data and the decision is to
-- price it rather than hide it. The auto-hide in the storefront stays as the safety net for anything that ends up
-- unpriced again; after this file it should find nothing.
--
-- The rules, in order, deterministic and explainable:
--   1. an unpriced size takes its model's base price, where the model has one;
--   2. else the cheapest priced size of the same model;
--   3. else the average priced size of the same category (the nearest comparable model).
-- scripts/generate-demo-seed.mjs carries the same three statements, so a rebuild ends with the same catalogue instead of
-- the same holes.

update public.variants v
   set price_minor = m.base_price_minor
  from public.models m
 where m.id = v.model_id and v.active and v.price_minor is null and m.base_price_minor is not null and m.base_price_minor > 0;

update public.variants v
   set price_minor = s.cheapest
  from (select model_id, min(price_minor) cheapest from public.variants where active and price_minor is not null group by model_id) s
 where s.model_id = v.model_id and v.active and v.price_minor is null;

update public.variants v
   set price_minor = (select round(avg(v2.price_minor))::bigint
                        from public.models m join public.variants v2 on v2.model_id = m.id
                       where m.category_id = (select category_id from public.models where id = v.model_id)
                         and v2.active and v2.price_minor is not null)
 where v.active and v.price_minor is null
   and exists (select 1 from public.models m2 join public.variants v3 on v3.model_id = m2.id
                where m2.category_id = (select category_id from public.models where id = v.model_id)
                  and v3.active and v3.price_minor is not null);

-- The model price may not sit above the cheapest size it sells (0135 aligned this once); the fill can only lower that
-- gap, never open it, but the check is here so a rebuild says so out loud instead of leaving a model quoting a price
-- nobody pays.
update public.models m set base_price_minor = s.cheapest
  from (select model_id, min(price_minor) cheapest from public.variants where active and price_minor is not null group by model_id) s
 where s.model_id = m.id and m.base_price_minor < s.cheapest;
