-- 89: the stock comes back on every return path, with nobody adjusting it by hand.
--
-- A return is a piece walking back onto a shelf. Every door that records one has to move the shelf itself: the branch
-- return (post_sale_return), the return of an invoice the till does not know yet (post_unmatched_return), and the
-- online order coming back (return_online_order). This file walks each door once and reads the movement it left.
select t.logout();

-- ---- fixtures this file owns (written before anybody signs in) ----
insert into public.models(id,company_id,code,name,base_price_minor) values
  ('ccdd0000-0000-4000-8000-000000000890','10000000-0000-4000-8000-000000000001','RET89','Return 89 model',20000);
insert into public.variants(id,model_id,sku,template_version,size,color_code,color_name) values
  ('ccdd0000-0000-4000-8000-000000000891','ccdd0000-0000-4000-8000-000000000890','RET89-M','1','M','BLK','اسود');

-- The shelf the branch sells from, and ten pieces on it.
insert into public.locations(id,company_id,branch_id,name,kind,active) values
  ('ccdd0000-0000-4000-8000-000000000892','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','رف 89','branch',true);
insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reason) values
  ('10000000-0000-4000-8000-000000000001','ccdd0000-0000-4000-8000-000000000892','ccdd0000-0000-4000-8000-000000000891','opening',10,'test','fixture 89');

-- A cashbox at that branch and an open drawer, so a refund has somewhere to land.
insert into public.cashboxes(company_id,branch_id,name,active) values
  ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','درج 89',true);
insert into public.cash_shifts(branch_id,device_id,cashier_id,opened_at,opening_cash_minor) values
  ('20000000-0000-4000-8000-000000000001','t89','aaaaaaaa-0000-4000-8000-000000000004', now() - interval '2 hours', 0);

-- A posted sale of three, and the three pieces leaving the shelf for it.
insert into public.sales(id,company_id,branch_id,device_id,invoice_no,subtotal_minor,discount_minor,tax_minor,total_minor,paid_minor,status,occurred_at) values
  ('ccdd0000-0000-4000-8000-000000000893','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','t89','T89-SALE',60000,0,0,60000,60000,'posted', now() - interval '1 hour');
insert into public.sale_lines(sale_id,variant_id,quantity,unit_price_minor) values
  ('ccdd0000-0000-4000-8000-000000000893','ccdd0000-0000-4000-8000-000000000891',3,20000);
insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason) values
  ('10000000-0000-4000-8000-000000000001','ccdd0000-0000-4000-8000-000000000892','ccdd0000-0000-4000-8000-000000000891','sale',-3,'sale','ccdd0000-0000-4000-8000-000000000893','sale 89');

-- ---- 1. the branch return puts the piece back by itself ----
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
create temp table r89 as
select public.post_sale_return('ccdd0000-0000-4000-8000-000000000893','T89-R1','مقاس مش مناسب',
  '[{"variantId":"ccdd0000-0000-4000-8000-000000000891","quantity":2}]'::jsonb) as id;
grant select on r89 to public;
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(
  (select coalesce(sum(quantity_delta),0) from public.stock_movements
    where reference_id = (select id from r89) and kind = 'return_in') = 2,
  'a branch return writes the two pieces back onto the shelf');
select t.ok(
  (select coalesce(sum(quantity_delta),0) from public.stock_movements
    where location_id = 'ccdd0000-0000-4000-8000-000000000892' and variant_id = 'ccdd0000-0000-4000-8000-000000000891') = 9,
  'and the shelf reads ten minus three sold plus two back');

-- ---- 2. a return of an invoice the till cannot find yet ----
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
create temp table u89 as
select public.post_unmatched_return('20000000-0000-4000-8000-000000000001','T89-UNKNOWN','T89-U1','الفاتورة مش مع العميل',
  '[{"variantId":"ccdd0000-0000-4000-8000-000000000891","quantity":1}]'::jsonb) as id;
grant select on u89 to public;
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(
  (select coalesce(sum(quantity_delta),0) from public.stock_movements
    where reference_id = (select id from u89) and kind = 'return_in') = 1,
  'a return held against an invoice nobody has seen yet still comes back onto the shelf');

-- ---- 3. an online order coming back ----
select t.logout();
insert into public.locations(id,company_id,branch_id,name,kind,active) values
  ('ccdd0000-0000-4000-8000-000000000894','10000000-0000-4000-8000-000000000001',null,'أونلاين 89','online',true);
insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reason) values
  ('10000000-0000-4000-8000-000000000001','ccdd0000-0000-4000-8000-000000000894','ccdd0000-0000-4000-8000-000000000891','opening',5,'test','fixture 89 online');
-- The money moves before the stock does (0190): an order comes back only once its payment is refunded, so the fixture
-- starts there and this file is about the shelf, not about the refund.
insert into public.online_orders(id,company_id,order_no,status,subtotal_minor,total_minor,idempotency_key,branch_id,payment_status) values
  ('ccdd0000-0000-4000-8000-000000000895','10000000-0000-4000-8000-000000000001','WEB-89-1','fulfilled',40000,40000,'test-89-order-key',
   (select id from public.branches where company_id = '10000000-0000-4000-8000-000000000001' and kind = 'online' limit 1),'refunded');
insert into public.online_order_lines(order_id,variant_id,quantity,unit_price_minor) values
  ('ccdd0000-0000-4000-8000-000000000895','ccdd0000-0000-4000-8000-000000000891',2,20000);
insert into public.stock_reservations(company_id,order_id,location_id,variant_id,quantity,status,expires_at) values
  ('10000000-0000-4000-8000-000000000001','ccdd0000-0000-4000-8000-000000000895','ccdd0000-0000-4000-8000-000000000894',
   'ccdd0000-0000-4000-8000-000000000891',2,'consumed', now() + interval '2 days');
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select public.return_online_order('ccdd0000-0000-4000-8000-000000000895','العميل رجّع الطلب');
select t.ok(
  (select coalesce(sum(quantity_delta),0) from public.stock_movements
    where reference_id = 'ccdd0000-0000-4000-8000-000000000895' and kind = 'online_return') = 2,
  'an online order coming back writes its two pieces into the online shelf');
select t.ok(
  (select status from public.stock_reservations where order_id = 'ccdd0000-0000-4000-8000-000000000895') = 'returned',
  'and the hold that had been spent is marked returned, not left spent');
select t.logout();
