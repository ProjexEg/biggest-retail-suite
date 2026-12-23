-- 90: the product-sales report files every sold piece under the place it left, and the warehouse/online shelf is one
-- place of its own.
--
-- The day this file compares against is Cairo's, and it is written out in full: `date at time zone 'Africa/Cairo'`
-- is the timestamp operator, so it returns a timestamp that Postgres then reads in the session's own zone. On a
-- runner set to UTC that put the start of the Cairo day at 02:00 instead of 22:00 the evening before, and the
-- report (which casts to timestamp first) counted a sale the assertion did not. `::timestamp at time zone` is the
-- operator that means "this wall clock in this zone".
--
-- 0281 stops printing the online channel as if it were a branch. A piece sold online left a warehouse shelf, so it is
-- counted there; a piece sold at a counter is counted on that branch. The units still come from the sale lines, so
-- this file also proves the places add up to the row total and that the total is the direct sum of the source rows.
select t.logout();

-- ---- fixtures this file owns ----
insert into public.models(id,company_id,code,name,base_price_minor) values
  ('ccdd0000-0000-4000-8000-000000000900','10000000-0000-4000-8000-000000000001','RPT90','Report 90 model',20000);
insert into public.variants(id,model_id,sku,template_version,size,color_code,color_name) values
  ('ccdd0000-0000-4000-8000-000000000901','ccdd0000-0000-4000-8000-000000000900','RPT90-M','1','M','BLK','اسود');

-- A shelf at a real branch and a shelf in the warehouse, and the online channel's own branch row.
insert into public.locations(id,company_id,branch_id,name,kind,active) values
  ('ccdd0000-0000-4000-8000-000000000902','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','رف 90','branch',true),
  ('ccdd0000-0000-4000-8000-000000000903','10000000-0000-4000-8000-000000000001',null,'أونلاين 90','online',true);

-- Two pieces rung at the counter today, and the movement that took them off the branch shelf.
insert into public.sales(id,company_id,branch_id,device_id,invoice_no,subtotal_minor,discount_minor,tax_minor,total_minor,paid_minor,status,occurred_at) values
  ('ccdd0000-0000-4000-8000-000000000904','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','t90','T90-COUNTER',40000,0,0,40000,40000,'posted', now() - interval '30 minutes');
insert into public.sale_lines(sale_id,variant_id,quantity,unit_price_minor) values
  ('ccdd0000-0000-4000-8000-000000000904','ccdd0000-0000-4000-8000-000000000901',2,20000);
insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason) values
  ('10000000-0000-4000-8000-000000000001','ccdd0000-0000-4000-8000-000000000902','ccdd0000-0000-4000-8000-000000000901','sale',-2,'sale','ccdd0000-0000-4000-8000-000000000904','counter 90');

-- Three pieces sold online, and the movement that took them off the warehouse shelf.
insert into public.online_orders(id,company_id,order_no,status,subtotal_minor,total_minor,idempotency_key,branch_id,payment_status) values
  ('ccdd0000-0000-4000-8000-000000000905','10000000-0000-4000-8000-000000000001','WEB-90-1','fulfilled',60000,60000,'test-90-order-key',
   (select id from public.branches where company_id = '10000000-0000-4000-8000-000000000001' and kind = 'online' limit 1),'paid');
insert into public.online_order_lines(order_id,variant_id,quantity,unit_price_minor) values
  ('ccdd0000-0000-4000-8000-000000000905','ccdd0000-0000-4000-8000-000000000901',3,20000);
insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason) values
  ('10000000-0000-4000-8000-000000000001','ccdd0000-0000-4000-8000-000000000903','ccdd0000-0000-4000-8000-000000000901','online_sale',-3,'online_order','ccdd0000-0000-4000-8000-000000000905','online 90');

-- ---- the report ----
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
create temp table rep as
select public.admin_product_sales((now() at time zone 'Africa/Cairo')::date, (now() at time zone 'Africa/Cairo')::date) as body;
grant select on rep to public;

select t.ok(
  (select bool_or(c->>'id' = 'warehouse') from rep, jsonb_array_elements(body->'columns') c),
  'the report carries one warehouse/online column');
select t.ok(
  not (select bool_or(c->>'kind' = 'online') from rep, jsonb_array_elements(body->'columns') c),
  'and the online channel is no longer printed as if it were a branch');

select t.ok(
  (select (r->'cells'->'warehouse'->>'qty')::int from rep, jsonb_array_elements(body->'rows') r
    where r->>'code' = 'RPT90') = 3,
  'the three pieces sold online are filed under the warehouse column');
select t.ok(
  (select (r->'cells'->'20000000-0000-4000-8000-000000000001'->>'qty')::int from rep, jsonb_array_elements(body->'rows') r
    where r->>'code' = 'RPT90') = 2,
  'and the two rung at the counter are filed on their branch');
select t.ok(
  (select (r->>'qty')::int from rep, jsonb_array_elements(body->'rows') r where r->>'code' = 'RPT90') = 5,
  'the row total is still every piece sold, in both places');

-- The direct source: the same five pieces, read straight off the two tables the report unions.
select t.ok(
  (select (r->>'qty')::int from rep, jsonb_array_elements(body->'rows') r where r->>'code' = 'RPT90')
  = (select coalesce(sum(sl.quantity),0) from public.sale_lines sl join public.sales s on s.id = sl.sale_id
      where s.status = 'posted' and sl.variant_id = 'ccdd0000-0000-4000-8000-000000000901'
        and s.occurred_at >= (now() at time zone 'Africa/Cairo')::date::timestamp at time zone 'Africa/Cairo')
   + (select coalesce(sum(ol.quantity),0) from public.online_order_lines ol join public.online_orders o on o.id = ol.order_id
      where o.status = 'fulfilled' and ol.variant_id = 'ccdd0000-0000-4000-8000-000000000901'
        and o.created_at >= (now() at time zone 'Africa/Cairo')::date::timestamp at time zone 'Africa/Cairo'),
  'the row total is the direct sum of the sales and the fulfilled orders');

select t.ok(
  (select (r->>'qty')::int = (r->'cells'->'warehouse'->>'qty')::int
                          + coalesce((r->'cells'->'20000000-0000-4000-8000-000000000001'->>'qty')::int, 0)
   from rep, jsonb_array_elements(body->'rows') r where r->>'code' = 'RPT90'),
  'the places add up to the row: nothing is counted twice and nothing is lost');
select t.logout();
