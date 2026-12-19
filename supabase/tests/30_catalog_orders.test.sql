-- Catalog, stock intake, transfers, online-store orders and reservations.
select t.logout();
insert into public.categories(id, company_id, name, slug) values ('c0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','تيشيرتات','tshirts');
create temp table m(model uuid, v1 uuid, v2 uuid);
grant select on m to public;
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((public.create_model_with_variants('TS-0001','تيشيرت قطن',45000,'وصف','c0000000-0000-4000-8000-000000000001',
  '[{"size":"3XL","colorName":"أسود"},{"size":"4XL","colorName":"أسود"}]'::jsonb)->>'variantCount')::int = 2, 'admin creates model with variants (free catalog group)');
select t.fails($$select public.create_model_with_variants('TS-0001','مكرر',45000,'','c0000000-0000-4000-8000-000000000001','[{"size":"3XL","colorName":"أسود"}]'::jsonb)$$, 'duplicate', 'duplicate model code rejected');
select t.logout();
insert into m select (select id from public.models where code='TS-0001'), (select id from public.variants where sku='0001-01-3XL'), (select id from public.variants where sku='0001-01-4XL');
select t.ok((select count(*) from public.variants where sku like '0001-01-%') = 2, 'SKUs follow the code template');

-- Intake into the main warehouse, transfer to the online location.
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select public.post_stock_intake('30000000-0000-4000-8000-000000000001', 'IN-1', jsonb_build_array(jsonb_build_object('variantId',(select v1 from m),'quantity',10)), 'test');
select t.fails($$select public.post_stock_intake('30000000-0000-4000-8000-000000000001','IN-2','[{"variantId":"00000000-0000-0000-0000-000000000000","quantity":1}]'::jsonb,'x')$$, 'INVALID_VARIANT', 'unknown variant rejected');
create temp table tr(id uuid);
grant select on tr to public;
insert into tr select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003','TR-1', jsonb_build_array(jsonb_build_object('variantId',(select v1 from m),'quantity',4)));
select public.approve_stock_transfer((select id from tr));
select public.dispatch_stock_transfer((select id from tr));
select t.ok(public.receive_stock_transfer((select id from tr), jsonb_build_array(jsonb_build_object('variantId',(select v1 from m),'quantity',3))) = 'partially_received', 'partial receive');
select t.fails($$select public.receive_stock_transfer((select id from tr), jsonb_build_array(jsonb_build_object('variantId',(select v1 from m),'quantity',2)))$$, 'INVALID_RECEIVED_QUANTITY', 'cannot receive more than sent');
select t.ok(public.receive_stock_transfer((select id from tr), jsonb_build_array(jsonb_build_object('variantId',(select v1 from m),'quantity',1))) = 'completed', 'transfer completes');
select t.logout();
select t.ok((select on_hand from public.inventory_balances where variant_id=(select v1 from m) and location_id='30000000-0000-4000-8000-000000000001') = 6, 'warehouse balance 6');
select t.ok((select on_hand from public.inventory_balances where variant_id=(select v1 from m) and location_id='30000000-0000-4000-8000-000000000003') = 4, 'online balance 4');

-- Online orders honour safety stock and never oversell.
-- Specify the full current RPC signature; earlier overloads also supply defaults.
update public.inventory_policy set mode = 4, included_locations = array['30000000-0000-4000-8000-000000000003']::uuid[], safety_stock = 1 where company_id='10000000-0000-4000-8000-000000000001';
select t.fails(format($$select * from public.create_store_order('10000000-0000-4000-8000-000000000001', null, 'عميل', '01000000001', 'عنوان تفصيلي', 'القاهرة', '[{"variantId":"%s","quantity":4}]'::jsonb, 'idem-key-0000000001', 'direct', null::text, null::jsonb)$$, (select v1 from m)), 'INSUFFICIENT_STOCK', 'order above available-minus-safety is rejected');
create temp table o(id uuid);
grant select on o to public;
insert into o select id from public.create_store_order('10000000-0000-4000-8000-000000000001', null, 'عميل', '01000000001', 'عنوان تفصيلي', 'القاهرة', jsonb_build_array(jsonb_build_object('variantId',(select v1 from m),'quantity',3)), 'idem-key-0000000002', 'direct', null::text, null::jsonb);
select t.ok((select count(*) from o) = 1, 'order up to available-minus-safety is accepted');
select t.ok((select id from public.create_store_order('10000000-0000-4000-8000-000000000001', null, 'عميل', '01000000001', 'عنوان تفصيلي', 'القاهرة', jsonb_build_array(jsonb_build_object('variantId',(select v1 from m),'quantity',3)), 'idem-key-0000000002', 'direct', null::text, null::jsonb)) = (select id from o), 'same idempotency key returns the same order');
select t.fails(format($$select * from public.create_store_order('10000000-0000-4000-8000-000000000001', null, 'عميل ثان', '01000000002', 'عنوان تفصيلي', 'الجيزة', '[{"variantId":"%s","quantity":1}]'::jsonb, 'idem-key-0000000003', 'direct', null::text, null::jsonb)$$, (select v1 from m)), 'INSUFFICIENT_STOCK', 'second order cannot take reserved stock');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select public.transition_online_order((select id from o), 'confirmed');
select t.fails($$select public.transition_online_order((select id from o), 'fulfilled')$$, 'INVALID_ORDER_TRANSITION', 'cannot skip order states');
select public.transition_online_order((select id from o), 'cancelled');
select t.logout();
select t.ok((select count(*) from public.stock_reservations where order_id=(select id from o) and status='active') = 0, 'cancel releases reservations');
select t.ok(exists(select 1 from public.create_store_order('10000000-0000-4000-8000-000000000001', null, 'عميل ثان', '01000000002', 'عنوان تفصيلي', 'الجيزة', jsonb_build_array(jsonb_build_object('variantId',(select v1 from m),'quantity',3)), 'idem-key-0000000004', 'direct', null::text, null::jsonb)), 'released stock can be ordered again');

-- Tenancy: another company's admin cannot see this catalog.
insert into public.companies(id, name) values ('99999999-0000-4000-8000-000000000009','Other Co');
insert into auth.users(id,email) values ('bbbbbbbb-0000-4000-8000-000000000001','other@test.local');
insert into public.profiles(id, company_id, full_name, role) values ('bbbbbbbb-0000-4000-8000-000000000001','99999999-0000-4000-8000-000000000009','Other Admin','admin');
select t.login('bbbbbbbb-0000-4000-8000-000000000001');
select t.ok((select count(*) from public.models) = 0, 'RLS hides other company models');
select t.ok((select count(*) from public.audit_logs) = 0, 'RLS hides other company audit log');
-- 0203 refuses an intake anywhere but the caller's own company warehouse, and it says so before it looks at the lines:
-- for another company's admin this warehouse is not theirs, so the refusal is STOCK_ENTERS_AT_THE_WAREHOUSE.
select t.fails($$select public.post_stock_intake('30000000-0000-4000-8000-000000000001','IN-X','[{"variantId":"00000000-0000-0000-0000-000000000000","quantity":1}]'::jsonb,'x')$$, 'STOCK_ENTERS_AT_THE_WAREHOUSE', 'cannot post stock to another company location');
