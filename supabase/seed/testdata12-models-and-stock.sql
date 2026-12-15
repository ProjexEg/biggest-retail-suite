do $$
declare
  c uuid := '10000000-0000-4000-8000-000000000001';
  cairo uuid := 'd3000000-0000-4000-8000-000000000002';
  alex  uuid := 'd3000000-0000-4000-8000-000000000003';
  tanta uuid := 'd3000000-0000-4000-8000-000000000004';
  spec jsonb := '[
    {"loc":"cairo","model":"قميص كتان صيفي","code":"TESTDATA-12-CAI","cat":"قمصان",
     "variants":[{"size":"2XL","color":"أبيض","hex":"F2F2F2","price":79000,"qty":14},
                 {"size":"3XL","color":"بيج","hex":"D8C9A6","price":82000,"qty":9},
                 {"size":"4XL","color":"كحلي","hex":"1B2A4A","price":86000,"qty":5}]},
    {"loc":"alex","model":"جاكيت جلد خفيف","code":"TESTDATA-12-ALX","cat":"جاكيتات",
     "variants":[{"size":"2XL","color":"أسود","hex":"111111","price":245000,"qty":7},
                 {"size":"3XL","color":"بني","hex":"6B4423","price":255000,"qty":4},
                 {"size":"4XL","color":"أسود","hex":"111111","price":265000,"qty":2}]},
    {"loc":"tanta","model":"بنطلون قماش كلاسيك","code":"TESTDATA-12-TNT","cat":"بنطلونات",
     "variants":[{"size":"2XL","color":"رمادي","hex":"777777","price":98000,"qty":11},
                 {"size":"3XL","color":"أسود","hex":"111111","price":102000,"qty":6},
                 {"size":"4XL","color":"كحلي","hex":"1B2A4A","price":106000,"qty":3}]}
  ]';
  m jsonb; v jsonb; mid uuid; vid uuid; loc uuid; catid uuid; n int := 0;
begin
  for m in select * from jsonb_array_elements(spec) loop
    loc := case m->>'loc' when 'cairo' then cairo when 'alex' then alex else tanta end;
    select id into catid from categories where company_id = c and name = (m->>'cat') limit 1;
    insert into models(company_id, code, name, base_price_minor, category_id, published, active, description)
      values (c, m->>'code', m->>'model', (m->'variants'->0->>'price')::int, catid, false, true, 'بيانات تجريبية TESTDATA-12')
      returning id into mid;
    for v in select * from jsonb_array_elements(m->'variants') loop
      insert into variants(model_id, sku, template_version, size, color_code, color_name, price_minor, active)
        values (mid, (m->>'code')||'-'||(v->>'size'), '1', v->>'size', '#'||(v->>'hex'), v->>'color', (v->>'price')::int, true)
        returning id into vid;
      insert into stock_movements(company_id, location_id, variant_id, kind, quantity_delta, reason)
        values (c, loc, vid, 'intake', (v->>'qty')::int, 'TESTDATA-12 افتتاحي');
      n := n + 1;
    end loop;
  end loop;
  raise notice 'variants seeded: %', n;
end $$;
