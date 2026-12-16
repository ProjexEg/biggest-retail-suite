-- 0135: the model price is brought up to the cheapest size, and stays there on every model save.
--
-- 0134 changed what the shop shows: the card reads the cheapest active variant instead of models.base_price_minor,
-- because the base price sat below every purchasable price on all 45 published models and the grid quoted a number
-- nobody could pay. This closes the data side. 28 active models carried a base price below their cheapest size; their
-- base price is raised to that cheapest size, which is the number the store now shows, so the stored number and the
-- shown number agree. No compare-at price is left below the new base (checked: none of the 28 had one).
--
-- No trigger on variants, on purpose. A trigger refusing any size priced above the model price would refuse every
-- price rise on a live catalogue, because raising the cheapest size is exactly how a shop raises a price. What keeps
-- the two from drifting is that the card no longer reads the model price at all, plus the admin save refusing a model
-- whose base price is below its cheapest size (apps/api, BASE_PRICE_BELOW_VARIANTS). The stored base price is now a
-- fallback for a model with no priced size, not the price a customer is shown.

update public.models m
   set base_price_minor = s.cheapest
  from (select v.model_id, min(v.price_minor) cheapest
          from public.variants v where v.active and v.price_minor is not null group by v.model_id) s
 where s.model_id = m.id and m.base_price_minor < s.cheapest;

-- If a model ever has a compare-at price below the base after this, the "before" price is meaningless: drop it rather
-- than show a strike-through that is lower than the price. Guarded so it only touches rows that would be nonsense.
update public.models set compare_at_minor = null
 where compare_at_minor is not null and compare_at_minor < base_price_minor;
