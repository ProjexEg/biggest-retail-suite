-- 0187: an offer percentage on a product.
--
-- The shop already records the price before a discount (models.compare_at_minor) and the storefront already prints it
-- struck through beside the price being charged. What was missing is a way to put a discount on without doing the
-- arithmetic by hand for the product price and again for every size.
--
-- A discount here is a price change, not a second number beside the price: the function moves the selling price down by
-- the percentage, records the price it moved from in compare_at_minor, and carries every active size with it in
-- proportion. That keeps one price in the system, so the store, the till, the order and the invoice all charge the same
-- number without any of them learning a new rule. p_percent = 0 takes the offer off and puts the price back.

create or replace function public.set_model_discount(p_model uuid, p_percent numeric)
returns table (base_price_minor bigint, compare_at_minor bigint, variants_changed integer)
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid; v_base bigint; v_compare bigint; v_list bigint; v_new bigint; v_before jsonb; n integer := 0;
begin
  v_company := public.current_company_id();
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  if not public.can_edit_storefront_setting(v_company,'catalog') then raise exception 'FORBIDDEN'; end if;
  if p_percent is null or p_percent < 0 or p_percent >= 100 then raise exception 'INVALID_DISCOUNT'; end if;
  select m.base_price_minor, m.compare_at_minor into v_base, v_compare
    from public.models m where m.id = p_model and m.company_id = v_company;
  if not found then raise exception 'MODEL_NOT_FOUND'; end if;
  if coalesce(v_base,0) <= 0 then raise exception 'INVALID_PRODUCT_PRICE'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('sku', sku, 'priceMinor', price_minor)), '[]'::jsonb) into v_before
    from public.variants where model_id = p_model and active;
  if p_percent = 0 then
    -- Nothing to take off: the price goes back to the one it was discounted from.
    if v_compare is null then raise exception 'NO_DISCOUNT'; end if;
    v_list := v_compare;
    v_new := v_list;
  else
    -- A list price already recorded is the one the percentage is taken from, so setting 15% twice on the same product
    -- lands on the same price instead of compounding, and a price the office typed by hand is respected.
    v_list := coalesce(v_compare, v_base);
    v_new := round(v_list * (100 - p_percent) / 100.0);
    if v_new < 1 then raise exception 'INVALID_DISCOUNT'; end if;
  end if;
  update public.models
     set base_price_minor = v_new,
         compare_at_minor = case when p_percent = 0 then null else v_list end
   where id = p_model;
  -- Every active size keeps its distance from the product price: a size that cost more still costs more after the
  -- offer, and the cheapest size stays the price the shop advertises.
  update public.variants
     set price_minor = greatest(1, round(price_minor::numeric * v_new / v_base))
   where model_id = p_model and active and price_minor is not null;
  get diagnostics n = row_count;
  perform public.write_audit(
    case when p_percent = 0 then 'catalog.discount_removed' else 'catalog.discount_set' end,
    'model', p_model::text, v_before,
    jsonb_build_object('percent', p_percent, 'basePriceMinor', v_new,
                       'compareAtMinor', case when p_percent = 0 then null else v_list end, 'variantsChanged', n));
  return query select v_new, (case when p_percent = 0 then null else v_list end)::bigint, n;
end $$;
