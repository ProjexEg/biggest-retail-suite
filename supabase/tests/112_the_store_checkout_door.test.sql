-- 112: the store's checkout door - every governorate, and the inputs it must refuse.
--
-- The storefront door answers anon: the phone, the address and the governorate are checked in the browser, but the
-- door itself is what keeps a bad order out. All twenty-seven governorates are walked once, then the refusals: a
-- phone that is not an Egyptian mobile, an order with no items, an unknown variant - and a repeated idempotency key
-- that must return the same order rather than a second one.
insert into public.models(id, company_id, code, name, published, active) values ('00000000-0000-4000-8000-000000000131','10000000-0000-4000-8000-000000000001','QA-G1','موديل محافظات',true,true) on conflict do nothing;
insert into public.variants(id, model_id, company_id, sku, template_version, size, color_code, color_name, price_minor)
  values ('00000000-0000-4000-8000-000000000132','00000000-0000-4000-8000-000000000131','10000000-0000-4000-8000-000000000001','QA-G1-M',1,'M','BLK','أسود', 7000) on conflict do nothing;
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select public.post_stock_intake('30000000-0000-4000-8000-000000000001','QA-IN-12', jsonb_build_array(jsonb_build_object('variantId','00000000-0000-4000-8000-000000000132','quantity',100)), 'تحضير محافظات');
create temp table tg as select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003','QA-TR-12',
  jsonb_build_array(jsonb_build_object('variantId','00000000-0000-4000-8000-000000000132','quantity',60))) as id;
grant select on tg to public;
select public.approve_stock_transfer((select id from tg));
select public.dispatch_stock_transfer((select id from tg));
select public.receive_stock_transfer((select id from tg), jsonb_build_array(jsonb_build_object('variantId','00000000-0000-4000-8000-000000000132','quantity',60)));
select t.logout();

-- Every governorate the store offers must be accepted and stored as given.
create temp table govs(n int, g text);
insert into govs values (1,'القاهرة'),(2,'الجيزة'),(3,'القليوبية'),(4,'الإسكندرية'),(5,'البحيرة'),(6,'مطروح'),(7,'الدقهلية'),(8,'الغربية'),(9,'كفر الشيخ'),(10,'المنوفية'),
 (11,'الشرقية'),(12,'دمياط'),(13,'بورسعيد'),(14,'الإسماعيلية'),(15,'السويس'),(16,'شمال سيناء'),(17,'جنوب سيناء'),(18,'الفيوم'),(19,'بني سويف'),(20,'المنيا'),
 (21,'أسيوط'),(22,'سوهاج'),(23,'قنا'),(24,'الأقصر'),(25,'أسوان'),(26,'البحر الأحمر'),(27,'الوادي الجديد');
grant select on govs to public;
create temp table gres as
select g, (select count(*) from public.create_store_order('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003',
  'عميل ' || g, '0100000' || lpad(n::text, 5, '0'), 'شارع الاختبار ' || g, g,
  '[{"variantId":"00000000-0000-4000-8000-000000000132","quantity":1}]'::jsonb,
  'idem-gov-' || md5(g), 'web', null, null)) as created
from govs;
grant select on gres to public;
select t.ok((select count(*) from gres where created = 1) = 27, 'all twenty-seven governorates are accepted');
select t.logout();
select t.ok((select count(distinct governorate) from public.customers where source = 'online_store' and created_at >= now() - interval '1 hour') = 27, 'each order kept the governorate it was placed with');

-- The inputs the door must refuse. The storefront door answers `anon`, not a signed-in console account.
select t.logout();
select t.fails($$select public.create_store_order('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003','عميل','011','شارع الاختبار','القاهرة','[{"variantId":"00000000-0000-4000-8000-000000000132","quantity":1}]'::jsonb,'idem-bad-phone-1','web',null,null)$$, 'INVALID_CUSTOMER', 'a phone that is not an Egyptian mobile is refused');
select t.fails($$select public.create_store_order('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003','عميل','01012345678','شارع الاختبار','القاهرة','[]'::jsonb,'idem-empty-lines-1','web',null,null)$$, 'INVALID_ITEMS', 'an order with no items is refused');
select t.fails($$select public.create_store_order('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003','عميل','01012345678','شارع الاختبار','القاهرة','[{"variantId":"00000000-0000-4000-8000-000000000000","quantity":1}]'::jsonb,'idem-unknown-variant-1','web',null,null)$$, 'UNKNOWN_VARIANT', 'an unknown variant is refused');
select t.logout();

-- The same idempotency key returns the same order instead of a second one.
create temp table first12 as select * from public.create_store_order('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003',
  'عميل التكرار','01012340099','شارع التكرار 9','القاهرة','[{"variantId":"00000000-0000-4000-8000-000000000132","quantity":1}]'::jsonb,'idem-repeat-12-abcdefgh','web',null,null);
grant select on first12 to public;
create temp table second12 as select * from public.create_store_order('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003',
  'عميل التكرار','01012340099','شارع التكرار 9','القاهرة','[{"variantId":"00000000-0000-4000-8000-000000000132","quantity":1}]'::jsonb,'idem-repeat-12-abcdefgh','web',null,null);
grant select on second12 to public;
select t.ok((select id from first12) = (select id from second12), 'a repeated idempotency key returns the same order, not a second one');
