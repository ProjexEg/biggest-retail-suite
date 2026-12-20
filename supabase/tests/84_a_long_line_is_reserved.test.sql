-- 84: a line of 25 is re-reserved, not reported as unavailable.
--
-- create_store_order takes a line of up to 150 of one variant, and reserve_online_stock refuses more than 20 in one
-- call. Before 0273 the re-reserve handed the whole line to that call, caught INVALID_QUANTITY, and told the admin
-- ORDER_LINES_UNAVAILABLE for stock that was on the shelf. 0273 reserves the line in twenties and leaves the cap alone.

-- The file before this one leaves its own session open. The fixtures below are written as nobody, and a leftover
-- login made the inserts run as that person and fail: every file has to start from the same empty session.
select t.logout();

-- The order under test: 25 of one variant, hold lapsed, 100 on the shelf at the online location.
insert into public.locations(id, company_id, branch_id, name, kind, active)
values ('90000000-0000-4000-8000-000000000084', '10000000-0000-4000-8000-000000000001', null, 'مخزون اختبار 84', 'online', true);

insert into public.models(id, company_id, code, name, base_price_minor, active)
values ('91000000-0000-4000-8000-000000000084', '10000000-0000-4000-8000-000000000001', 'M-0084', 'موديل اختبار 84', 10000, true);

insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name, active)
values ('92000000-0000-4000-8000-000000000084', '91000000-0000-4000-8000-000000000084', 'SKU-0084', 1, '3XL', 'BLK', 'أسود', true);

insert into public.stock_movements(company_id, location_id, variant_id, kind, quantity_delta, reference_type, reason)
values ('10000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000084',
        '92000000-0000-4000-8000-000000000084', 'opening', 100, 'test', 'fixture for 84');

insert into public.online_orders(id, company_id, order_no, status, subtotal_minor, total_minor, idempotency_key)
values ('93000000-0000-4000-8000-000000000084', '10000000-0000-4000-8000-000000000001', 'WEB-TEST-0084', 'pending', 250000, 250000, 'test-0084-idempotency-key');

insert into public.online_order_lines(order_id, variant_id, quantity, unit_price_minor)
values ('93000000-0000-4000-8000-000000000084', '92000000-0000-4000-8000-000000000084', 25, 10000);

-- The hold that ran out: active, past its expiry, on the online location, so the re-reserve relabels it and knows where
-- to reserve again.
insert into public.stock_reservations(company_id, order_id, location_id, variant_id, quantity, status, expires_at)
values ('10000000-0000-4000-8000-000000000001', '93000000-0000-4000-8000-000000000084',
        '90000000-0000-4000-8000-000000000084', '92000000-0000-4000-8000-000000000084', 25, 'active', now() - interval '1 hour');

-- The cap the fix deliberately leaves alone: one call still may not take more than twenty.
select t.fails(
  $q$select public.reserve_online_stock('10000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000084','90000000-0000-4000-8000-000000000084','92000000-0000-4000-8000-000000000084',25,120)$q$,
  'INVALID_QUANTITY',
  'a single reservation call still refuses more than twenty');

select t.login('aaaaaaaa-0000-4000-8000-000000000002');

select t.ok(
  public.re_reserve_online_order('93000000-0000-4000-8000-000000000084') = 1,
  'the order re-reserves instead of failing');

select t.ok(
  (select coalesce(sum(quantity),0) from public.stock_reservations
    where order_id = '93000000-0000-4000-8000-000000000084' and variant_id = '92000000-0000-4000-8000-000000000084'
      and status = 'active' and expires_at > now()) = 25,
  'the whole line of 25 is held, across the calls the cap allows');

select t.ok(
  (select count(*) from public.stock_reservations
    where order_id = '93000000-0000-4000-8000-000000000084' and variant_id = '92000000-0000-4000-8000-000000000084'
      and status = 'expired') = 1,
  'the lapsed hold is relabelled expired, so one live hold is shown');

select t.ok(
  (select count(*) from public.stock_reservations
    where order_id = '93000000-0000-4000-8000-000000000084' and variant_id = '92000000-0000-4000-8000-000000000084'
      and status = 'active' and expires_at > now()) = 2,
  'twenty and five: two rows, each within the cap');

select t.logout();
