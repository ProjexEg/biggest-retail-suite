-- 0062: set one price across a range of sizes in one go.
--
-- His refinement: he wants to work either way, one size at a time or a range, e.g. 3XL to 5XL at one price and
-- 6XL to 7XL at another, split however he likes. The per-variant price column from 0061 stays the single source of
-- truth for the store and the order; this function just writes the same price onto every active variant of the
-- chosen sizes. Null clears the sizes and they fall back to the product price again.

create or replace function public.set_size_prices(p_model uuid, p_sizes text[], p_price_minor bigint)
returns integer language plpgsql security definer set search_path = public as $$
declare v_company uuid; v_before jsonb; n integer := 0;
begin
  v_company := public.current_company_id();
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  if not public.can_edit_storefront_setting(v_company,'catalog') then raise exception 'FORBIDDEN'; end if;
  if p_price_minor is not null and (p_price_minor < 0 or p_price_minor > 1000000000) then raise exception 'INVALID_PRICE'; end if;
  if coalesce(array_length(p_sizes,1),0) = 0 then raise exception 'SIZES_REQUIRED'; end if;
  if not exists(select 1 from public.models where id = p_model and company_id = v_company) then raise exception 'MODEL_NOT_FOUND'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('sku', sku, 'size', size, 'priceMinor', price_minor)), '[]'::jsonb) into v_before
    from public.variants where model_id = p_model and size = any(p_sizes) and active;
  update public.variants set price_minor = p_price_minor
   where model_id = p_model and size = any(p_sizes) and active;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'SIZE_NOT_FOUND'; end if;
  perform public.write_audit('catalog.size_prices_changed','model',p_model::text,v_before,
    jsonb_build_object('sizes', p_sizes, 'priceMinor', p_price_minor, 'variants', n));
  return n;
end $$;
revoke all on function public.set_size_prices(uuid,text[],bigint) from public, anon;
grant execute on function public.set_size_prices(uuid,text[],bigint) to authenticated;
