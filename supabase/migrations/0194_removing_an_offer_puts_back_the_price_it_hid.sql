-- 0194: removing an offer puts back the price the offer hid, size by size.
--
-- 0187 took the offer off by setting the price back to compare_at_minor, the before-price recorded for display. On a
-- product that was already selling below a recorded before-price that is not where the offer started: M-0002 sold at
-- 480 with 560 recorded as its before-price, a 20% offer took it to 448, and removing the offer set it to 560 - a 17%
-- rise, and the price the shop was actually selling at was gone. The size rows were recomputed from the same wrong
-- number, so all twenty moved with it.
--
-- So the first offer on a product now records what it is taking the price from - the selling price and the before-price
-- the product carried at that moment, on the model and on every active size. Removing the offer puts those back exactly,
-- and a second percentage replaces the first instead of compounding on top of it.

alter table public.models add column if not exists discount_from_price_minor bigint;
alter table public.models add column if not exists discount_from_compare_minor bigint;
alter table public.variants add column if not exists discount_from_price_minor bigint;

comment on column public.models.discount_from_price_minor is 'The price this product was selling at when the current offer was applied. Null when no offer is active.';
comment on column public.models.discount_from_compare_minor is 'The before-price the product carried when the current offer was applied, so removing the offer restores it (including null).';
comment on column public.variants.discount_from_price_minor is 'This size''s price when the current offer was applied, so removing the offer restores it exactly instead of recomputing it.';

create or replace function public.set_model_discount(p_model uuid, p_percent numeric)
returns table (base_price_minor bigint, compare_at_minor bigint, variants_changed integer)
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid; v_base bigint; v_compare bigint; v_from_price bigint; v_from_compare bigint;
  v_list bigint; v_new bigint; v_compare_after bigint; v_before jsonb; n integer := 0;
begin
  v_company := public.current_company_id();
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  if not public.can_edit_storefront_setting(v_company,'catalog') then raise exception 'FORBIDDEN'; end if;
  if p_percent is null or p_percent < 0 or p_percent >= 100 then raise exception 'INVALID_DISCOUNT'; end if;
  select m.base_price_minor, m.compare_at_minor, m.discount_from_price_minor, m.discount_from_compare_minor
    into v_base, v_compare, v_from_price, v_from_compare
    from public.models m where m.id = p_model and m.company_id = v_company;
  if not found then raise exception 'MODEL_NOT_FOUND'; end if;
  if coalesce(v_base,0) <= 0 then raise exception 'INVALID_PRODUCT_PRICE'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('sku', sku, 'priceMinor', price_minor)), '[]'::jsonb) into v_before
    from public.variants where model_id = p_model and active;

  if p_percent = 0 then
    if v_from_price is null then raise exception 'NO_DISCOUNT'; end if;
    v_new := v_from_price;
    v_compare_after := v_from_compare;
    update public.models
       set base_price_minor = v_from_price,
           compare_at_minor = v_from_compare,
           discount_from_price_minor = null,
           discount_from_compare_minor = null
     where id = p_model;
    update public.variants
       set price_minor = discount_from_price_minor,
           discount_from_price_minor = null
     where model_id = p_model and active and discount_from_price_minor is not null;
    get diagnostics n = row_count;
  else
    if v_from_price is null then
      v_from_price := v_base;
      v_from_compare := v_compare;
      update public.variants
         set discount_from_price_minor = price_minor
       where model_id = p_model and active and price_minor is not null;
    end if;
    v_list := coalesce(v_compare, v_from_price);
    v_new := round(v_from_price * (100 - p_percent) / 100.0);
    if v_new < 1 then raise exception 'INVALID_DISCOUNT'; end if;
    v_compare_after := v_list;
    update public.models
       set base_price_minor = v_new,
           compare_at_minor = v_list,
           discount_from_price_minor = v_from_price,
           discount_from_compare_minor = v_from_compare
     where id = p_model;
    update public.variants
       set price_minor = greatest(1, round(discount_from_price_minor::numeric * v_new / v_from_price))
     where model_id = p_model and active and discount_from_price_minor is not null;
    get diagnostics n = row_count;
  end if;

  perform public.write_audit(
    case when p_percent = 0 then 'catalog.discount_removed' else 'catalog.discount_set' end,
    'model', p_model::text, v_before,
    jsonb_build_object('percent', p_percent, 'basePriceMinor', v_new, 'compareAtMinor', v_compare_after,
                       'restoredFromMinor', case when p_percent = 0 then v_from_price else v_from_price end,
                       'variantsChanged', n));
  return query select v_new, v_compare_after, n;
end $$;

revoke all on function public.set_model_discount(uuid, numeric) from public, anon;
grant execute on function public.set_model_discount(uuid, numeric) to authenticated;
