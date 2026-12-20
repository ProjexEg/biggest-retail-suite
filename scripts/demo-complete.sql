-- =====================================================================================================
-- COMPLETION PASS (appended automatically to supabase/seed/demo.sql by scripts/generate-demo-seed.mjs)
-- Goal: no empty screen and no empty cell in any admin module. Every step runs in its own block, so one
-- failing step prints a NOTICE ("SEED_COMPLETE step ... skipped") instead of aborting the whole seed.
-- Runs as the demo super admin so the real RPCs (transfers, returns, quotas, ...) behave like production.
-- =====================================================================================================
select set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000001', false),
       set_config('request.jwt.claims', '{"sub":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}', false);

-- 1) Storefront content: UPSERT every group (migration 0017 pre-creates EMPTY rows, so "do nothing" left them empty).
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; sa constant uuid := 'd1000000-0000-4000-8000-000000000001'; begin
  insert into public.storefront_settings(company_id, setting_key, value, published, version, created_by, updated_by) values
   (c, 'brand', '{"name":"BIGGEST","tagline":"ملابس رجالي بمقاسات كبيرة","description":"متجر متخصص في الملابس الرجالي للمقاسات الكبيرة: راحة في القصّة وخامات تتحمل الاستخدام اليومي. ","aboutTitle":"BIGGEST — ملابس رجالي بمقاسات كبيرة","aboutIntro":"نصنع ونختار قطعًا مفصّلة خصيصًا للمقاسات الكبيرة من 3XL إلى 7XL وبناطيل من 44 إلى 54.","brandStory":"بدأت BIGGEST لأن الرجل صاحب المقاس الكبير كان يجد اختيارات قليلة وقصّات لا تناسبه. اليوم نقدم تشكيلة كاملة بتفاصيل واضحة لكل مقاس.","mission":"أن يجد كل رجل مقاسه الحقيقي بأسلوب أنيق وسعر عادل.","logoUrl":"/brand/logo-black.png","country":"مصر","currency":"EGP"}'::jsonb, true, 1, sa, sa),
   (c, 'homepage', '{"announcement":"شحن لكل المحافظات — الدفع عند الاستلام متاح","heroEyebrow":"BIG & TALL MENSWEAR","heroTitle":"مقاسك الحقيقي. أسلوبك الكامل.","heroDescription":"من 3XL إلى 7XL وبناطيل من 44 إلى 54 بتفاصيل مقاس وتوفر واضحة لكل قطعة.","heroImageUrl":"/demo-media/m0024-1.svg","featuredTitle":"الأكثر طلبًا","newArrivalsTitle":"وصل حديثًا","trustLine":"مقاسات كبيرة · تفاصيل واضحة · خدمة عملاء محلية","promiseOneTitle":"توصيل لكل المحافظات","promiseOneText":"شحن خلال 2-4 أيام عمل مع تتبع الطلب","promiseTwoTitle":"دليل المقاسات","promiseTwoText":"قارن قياسات القطعة قبل الاختيار","promiseThreeTitle":"توفر واضح","promiseThreeText":"المقاس واللون المتاح يظهر قبل الطلب","featureTitle":"المقاس المناسب جزء من الأناقة","featureDescription":"قصّات مريحة عند الصدر والكتف والخصر مصممة للمقاسات الكبيرة.","newsletterTitle":"ابقَ على اطلاع","newsletterDescription":"تواصل معنا على واتساب لمعرفة أحدث الموديلات والعروض."}'::jsonb, true, 1, sa, sa),
   (c, 'contact', '{"phone":"+201000000001","whatsapp":"+201000000001","email":"info@biggest.test","facebookUrl":"https://www.facebook.com/","instagramUrl":"https://www.instagram.com/","tiktokUrl":"https://www.tiktok.com/","youtubeUrl":"https://www.youtube.com/","mapsUrl":"https://maps.google.com/"}'::jsonb, true, 1, sa, sa),
   (c, 'policies', '{"shipping":"الشحن لجميع المحافظات خلال 2 إلى 4 أيام عمل. مصاريف الشحن تظهر قبل تأكيد الطلب.","exchange":"الاستبدال خلال 14 يومًا من الاستلام بشرط أن تكون القطعة بحالتها الأصلية ومعها الفاتورة.","returns":"الاسترجاع خلال 14 يومًا للقطع غير المستخدمة، ويُرد المبلغ بنفس وسيلة الدفع خلال 5 أيام عمل.","payment":"الدفع عند الاستلام، أو بالبطاقة في الفروع.","lastUpdated":"2026-12-01"}'::jsonb, true, 1, sa, sa),
   (c, 'seo', '{"siteTitle":"BIGGEST | ملابس رجالي مقاسات كبيرة","description":"تسوق ملابس رجالي بمقاسات كبيرة من BIGGEST: تيشيرتات وبولو وقمصان وجينز وجاكيتات من 3XL إلى 7XL مع توفر واضح لكل مقاس.","ogImageUrl":"/demo-media/m0001-1.svg","twitterHandle":"@biggest_demo"}'::jsonb, true, 1, sa, sa),
   (c, 'size_guide', '{"unit":"cm","note":"القياسات تقريبية للقطعة مفرودة وقد تختلف 1-2 سم. ","sizes":["3XL","4XL","5XL","6XL","7XL"],"rows":[{"size":"3XL","chest":128,"waist":120,"length":78,"shoulder":52},{"size":"4XL","chest":134,"waist":126,"length":80,"shoulder":54},{"size":"5XL","chest":140,"waist":132,"length":82,"shoulder":56},{"size":"6XL","chest":146,"waist":138,"length":84,"shoulder":58},{"size":"7XL","chest":152,"waist":144,"length":86,"shoulder":60}]}'::jsonb, true, 1, sa, sa),
   (c, 'navigation', '{"links":[{"label":"الرئيسية","href":"/"},{"label":"كل المنتجات","href":"/shop"},{"label":"وصل حديثًا","href":"/new-arrivals"},{"label":"المجموعات","href":"/collections"},{"label":"دليل المقاسات","href":"/size-guide"},{"label":"من نحن","href":"/about"}],"footerLinks":[{"label":"كل المنتجات","href":"/shop","group":"shop"},{"label":"وصل حديثًا","href":"/new-arrivals","group":"shop"},{"label":"تواصل معنا","href":"/contact","group":"service"},{"label":"دليل المقاسات","href":"/size-guide","group":"service"},{"label":"من نحن","href":"/about","group":"brand"}]}'::jsonb, true, 1, sa, sa),
   (c, 'branches', '{"showBranches":true,"intro":"زوروا BIGGEST في أقرب فرع إليكم. ","items":[{"code":"DCAI","visible":true,"imageUrl":"/demo-media/branch-dcai.svg","address":"12 شارع التحرير، وسط البلد، القاهرة","phone":"+201000000002","whatsappNumber":"+201000000002","mapsUrl":"https://maps.google.com/?q=Cairo","openingHours":{"saturday":"10:00-22:00","sunday":"10:00-22:00","monday":"10:00-22:00","tuesday":"10:00-22:00","wednesday":"10:00-22:00","thursday":"10:00-22:00","friday":"14:00-22:00"}},{"code":"DALX","visible":true,"imageUrl":"/demo-media/branch-dalx.svg","address":"45 شارع سعد زغلول، محطة الرمل، الإسكندرية","phone":"+201000000003","whatsappNumber":"+201000000003","mapsUrl":"https://maps.google.com/?q=Alexandria","openingHours":{"saturday":"10:00-22:00","sunday":"10:00-22:00","monday":"10:00-22:00","tuesday":"10:00-22:00","wednesday":"10:00-22:00","thursday":"10:00-22:00","friday":"14:00-22:00"}},{"code":"DTNT","visible":true,"imageUrl":"/demo-media/branch-dtnt.svg","address":"8 شارع البحر، وسط البلد، طنطا","phone":"+201000000004","whatsappNumber":"+201000000004","mapsUrl":"https://maps.google.com/?q=Tanta","openingHours":{"saturday":"10:00-22:00","sunday":"10:00-22:00","monday":"10:00-22:00","tuesday":"10:00-22:00","wednesday":"10:00-22:00","thursday":"10:00-22:00","friday":"14:00-22:00"}}]}'::jsonb, true, 1, sa, sa),
   (c, 'theme', '{"accent":"#b58a63","ink":"#171916","paper":"#fbfaf7","dark":"#191c18","themeColor":"#191c18"}'::jsonb, true, 1, sa, sa),
   (c, 'marketing', '{"metaPixelId":"000000000000000","googleSiteVerification":"demo-verification-token"}'::jsonb, true, 1, sa, sa)
  on conflict (company_id, setting_key) do update
    set value = excluded.value, published = true, version = public.storefront_settings.version + 1, updated_by = excluded.updated_by, updated_at = now();
exception when others then raise notice 'SEED_COMPLETE step storefront skipped: %', sqlerrm;
end $$;

-- 2) Catalog completeness: barcodes (EAN-13 with check digit), category covers, product sources, code aliases.
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; begin
  with n as (
    select v.id, row_number() over (order by v.sku, v.id) as rn
    from public.variants v join public.models m on m.id = v.model_id
    where m.company_id = c and v.barcode is null),
  b as (select id, '622' || lpad(rn::text, 9, '0') as base from n)
  update public.variants v set barcode = b.base || (((10 - ((
      substr(b.base,1,1)::int + substr(b.base,3,1)::int + substr(b.base,5,1)::int + substr(b.base,7,1)::int + substr(b.base,9,1)::int + substr(b.base,11,1)::int
      + 3 * (substr(b.base,2,1)::int + substr(b.base,4,1)::int + substr(b.base,6,1)::int + substr(b.base,8,1)::int + substr(b.base,10,1)::int + substr(b.base,12,1)::int)
    ) % 10)) % 10))::text
  from b where v.id = b.id;
exception when others then raise notice 'SEED_COMPLETE step barcodes skipped: %', sqlerrm;
end $$;

do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; sa constant uuid := 'd1000000-0000-4000-8000-000000000001'; begin
  update public.categories cat set cover_image_url = (
      select mi.storage_key from public.model_images mi join public.models m on m.id = mi.model_id
      where m.category_id = cat.id order by m.code, mi.sort_order limit 1)
  where cat.company_id = c and cat.cover_image_url is null;

  insert into public.product_sources(company_id, model_id, source_url, source_host, source_title, rights_basis, rights_note, rights_confirmed_by, images_mode, raw)
  select c, m.id, 'https://biggest.example/products/' || m.slug, 'biggest.example', m.name, 'own_product', 'منتج مملوك للعلامة', sa, 'copied_to_storage',
         jsonb_build_object('source', 'demo', 'importedBy', 'seed')
  from public.models m where m.company_id = c and m.slug is not null
  on conflict (model_id) do nothing;
exception when others then raise notice 'SEED_COMPLETE step categories/product_sources skipped: %', sqlerrm;
end $$;

do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; begin
  insert into public.code_value_aliases(template_id, value_key, value_code, label, color_hex, active, used)
  select t.id, 'color', v.color_code, v.color_name,
         case v.color_name when 'أسود' then '#1d1d1f' when 'كحلي' then '#1d2b4f' when 'رمادي' then '#8a8d91' when 'أبيض' then '#f1efe9' when 'زيتي' then '#4b5a3c'
           when 'بيج' then '#cdb99a' when 'أزرق' then '#3a6ea5' when 'بورجندي' then '#6b1f2a' when 'جينز غامق' then '#2b3b58' when 'جينز فاتح' then '#6f8db3' else '#888888' end,
         true, true
  from (select distinct vr.color_code, vr.color_name from public.variants vr join public.models m on m.id = vr.model_id where m.company_id = c) v
  cross join (select id from public.code_templates where company_id = c and active order by version desc limit 1) t
  on conflict (template_id, value_key, value_code) do nothing;
  insert into public.code_value_aliases(template_id, value_key, value_code, label, color_hex, active, used)
  select t.id, 'size', s.size, 'مقاس ' || s.size, '#cccccc', true, true
  from (select distinct vr.size from public.variants vr join public.models m on m.id = vr.model_id where m.company_id = c) s
  cross join (select id from public.code_templates where company_id = c and active order by version desc limit 1) t
  on conflict (template_id, value_key, value_code) do nothing;
exception when others then raise notice 'SEED_COMPLETE step code aliases skipped: %', sqlerrm;
end $$;

-- 3) More stock intakes (spread over the last ~55 days) and stock adjustments.
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; loc record; n int := 0; k int; lines jsonb; begin
  for loc in select id, kind from public.locations where company_id = c order by kind, id loop
    for k in 1..2 loop
      n := n + 1;
      select jsonb_agg(jsonb_build_object('variantId', x.id, 'quantity', (case when loc.kind = 'main_warehouse' then 10 + floor(random() * 20) else 2 + floor(random() * 5) end)::int))
        into lines
        from (select vr.id from public.variants vr join public.models m on m.id = vr.model_id where m.company_id = c order by random() limit (case when loc.kind = 'main_warehouse' then 70 else 30 end)) x;
      continue when lines is null;
      perform public.post_stock_intake(loc.id, 'IN-B' || n, lines, 'استلام شحنة');
    end loop;
  end loop;
exception when others then raise notice 'SEED_COMPLETE step intakes skipped: %', sqlerrm;
end $$;
do $$ begin
  update public.stock_intakes set created_at = now() - make_interval(days => (abs(hashtext(id::text)) % 55) + 1, hours => abs(hashtext(document_no)) % 10)
   where document_no like 'IN-%';
exception when others then raise notice 'SEED_COMPLETE step intake dates skipped: %', sqlerrm;
end $$;

do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; loc record; n int := 0; k int; lines jsonb;
  reasons text[] := array['جرد دوري - تسوية فروقات', 'قطع تالفة أثناء التخزين', 'عينات تصوير للمتجر', 'تصحيح خطأ عد سابق'];
begin
  for loc in select id from public.locations where company_id = c and kind in ('branch', 'main_warehouse') order by id loop
    for k in 1..2 loop
      n := n + 1;
      select jsonb_agg(jsonb_build_object('variantId', x.variant_id, 'quantityDelta', x.delta)) into lines
        from (select bal.variant_id, (case when random() < 0.35 then 3 else -1 end) as delta
              from public.inventory_balances bal where bal.location_id = loc.id and bal.on_hand >= 3 order by random() limit 4) x;
      continue when lines is null;
      perform public.post_stock_adjustment(loc.id, 'ADJ-' || n, reasons[1 + n % 4], lines);
    end loop;
  end loop;
exception when others then raise notice 'SEED_COMPLETE step adjustments skipped: %', sqlerrm;
end $$;

-- 4) Transfers in every state (draft / approved / in transit / received) from the warehouse to each branch.
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; wh constant uuid := '30000000-0000-4000-8000-000000000001';
  b record; st int; tid uuid; lines jsonb; n int := 1;
begin
  for b in select id as loc_id from public.locations where company_id = c and kind = 'branch' order by name loop
    for st in 1..4 loop
      select jsonb_agg(jsonb_build_object('variantId', x.variant_id, 'quantity', 2)) into lines
        from (select bal.variant_id from public.inventory_balances bal where bal.location_id = wh and bal.available_quantity >= 8 order by random() limit 6) x;
      continue when lines is null;
      n := n + 1;
      tid := public.create_stock_transfer(wh, b.loc_id, 'TR-' || n, lines);
      if st >= 2 then perform public.approve_stock_transfer(tid); end if;
      if st >= 3 then perform public.dispatch_stock_transfer(tid); end if;
      if st = 4 then
        perform public.receive_stock_transfer(tid, (select jsonb_agg(jsonb_build_object('variantId', variant_id, 'quantity', quantity_sent)) from public.transfer_lines where transfer_id = tid));
      end if;
    end loop;
  end loop;
exception when others then raise notice 'SEED_COMPLETE step transfers skipped: %', sqlerrm;
end $$;
do $$ begin
  update public.transfers set created_at = now() - make_interval(days => abs(hashtext(id::text)) % 40, hours => abs(hashtext(document_no)) % 12) where document_no like 'TR-%';
exception when others then raise notice 'SEED_COMPLETE step transfer dates skipped: %', sqlerrm;
end $$;

-- 5) Returns (45) with their refund movements in the branch cashbox.
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; sa constant uuid := 'd1000000-0000-4000-8000-000000000001';
  s record; n int := 0; rid uuid; v uuid;
  reasons text[] := array['مقاس غير مناسب', 'عيب تصنيع', 'تغيير رأي العميل', 'لون مختلف عن المتوقع'];
begin
  for s in select sa2.id, sa2.branch_id, sa2.occurred_at from (
             select s2.id, s2.branch_id, s2.occurred_at, row_number() over (partition by s2.branch_id order by s2.occurred_at desc) as rn
             from public.sales s2
             where s2.company_id = c and s2.status = 'posted' and s2.occurred_at < now() - interval '1 day'
               and exists (select 1 from public.sale_lines sl where sl.sale_id = s2.id)) sa2
           where sa2.rn % 6 = 3 and sa2.rn <= 90 order by sa2.occurred_at loop
    select variant_id into v from public.sale_lines where sale_id = s.id order by id limit 1;
    n := n + 1;
    rid := public.post_sale_return(s.id, 'RT-' || lpad(n::text, 4, '0'), reasons[1 + n % 4], jsonb_build_array(jsonb_build_object('variantId', v, 'quantity', 1)));
    update public.returns set created_at = least(now(), s.occurred_at + make_interval(days => 1 + n % 4)) where id = rid;
  end loop;
  insert into public.cashbox_movements(cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason, created_at)
  select (select cb.id from public.cashboxes cb where cb.branch_id = r.branch_id and cb.company_id = c order by cb.name limit 1),
         'refund', sum(rl.refund_minor), 'return', r.id, sa, 'استرداد مرتجع ' || r.document_no, r.created_at
  from public.returns r join public.return_lines rl on rl.return_id = r.id
  where r.document_no like 'RT-%'
  group by r.id, r.branch_id, r.document_no, r.created_at;
exception when others then raise notice 'SEED_COMPLETE step returns skipped: %', sqlerrm;
end $$;

-- 6) 54 more online orders (varied sources, campaigns, governorates, repeat customers) in every status, spread over 45 days.
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; online constant uuid := '30000000-0000-4000-8000-000000000003';
  i int; ni int; ord_id uuid; items jsonb;
  names text[] := array['محمد','أحمد','محمود','مصطفى','عمر','يوسف','كريم','حسن','إبراهيم','خالد','طارق','هشام'];
  lasts text[] := array['السيد','عبد الله','فتحي','النجار','الشريف','منصور','عثمان','الجمال'];
  govs text[] := array['القاهرة','الجيزة','الإسكندرية','الغربية','الدقهلية','الشرقية','المنوفية','القليوبية','البحيرة','أسيوط','سوهاج','المنيا'];
  srcs text[] := array['facebook_ads','instagram_ads','tiktok_ads','whatsapp','organic','google_search'];
  camps text[] := array['eid-sale','big-size-launch','winter-drop','retarget-cart','brand-awareness','black-friday'];
begin
  for i in 1..54 loop
    ni := 1 + floor(random() * 3)::int;
    select jsonb_agg(jsonb_build_object('variantId', x.id, 'quantity', 1)) into items
      from (select vr.id from public.variants vr join public.models m on m.id = vr.model_id
            join public.inventory_balances bal on bal.variant_id = vr.id and bal.location_id = online
            where m.company_id = c and bal.available_quantity > 2 order by random() limit ni) x;
    exit when items is null;
    select o.id into ord_id from public.create_store_order(c, online, names[1 + i % 12] || ' ' || lasts[1 + i % 8] || '',
      '010111' || lpad((i % 30 + 1)::text, 5, '0'), 'شارع ' || i || '، ' || govs[1 + i % 12], govs[1 + i % 12],
      items, 'demo-order-extra-' || lpad(i::text, 4, '0'), srcs[1 + i % 6], camps[1 + (i / 2) % 6], null::jsonb) o;
    if i % 6 = 2 then perform public.transition_online_order(ord_id, 'confirmed');
    elsif i % 6 = 3 then perform public.transition_online_order(ord_id, 'confirmed'); perform public.transition_online_order(ord_id, 'preparing');
    elsif i % 6 = 4 then perform public.transition_online_order(ord_id, 'confirmed'); perform public.transition_online_order(ord_id, 'preparing'); perform public.transition_online_order(ord_id, 'shipped');
    elsif i % 6 = 5 then perform public.transition_online_order(ord_id, 'confirmed'); perform public.transition_online_order(ord_id, 'preparing'); perform public.transition_online_order(ord_id, 'shipped'); perform public.transition_online_order(ord_id, 'fulfilled');
    elsif i % 6 = 0 then perform public.transition_online_order(ord_id, 'cancelled');
    end if;
    update public.online_orders set created_at = now() - make_interval(days => i % 45, hours => i % 20) where id = ord_id;
  end loop;
exception when others then raise notice 'SEED_COMPLETE step orders skipped: %', sqlerrm;
end $$;

-- 7) Customers: notes, tags and aliases so no column is blank.
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; begin
  update public.customers set
    notes = (array['عميل دائم يفضل الألوان الداكنة','يفضل الدفع عند الاستلام','طلب مقاس خاص مرة سابقة','اشترى من فرعين مختلفين','يتابعنا على فيسبوك','يفضل التوصيل مساءً'])[1 + abs(hashtext(id::text)) % 6],
    tags = case abs(hashtext(id::text)) % 5 when 0 then array['vip','big-size'] when 1 then array['wholesale-interest'] when 2 then array['online'] else array['walk-in'] end,
    address = coalesce(address, 'شارع 1، القاهرة'), governorate = coalesce(governorate, 'القاهرة'), source = coalesce(source, 'demo')
  where company_id = c and notes is null;
  insert into public.customer_phone_aliases(customer_id, phone_normalized)
  select id, '0155' || substr(phone_normalized, 5) from public.customers where company_id = c order by id limit 15
  on conflict do nothing;
exception when others then raise notice 'SEED_COMPLETE step customers skipped: %', sqlerrm;
end $$;

-- 8) Cash shifts (one closed shift per branch per day for 45 days) + cashbox ledger.
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; sa constant uuid := 'd1000000-0000-4000-8000-000000000001';
  b record; d int; cashier uuid; opened timestamptz; closed timestamptz; opening bigint; cash_sales bigint; expected bigint; actual bigint; sid uuid;
begin
  for b in select br.id, br.code, (select cb.id from public.cashboxes cb where cb.branch_id = br.id and cb.company_id = c order by cb.name limit 1) as cb
           from public.branches br where br.company_id = c and br.code in ('DCAI','DALX','DTNT') loop
    insert into public.cashbox_movements(cashbox_id, kind, amount_minor, created_by, reason, created_at)
      values (b.cb, 'opening', 20000000, sa, 'رصيد افتتاحي للخزينة', now() - interval '61 days');
    for d in 1..45 loop
      select p.id into cashier from public.profiles p where p.branch_id = b.id and p.role = 'cashier' and p.active order by md5(p.id::text || d::text) limit 1;
      continue when cashier is null;
      opened := ((((now() at time zone 'Africa/Cairo')::date - d)::timestamp) + time '09:55') at time zone 'Africa/Cairo';
      closed := opened + interval '12 hours 10 minutes';
      opening := 150000 + (d % 4) * 50000;
      select coalesce(sum(sp.amount_minor), 0) into cash_sales
        from public.sale_payments sp join public.sales s on s.id = sp.sale_id
        where s.branch_id = b.id and s.device_id = 'POS-' || b.code and s.occurred_at >= opened and s.occurred_at <= closed and sp.method = 'cash';
      expected := opening + cash_sales;
      actual := expected + (case when d % 7 = 0 then -2500 when d % 11 = 0 then 1500 else 0 end);
      insert into public.cash_shifts(branch_id, device_id, cashier_id, opened_at, closed_at, opening_cash_minor, expected_cash_minor, actual_cash_minor, variance_minor, z_report_key)
        values (b.id, 'POS-' || b.code, cashier, opened, closed, opening, expected, actual, actual - expected,
                'z-reports/' || b.code || '/' || to_char(opened at time zone 'Africa/Cairo', 'YYYY-MM-DD') || '.pdf')
        returning id into sid;
      if cash_sales > 0 then
        insert into public.cashbox_movements(cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason, created_at)
          values (b.cb, 'sale', cash_sales, 'cash_shift', sid, cashier, 'مبيعات نقدية للوردية', closed);
      end if;
    end loop;
  end loop;
exception when others then raise notice 'SEED_COMPLETE step shifts skipped: %', sqlerrm;
end $$;

-- 9) Finance: expenses for every branch + company level (all with receipts), cashbox ledger entries.
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; sa constant uuid := 'd1000000-0000-4000-8000-000000000001';
  b record; d int; eid uuid; amt bigint; ts timestamptz;
  cat text[] := array['إيجار','كهرباء','مياه','نظافة','شحن وتوصيل','إعلانات فيسبوك','صيانة','مرتبات إضافية','مستلزمات تغليف','إنترنت واتصالات'];
begin
  update public.expenses set document_key = coalesce(document_key, 'expenses/demo/legacy-' || substr(id::text, 1, 8) || '.pdf'), created_by = coalesce(created_by, sa) where company_id = c;
  for b in select br.id, br.code, (select cb.id from public.cashboxes cb where cb.branch_id = br.id and cb.company_id = c order by cb.name limit 1) as cb,
                  (select p.id from public.profiles p where p.branch_id = br.id and p.role = 'branch' order by p.id limit 1) as mgr
           from public.branches br where br.company_id = c and br.code in ('DCAI','DALX','DTNT') loop
    for d in 1..20 loop
      amt := (300 + ((d * 137 + length(b.code) * 91) % 2200)) * 100;
      ts := now() - make_interval(days => (d * 3) % 58 + 1, hours => d % 9);
      insert into public.expenses(company_id, branch_id, cashbox_id, category, amount_minor, description, document_key, created_by, created_at)
        values (c, b.id, b.cb, cat[1 + d % 10], amt, 'مصروف ' || cat[1 + d % 10] || ' - فرع ' || b.code || ' رقم ' || d,
                'expenses/demo/' || b.code || '-' || lpad(d::text, 3, '0') || '.pdf', coalesce(b.mgr, sa), ts)
        returning id into eid;
      insert into public.cashbox_movements(cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason, created_at)
        values (b.cb, 'expense', amt, 'expense', eid, coalesce(b.mgr, sa), 'مصروف ' || cat[1 + d % 10], ts);
    end loop;
  end loop;
  for d in 1..12 loop
    insert into public.expenses(company_id, branch_id, cashbox_id, category, amount_minor, description, document_key, created_by, created_at)
      values (c, null, (select id from public.cashboxes where company_id = c and name = 'الخزينة الرئيسية' limit 1), cat[1 + d % 10], (1500 + d * 350) * 100, 'مصروف إداري على مستوى الشركة رقم ' || d, 'expenses/demo/HQ-' || lpad(d::text, 3, '0') || '.pdf', sa, now() - make_interval(days => (d * 5) % 58 + 1));
  end loop;
  insert into public.cashbox_movements(cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason, created_at)
  select e.cashbox_id, 'expense', e.amount_minor, 'expense', e.id, sa, coalesce(e.description, e.category), e.created_at
  from public.expenses e
  where e.company_id = c and e.cashbox_id is not null
    and not exists (select 1 from public.cashbox_movements m where m.reference_type = 'expense' and m.reference_id = e.id);
  insert into public.cashbox_movements(cashbox_id, kind, amount_minor, reference_type, created_by, reason, created_at)
  select cb.id, 'income', 350000 + n * 50000, 'manual', sa, 'إيراد متنوع (بيع كراتين وخردة)', now() - make_interval(days => n * 9)
  from public.cashboxes cb cross join generate_series(1, 3) n where cb.company_id = c;
exception when others then raise notice 'SEED_COMPLETE step finance skipped: %', sqlerrm;
end $$;

-- 10) Offline quotas for every branch (real RPC), partially consumed.
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; b record; lines jsonb; begin
  for b in select br.id, loc.id as loc_id from public.branches br join public.locations loc on loc.branch_id = br.id and loc.kind = 'branch' where br.company_id = c and br.active loop
    select jsonb_agg(jsonb_build_object('variantId', x.variant_id, 'quantity', 2)) into lines
      from (select bal.variant_id from public.inventory_balances bal where bal.location_id = b.loc_id and bal.available_quantity >= 4 order by random() limit 25) x;
    continue when lines is null;
    perform public.provision_branch_offline_quota(b.id, lines, now() + interval '14 days');
  end loop;
  update public.branch_offline_quotas set consumed = least(allocated, abs(hashtext(id::text)) % 3) where branch_id in (select id from public.branches where company_id = c);
exception when others then raise notice 'SEED_COMPLETE step quotas skipped: %', sqlerrm;
end $$;

-- 11) Attendance: approved leave / holidays, then close last month.
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; e record; d int; n int := 0; kind text;
  prev date := (date_trunc('month', ((now() at time zone 'Africa/Cairo')::date - interval '1 month')))::date;
begin
  for e in select id from public.profiles where company_id = c and role in ('cashier','branch','stock_keeper') and active order by id loop
    n := n + 1;
    for d in 1..3 loop
      kind := case when (n + d) % 2 = 0 then 'excused_leave' else 'holiday' end;
      begin
        perform public.mark_absence(e.id, ((now() at time zone 'Africa/Cairo')::date - (n * 2 + d * 7)), kind, case when kind = 'holiday' then 'إجازة رسمية' else 'إجازة مرضية بتقرير طبي' end);
      exception when others then null;
      end;
    end loop;
  end loop;
  begin
    perform public.close_attendance_month(extract(year from prev)::int, extract(month from prev)::int);
  exception when others then raise notice 'SEED_COMPLETE close month skipped: %', sqlerrm;
  end;
exception when others then raise notice 'SEED_COMPLETE step attendance skipped: %', sqlerrm;
end $$;

-- 12) Permission requests in every status, settings history, storefront edit grants.
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; sa constant uuid := 'd1000000-0000-4000-8000-000000000001';
  keys text[]; reqs uuid[]; i int; s text; created timestamptz;
  st text[] := array['pending','approved','used','expired','rejected'];
  reasons text[] := array['تعديل سعر موديل قبل العرض','تسوية جرد بعد مراجعة المخزن','تغيير بيانات موظف','تعديل إعدادات المتجر الإلكتروني','تسجيل جهاز نقطة بيع جديد','تغيير سياسة مخزون المتجر'];
begin
  select array_agg(action_key order by action_key) into keys from public.sensitive_actions where company_id = c;
  select array_agg(id order by id) into reqs from public.profiles where company_id = c and role in ('admin','branch','accountant','stock_keeper') and active;
  if keys is null or reqs is null then return; end if;
  for i in 1..30 loop
    s := st[1 + i % 5];
    created := case when s in ('pending','approved') then now() - make_interval(mins => 5 + i * 7) else now() - make_interval(days => 1 + i % 25, hours => i % 7) end;
    insert into public.permission_grants(company_id, permission, scope, requested_by, approved_by, status, remaining_uses, expires_at, reason, created_at)
    values (c, keys[1 + i % array_length(keys, 1)], case when i % 3 = 0 then 'branch' else 'company' end, reqs[1 + i % array_length(reqs, 1)],
            case when s = 'pending' then null else sa end, s,
            case s when 'pending' then 1 when 'approved' then 1 when 'expired' then 1 else 0 end,
            case s when 'pending' then null when 'approved' then created + interval '6 hours' when 'rejected' then created else created + interval '30 minutes' end,
            reasons[1 + i % 6] || ' (طلب رقم ' || i || ')', created);
  end loop;
exception when others then raise notice 'SEED_COMPLETE step permissions skipped: %', sqlerrm;
end $$;

do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; sa constant uuid := 'd1000000-0000-4000-8000-000000000001'; begin
  insert into public.settings_versions(company_id, key, value, version, change_level, created_by, created_at)
  select c, d.key, d.default_value, 1, coalesce(sx.level, 'free'), sa, now() - interval '40 days'
  from public.setting_definitions d left join public.sensitive_actions sx on sx.company_id = d.company_id and sx.action_key = 'settings.' || d.key
  where d.company_id = c on conflict do nothing;
  insert into public.settings_versions(company_id, key, value, version, change_level, created_by, created_at)
  select c, d.key,
         case when d.value_type = 'number' and jsonb_typeof(d.default_value) = 'number'
              then to_jsonb(least(coalesce(d.max_value, (d.default_value #>> '{}')::numeric + 1), greatest(coalesce(d.min_value, (d.default_value #>> '{}')::numeric), (d.default_value #>> '{}')::numeric + 1)))
              else d.default_value end,
         2, coalesce(sx.level, 'free'), sa, now() - interval '12 days'
  from public.setting_definitions d left join public.sensitive_actions sx on sx.company_id = d.company_id and sx.action_key = 'settings.' || d.key
  where d.company_id = c on conflict do nothing;

  insert into public.storefront_edit_grants(company_id, profile_id, setting_key, granted_by, expires_at, revoked_at, created_at)
  select c, p.id, (array['brand','homepage','contact','policies','seo','size_guide','navigation','branches'])[1 + (p.rn + g) % 8], sa,
         case when (p.rn + g) % 4 = 0 then now() - interval '2 days' else now() + interval '20 hours' end,
         case when (p.rn + g) % 4 = 3 then now() - interval '1 hour' else null end, now() - interval '3 hours'
  from (select id, row_number() over (order by id) as rn from public.profiles where company_id = c and role in ('admin','branch','accountant')) p
  cross join generate_series(1, 2) g
  on conflict do nothing;
exception when others then raise notice 'SEED_COMPLETE step settings/grants skipped: %', sqlerrm;
end $$;

-- 13) Devices, backups, usage, snapshots, invoice templates, print logs, ETA receipts.
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; begin
  insert into public.sync_devices(id, company_id, branch_id, last_cursor, last_seen_at, active, token_hash)
  select d.id, c, d.branch_id, 1000 + abs(hashtext(d.id)) % 9000, now() - make_interval(mins => abs(hashtext(d.id)) % 90), d.active,
         encode(sha256(convert_to('demo-token-' || d.id, 'UTF8')), 'hex')
  from (select 'POS-' || br.code as id, br.id as branch_id, true as active from public.branches br where br.company_id = c and br.code in ('DCAI','DALX','DTNT')
        union all select 'POS2-' || br.code, br.id, true from public.branches br where br.company_id = c and br.code in ('DCAI','DALX','DTNT')
        union all select 'OLDPC-DCAI', br.id, false from public.branches br where br.company_id = c and br.code = 'DCAI'
        union all select 'WAREHOUSE-1', null::uuid, true) d
  on conflict (id) do nothing;
exception when others then raise notice 'SEED_COMPLETE step devices skipped: %', sqlerrm;
end $$;

do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; begin
  insert into public.backup_runs(started_at, finished_at, status, backup_path, bytes, error, verified_restore_at)
  select (date_trunc('day', now()) - make_interval(days => g)) + interval '3 hours',
         (date_trunc('day', now()) - make_interval(days => g)) + interval '3 hours' + make_interval(mins => 4 + g % 6),
         case when g in (9, 21) then 'failed' else 'success' end,
         'backups/biggest/' || to_char(now() - make_interval(days => g), 'YYYY-MM-DD') || '.dump',
         case when g in (9, 21) then 0 else 180000000 + (30 - g) * 1500000 end,
         case when g in (9, 21) then 'انقطع الاتصال بالتخزين السحابي أثناء الرفع - أعيدت المحاولة تلقائيًا' else null end,
         case when g in (9, 21) then null else (date_trunc('day', now()) - make_interval(days => g)) + interval '5 hours' end
  from generate_series(1, 30) g;
  insert into public.service_usage_daily(company_id, service, usage_date, requests, storage_bytes, egress_bytes)
  select c, s.service, ((now() at time zone 'Africa/Cairo')::date - g), 800 + abs(hashtext(s.service || g::text)) % 4000, 250000000 + g * 1200000, 40000000 + abs(hashtext(g::text || s.service)) % 90000000
  from generate_series(0, 59) g cross join (values ('worker_requests'), ('r2_storage'), ('supabase_db'), ('supabase_auth')) s(service)
  on conflict do nothing;
  insert into public.store_catalog_snapshots(company_id, version, object_key, created_at)
  select c, g, 'catalog/snapshot-v' || g || '.json', now() - make_interval(days => (9 - g) * 3) from generate_series(1, 8) g
  on conflict do nothing;
exception when others then raise notice 'SEED_COMPLETE step backups/usage skipped: %', sqlerrm;
end $$;

do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; sa constant uuid := 'd1000000-0000-4000-8000-000000000001'; tpl uuid;
  layout jsonb := '{"header":{"title":"BIGGEST","subtitle":"ملابس رجالي بمقاسات كبيرة","showLogo":true},"fields":["invoice_no","date","cashier","customer"],"footer":{"text":"شكرًا لزيارتكم - الاستبدال خلال 14 يومًا بالفاتورة","showQr":true}}'::jsonb;
begin
  insert into public.invoice_templates(company_id, branch_id, name, paper_width_mm, layout, version, active, created_by)
    values (c, null, 'قالب فاتورة 80 مم - الافتراضي', 80, layout, 1, true, sa) returning id into tpl;
  insert into public.invoice_templates(company_id, branch_id, name, paper_width_mm, layout, version, active, created_by)
    select c, br.id, 'قالب فاتورة 58 مم - ' || br.name, 58, layout, 1, false, sa from public.branches br where br.company_id = c and br.code in ('DCAI','DALX','DTNT');
  insert into public.invoice_print_logs(sale_id, template_id, device_id, copy_number, printed_at, status)
  select s.id, tpl, s.device_id, 1 + ((abs(hashtext(s.id::text)) % 10 = 0))::int, s.occurred_at + interval '40 seconds',
         case when abs(hashtext(s.id::text)) % 25 = 0 then 'failed' else 'printed' end
  from (select id, device_id, occurred_at from public.sales where company_id = c order by occurred_at desc limit 200) s;
  insert into public.eta_receipts(sale_id, eta_uuid, submission_status, qr_payload, submitted_at, response, created_at)
  select s.id, encode(sha256(convert_to(s.id::text, 'UTF8')), 'hex'),
         case when abs(hashtext(s.id::text)) % 20 = 0 then 'rejected' else 'submitted' end,
         'https://invoicing.eta.gov.eg/receipts/search/' || encode(sha256(convert_to(s.id::text, 'UTF8')), 'hex'),
         s.occurred_at + interval '2 minutes',
         case when abs(hashtext(s.id::text)) % 20 = 0 then '{"status":"Invalid","errors":["رقم تسجيل ضريبي غير صالح"]}'::jsonb else '{"status":"Valid","message":"تم قبول الإيصال "}'::jsonb end,
         s.occurred_at + interval '90 seconds'
  from (select id, occurred_at from public.sales where company_id = c order by occurred_at desc limit 150) s;
exception when others then raise notice 'SEED_COMPLETE step invoices/eta skipped: %', sqlerrm;
end $$;

-- 14) Audit trail filler (120 rows across staff, actions and 58 days) so the audit screen is never thin.
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; begin
  with staff as (select id, branch_id, row_number() over (order by id) as rn from public.profiles where company_id = c),
       cnt as (select count(*)::int as n from staff),
       acts as (select * from (values (0,'login.success','session'),(1,'model.updated','model'),(2,'price.changed','model'),(3,'stock.adjusted','stock_adjustment'),(4,'transfer.dispatched','transfer'),
                                      (5,'order.confirmed','online_order'),(6,'customer.updated','customer'),(7,'staff.updated','profile'),(8,'setting.changed','setting'),(9,'expense.created','expense')) a(k, action, entity))
  insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, request_id, before_data, after_data, created_at)
  select c, s.id, s.branch_id, a.action, a.entity, 'INV-' || lpad(g::text, 4, '0'), 'req-' || substr(md5(g::text), 1, 12),
         jsonb_build_object('status', 'before', 'n', g), jsonb_build_object('status', 'after', 'n', g, 'note', 'تعديل حالة'),
         now() - make_interval(days => g % 58, hours => g % 23, mins => g % 59)
  from generate_series(1, 120) g cross join cnt
  join staff s on s.rn = 1 + g % cnt.n
  join acts a on a.k = g % 10;
exception when others then raise notice 'SEED_COMPLETE step audit skipped: %', sqlerrm;
end $$;

-- Payment states for the demo online orders (set as the database owner, i.e. outside any browser session).
do $$ declare c constant uuid := '10000000-0000-4000-8000-000000000001'; begin
  update public.online_orders set payment_status = 'paid', payment_method = 'instapay', payment_reference = 'PAY-' || order_no, payment_verified_at = now()
   where company_id = c and status in ('shipped','fulfilled');
  update public.online_orders set payment_status = 'awaiting_verification', payment_method = 'instapay'
   where company_id = c and status in ('confirmed','preparing') and payment_status = 'unpaid';
end $$;
