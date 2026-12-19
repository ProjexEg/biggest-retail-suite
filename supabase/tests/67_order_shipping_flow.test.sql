-- 67: an online order walks pending -> confirmed -> preparing -> shipped -> fulfilled, and the shipping line walks with
-- it.
--
-- The screen's buttons call exactly this function, so this is the flow they perform. What it holds down: every step is
-- allowed from the state before it and refused from anywhere else, the shipping line follows the order, and the goods
-- leave the shelf once - at delivery, not at shipping.

select t.logout();

insert into public.models(id, company_id, code, name, base_price_minor) values
  ('40000000-0000-4000-8000-0000000000f1', '10000000-0000-4000-8000-000000000001', 'T-SHIP-1', 'منتج الشحن', 45000)
on conflict do nothing;
insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name) values
  ('50000000-0000-4000-8000-0000000000f1', '40000000-0000-4000-8000-0000000000f1', 'T-SHIP-1-BLK-M', 1, 'M', 'BLK', 'أسود')
on conflict do nothing;

-- Ten pieces on the online shelf, and the policy that makes that shelf the one the shop reserves from.
insert into public.stock_movements(company_id, location_id, variant_id, kind, quantity_delta) values
  ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-0000000000f1', 'intake', 10);
update public.inventory_policy set mode = 4, included_locations = array['30000000-0000-4000-8000-000000000003']::uuid[], safety_stock = 0
 where company_id = '10000000-0000-4000-8000-000000000001';

create temp table ship_order(id uuid);
grant select on ship_order to public;
insert into ship_order select id from public.create_store_order(
  '10000000-0000-4000-8000-000000000001', null, 'عميل الشحن', '01000000067', 'عنوان تفصيلي', 'القاهرة',
  jsonb_build_array(jsonb_build_object('variantId', '50000000-0000-4000-8000-0000000000f1', 'quantity', 2)),
  'idem-key-0000000067', 'direct', null::text, null::jsonb);

select t.ok((select status from public.online_orders where id = (select id from ship_order)) = 'pending', 'a new order starts pending');
select t.ok((select shipping_status from public.online_orders where id = (select id from ship_order)) = 'not_shipped', 'and nothing is shipped yet');

-- The online manager is the role that runs the order through its states.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');

select t.fails(format($$select public.transition_online_order('%s','shipped')$$, (select id from ship_order)),
  'INVALID_ORDER_TRANSITION', 'a pending order cannot jump straight to shipped');

select public.transition_online_order((select id from ship_order), 'confirmed');
select t.ok((select status from public.online_orders where id = (select id from ship_order)) = 'confirmed', 'confirm');
select t.ok((select shipping_status from public.online_orders where id = (select id from ship_order)) = 'not_shipped', 'confirmed is not yet on its way');

select public.transition_online_order((select id from ship_order), 'preparing');
select t.ok((select shipping_status from public.online_orders where id = (select id from ship_order)) = 'preparing', 'preparing writes the shipping line');

select public.transition_online_order((select id from ship_order), 'shipped');
select t.ok((select status from public.online_orders where id = (select id from ship_order)) = 'shipped', 'ship');
select t.ok((select shipping_status from public.online_orders where id = (select id from ship_order)) = 'shipped', 'the shipping line says shipped');

select t.ok(public.on_hand_at('30000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-0000000000f1') = 10,
  'shipping does not take the goods off the shelf');

select public.transition_online_order((select id from ship_order), 'fulfilled');
select t.ok((select status from public.online_orders where id = (select id from ship_order)) = 'fulfilled', 'deliver');
select t.ok((select shipping_status from public.online_orders where id = (select id from ship_order)) = 'delivered', 'the shipping line says delivered');
select t.ok(public.on_hand_at('30000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-0000000000f1') = 8,
  'delivery takes the goods off the shelf, once');

select t.fails(format($$select public.transition_online_order('%s','shipped')$$, (select id from ship_order)),
  'INVALID_ORDER_TRANSITION', 'a delivered order cannot go back to shipped');

select t.logout();
