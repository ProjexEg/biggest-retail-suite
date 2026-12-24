-- SHARED NUMBER: this file and 0061_size_prices.sql both carry 0061. They are applied in filename order, and the
-- ledger records each file by its full name, so 0061_set_variant_price.sql runs first — 0061_size_prices.sql runs the other side of that
-- order. Nothing here depends on the intent of a number; the order is the alphabet. A new migration takes a
-- number nobody has used (see supabase/migrations/README.md).
-- 0061_set_variant_price.sql
-- A price can belong to one SKU (size + colour), not only to a whole size. Same rules as set_size_price:
-- admin only, same company, same audit trail. Passing null returns the SKU to the size price, then to the
-- product price, exactly like set_size_price does.
create or replace function public.set_variant_price(p_variant uuid, p_price_minor bigint)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_company uuid; v_before jsonb; v_model uuid; n integer := 0;
begin
  v_company := public.current_company_id();
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  if not public.can_edit_storefront_setting(v_company,'catalog') then raise exception 'FORBIDDEN'; end if;
  if p_price_minor is not null and (p_price_minor < 0 or p_price_minor > 1000000000) then raise exception 'INVALID_PRICE'; end if;
  select v.model_id into v_model
    from public.variants v join public.models m on m.id = v.model_id
   where v.id = p_variant and m.company_id = v_company;
  if v_model is null then raise exception 'VARIANT_NOT_FOUND'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('sku', sku, 'priceMinor', price_minor)), '[]'::jsonb) into v_before
    from public.variants where id = p_variant;
  update public.variants set price_minor = p_price_minor where id = p_variant;
  get diagnostics n = row_count;
  perform public.write_audit('catalog.variant_price_changed','variant',p_variant::text,v_before,
    jsonb_build_object('priceMinor', p_price_minor));
  return n;
end $function$;
revoke all on function public.set_variant_price(uuid, bigint) from public, anon;
grant execute on function public.set_variant_price(uuid, bigint) to authenticated;
