-- 76: a piece with no photo reaches the shop, and the rules around it still hold.
--
-- 0242 listed a model only when it had a row in model_images, and the storefront was changed the same day to show such
-- a model with placeholder-product.svg and to mark it «بدون صور» in the console with a line saying it will appear that
-- way. Against the catalogue function that line was false: the model was filtered out before the page existed. 0269
-- removes the image requirement and nothing else, so this asserts both halves - the piece without a photo is on the
-- page, and every other rule (publish, an active variant with a price, filters, paging, and the stock rule when the
-- shop hides what it cannot sell) still decides what is on it.

do $$
declare
  v_company uuid;
  v_branch uuid;
  v_location uuid;
  v_bare uuid := 'dd000000-0000-4000-8000-000000000001';
  v_photo uuid := 'dd000000-0000-4000-8000-000000000002';
  v_bare_variant uuid := 'dd000000-0000-4000-8000-000000000011';
  v_photo_variant uuid := 'dd000000-0000-4000-8000-000000000012';
  v_page jsonb;
begin
  select b.company_id, b.id, l.id into v_company, v_branch, v_location
    from public.locations l
    join public.branches b on b.id = l.branch_id
   where l.kind = 'branch' and l.active and b.active
   order by b.company_id, b.name, l.name
   limit 1;
  perform t.ok(v_branch is not null, 'a live branch with a live location exists to run this on');

  -- Two pieces: one with a photo, one with none at all.
  insert into public.models(id, company_id, code, name, base_price_minor, active, published, audience, fit_segment)
  values (v_bare, v_company, 'T0269BARE', 'قطعة بدون صورة 0269', 50000, true, true, 'men', 'big_tall'),
         (v_photo, v_company, 'T0269PHOTO', 'قطعة بصورة 0269', 60000, true, true, 'men', 'big_tall');
  insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name, price_minor, active)
  values (v_bare_variant, v_bare, 'SKU-0269-BARE', 1, '2XL', 'BK', 'أسود', 50000, true),
         (v_photo_variant, v_photo, 'SKU-0269-PHOTO', 1, '2XL', 'BK', 'أسود', 60000, true);
  insert into public.model_images(id, model_id, storage_key, sort_order)
  values ('dd000000-0000-4000-8000-000000000021', v_photo, 'products/0269.jpg', 0);

  -- The page, narrowed to these two by their own code so the shop's other pieces do not decide the count.
  v_page := public.store_catalog_page(v_company, array[v_location], null, null, null, '0269', null, null,
                                      false, false, 0, 'featured', false, 1, 24);
  perform t.ok((v_page->>'total')::int = 2, 'the page counts the piece without a photo and the piece with one');
  perform t.ok(v_page->'ids' @> to_jsonb(array[v_bare, v_photo]), 'both pieces are on the page');

  -- Paging still counts the whole filtered set and hands back one page of it.
  v_page := public.store_catalog_page(v_company, array[v_location], null, null, null, '0269', null, null,
                                      false, false, 0, 'featured', false, 1, 1);
  perform t.ok((v_page->>'total')::int = 2 and jsonb_array_length(v_page->'ids') = 1,
               'paging keeps the total at two and hands back one piece');

  -- The filters still decide what is on the page: a price floor above the bare piece's price leaves it out.
  v_page := public.store_catalog_page(v_company, array[v_location], null, null, null, '0269', 55000, null,
                                      false, false, 0, 'featured', false, 1, 24);
  perform t.ok((v_page->>'total')::int = 1
               and v_page->'ids' @> to_jsonb(array[v_photo])
               and not (v_page->'ids' @> to_jsonb(array[v_bare])),
               'a price floor still filters, and it filters on the price the card shows');

  -- The size and colour filters still read the variants.
  v_page := public.store_catalog_page(v_company, array[v_location], '2XL', null, 'أسود', '0269', null, null,
                                      false, false, 0, 'featured', false, 1, 24);
  perform t.ok((v_page->>'total')::int = 2, 'a size and colour filter still finds both pieces');

  -- Removing the image rule must not have loosened the stock rule: with the shop hiding what it cannot sell and no
  -- stock at all, neither piece is on the page.
  v_page := public.store_catalog_page(v_company, array[v_location], null, null, null, '0269', null, null,
                                      false, true, 0, 'featured', false, 1, 24);
  perform t.ok((v_page->>'total')::int = 0, 'the stock rule still decides when the shop hides what it cannot sell');
end $$;
