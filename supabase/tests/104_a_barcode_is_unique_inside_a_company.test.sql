-- 104: two companies may carry the same barcode; one company may not carry it twice.
--
-- 0296: variants carried `unique(barcode)` on the whole system (0001), so a shop could not record a manufacturer's EAN
-- that another shop had already typed - and the refusal arrived as a bare unique violation. The rule is now
-- unique(company_id, barcode), with the company denormalised from the model and kept right by a trigger.
select t.logout();

insert into public.companies(id, name) values ('10000000-0000-4000-8000-000000000104', 'شركة ١٠٤');
insert into public.models(id, company_id, code, name) values
  ('00000000-0000-4000-8000-00000000104a', '10000000-0000-4000-8000-000000000001', 'TEST-104-A', 'موديل ١٠٤ أ'),
  ('00000000-0000-4000-8000-00000000104b', '10000000-0000-4000-8000-000000000104', 'TEST-104-B', 'موديل ١٠٤ ب');

-- The same EAN in two companies: both are written.
insert into public.variants(model_id, sku, template_version, size, color_code, color_name, barcode) values
  ('00000000-0000-4000-8000-00000000104a', 'TEST-104-A-1', 1, 'M', 'BLK', 'أسود', '6291041500213');
insert into public.variants(model_id, sku, template_version, size, color_code, color_name, barcode) values
  ('00000000-0000-4000-8000-00000000104b', 'TEST-104-B-1', 1, 'M', 'BLK', 'أسود', '6291041500213');

select t.ok((select count(*) from public.variants where barcode = '6291041500213') = 2,
            'the same barcode is written in two companies');
select t.ok((select company_id from public.variants where sku = 'TEST-104-B-1') = '10000000-0000-4000-8000-000000000104',
            'the trigger put the model''s company on the row');

-- The same barcode twice inside one company: refused.
select t.fails($$insert into public.variants(model_id, sku, template_version, size, color_code, color_name, barcode)
  values ('00000000-0000-4000-8000-00000000104a', 'TEST-104-A-2', 1, 'L', 'BLK', 'أسود', '6291041500213')$$,
  'variants_company_barcode_key', 'the same barcode twice in one company is refused');

-- And a variant with no barcode is not a duplicate of another one with no barcode.
insert into public.variants(model_id, sku, template_version, size, color_code, color_name) values
  ('00000000-0000-4000-8000-00000000104a', 'TEST-104-A-3', 1, 'S', 'BLK', 'أسود'),
  ('00000000-0000-4000-8000-00000000104a', 'TEST-104-A-4', 1, 'XL', 'BLK', 'أسود');
select t.ok((select count(*) from public.variants where model_id = '00000000-0000-4000-8000-00000000104a' and barcode is null) = 2,
            'two variants with no barcode live side by side');
