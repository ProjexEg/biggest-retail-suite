-- 81: a refund goes to a drawer that is open.
--
-- void_sale_core picked the cashbox by name with no active filter, so a void's cash refund landed in whichever box
-- sorted first - including one the shop had stopped using. The live drawer then read high by the refund and a closed
-- drawer showed the money, with no error. The online money path wrote to whatever box the setting named, active or not.
-- 0271 requires an open drawer in both places, and refuses with a sentence the caller can act on.

select t.logout();

insert into public.models(id,company_id,code,name,base_price_minor) values
  ('ccdd0000-0000-4000-8000-000000000501','10000000-0000-4000-8000-000000000001','VOID81','Void 81 model',5000);
insert into public.variants(id,model_id,sku,template_version,size,color_code,color_name) values
  ('ccdd0000-0000-4000-8000-000000000502','ccdd0000-0000-4000-8000-000000000501','VOID81-M','1','M','BLK','اسود');
insert into public.sales(id,company_id,branch_id,device_id,invoice_no,subtotal_minor,discount_minor,tax_minor,total_minor,paid_minor,status,occurred_at) values
  ('ccdd0000-0000-4000-8000-000000000503','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','console','VOID81-1',5000,0,0,5000,5000,'posted',now()-interval '1 hour');
insert into public.sale_lines(sale_id,variant_id,quantity,unit_price_minor) values
  ('ccdd0000-0000-4000-8000-000000000503','ccdd0000-0000-4000-8000-000000000502',1,5000);
insert into public.sale_payments(sale_id,method,amount_minor) values
  ('ccdd0000-0000-4000-8000-000000000503','cash',5000);

-- The branch's only drawer is stopped, and the invoice was paid in cash.
update public.cashboxes set active = false where branch_id = '20000000-0000-4000-8000-000000000001';

select t.login('aaaaaaaa-0000-4000-8000-000000000002');

select t.fails(
  $$select public.void_sale('ccdd0000-0000-4000-8000-000000000503','probe void')$$,
  'CASHBOX_NOT_CONFIGURED', 'a void with no open drawer is refused instead of booking the refund into a stopped one');

select t.ok(
  (select status from public.sales where id = 'ccdd0000-0000-4000-8000-000000000503') = 'posted',
  'and the invoice is still posted - the refused void left nothing half-applied');

select t.ok(
  not exists (select 1 from public.cashbox_movements where reference_type = 'sale' and reference_id = 'ccdd0000-0000-4000-8000-000000000503'),
  'and no refund was written anywhere');

-- A stopped drawer that sorts first by name, next to the live one.
select t.logout();
insert into public.cashboxes(id,company_id,branch_id,name,active) values
  ('ccdd0000-0000-4000-8000-000000000504','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','A - درج قديم متوقف', false);
update public.cashboxes set active = true where id = '40000000-0000-4000-8000-000000000001';
select t.login('aaaaaaaa-0000-4000-8000-000000000002');

select t.ok(
  (public.void_sale('ccdd0000-0000-4000-8000-000000000503','probe void')->>'cashRefundMinor')::bigint = 5000,
  'with a drawer open the void refunds the cash');

select t.ok(
  (select cb.active from public.cashbox_movements cm join public.cashboxes cb on cb.id = cm.cashbox_id
    where cm.reference_type = 'sale' and cm.reference_id = 'ccdd0000-0000-4000-8000-000000000503') is true,
  'and the refund lands in the open drawer, not the stopped one that sorts first');

-- Online money: the destination was chosen when the drawer was open, and the drawer was stopped later.
select t.logout();
insert into public.online_orders(id,company_id,order_no,subtotal_minor,total_minor,idempotency_key) values
  ('ccdd0000-0000-4000-8000-000000000505','10000000-0000-4000-8000-000000000001','ORD81',7000,7000,'ord81-key');
insert into public.online_payment_settings(company_id,cashbox_id,enabled) values
  ('10000000-0000-4000-8000-000000000001','ccdd0000-0000-4000-8000-000000000504',true)
  on conflict (company_id) do update set cashbox_id = excluded.cashbox_id, enabled = true;
select t.login('aaaaaaaa-0000-4000-8000-000000000002');

select t.fails(
  $$select public.record_online_payment_movement('ccdd0000-0000-4000-8000-000000000505','income')$$,
  'CASHBOX_NOT_ACTIVE', 'an online order whose destination drawer is stopped is refused, not booked into it');

select t.ok(
  not exists (select 1 from public.cashbox_movements where reference_type = 'online_order' and reference_id = 'ccdd0000-0000-4000-8000-000000000505'),
  'and no online collection was written');

select t.fails(
  $$select public.set_online_payment_destination('ccdd0000-0000-4000-8000-000000000504', true)$$,
  'CASHBOX_NOT_ACTIVE', 'the destination screen refuses a stopped drawer while turning it on');

select public.set_online_payment_destination('40000000-0000-4000-8000-000000000001', true);

select t.ok(
  (select cashbox_id from public.online_payment_settings where company_id = '10000000-0000-4000-8000-000000000001')
    = '40000000-0000-4000-8000-000000000001',
  'and accepts a drawer that is open');
