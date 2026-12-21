-- 94: the estimated profit counts a line only when its cost is known, and the online block says how many orders were paid.
--
-- admin_overview_stats (0241) summed every line as revenue - discount - quantity * coalesce(cost, 0), so a model with no
-- cost_minor recorded made its whole revenue look like profit. Twenty lines in this database sit on such models.
--
-- This file sells three lines in a window of its own: two on a model whose cost is known (2 x 10,000 and 1 x 5,000, both at 4,000), and one on a model with no cost at all
-- (1 x 7,500). The profit has to be 20,000 - 8,000 + 5,000 - 4,000 - the 500 invoice discount = 12,500, and the 7,500 has
-- to come back as an uncosted line instead of profit. The old expression answered 20,000.
select t.logout();

insert into public.models(id, company_id, code, name, cost_minor) values
  ('00000000-0000-4000-8000-00000000094a', '10000000-0000-4000-8000-000000000001', 'TEST-94-COSTED', 'Model 94 costed', 4000),
  ('00000000-0000-4000-8000-00000000094b', '10000000-0000-4000-8000-000000000001', 'TEST-94-NOCOST', 'Model 94 without cost', null);
insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name) values
  ('00000000-0000-4000-8000-00000000094c', '00000000-0000-4000-8000-00000000094a', 'TEST-94-A', 1, 'M', 'BLK', 'أسود'),
  ('00000000-0000-4000-8000-00000000094d', '00000000-0000-4000-8000-00000000094b', 'TEST-94-B', 1, 'L', 'BLK', 'أسود');

-- The window: 400 days back, outside the sixty days the demo data covers, so no other fixture's sale, return or
-- expense lands in it. It used to sit 40 days ahead - which 0294 now refuses, because a sale dated days ahead is a
-- clock that is wrong.
insert into public.sales(id, company_id, branch_id, device_id, invoice_no, subtotal_minor, discount_minor, tax_minor, total_minor, paid_minor, status, occurred_at) values
  ('00000000-0000-4000-8000-00000000094e', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-94', 'INV-94-A', 20000, 0, 0, 20000, 20000, 'posted', (current_date - 400)::timestamp at time zone 'Africa/Cairo' + interval '5 hours'),
  ('00000000-0000-4000-8000-00000000094f', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-94', 'INV-94-B', 5000, 500, 0, 4500, 4500, 'posted', (current_date - 400)::timestamp at time zone 'Africa/Cairo' + interval '6 hours');
insert into public.sale_lines(sale_id, variant_id, quantity, unit_price_minor) values
  ('00000000-0000-4000-8000-00000000094e', '00000000-0000-4000-8000-00000000094c', 2, 10000),
  ('00000000-0000-4000-8000-00000000094e', '00000000-0000-4000-8000-00000000094d', 1, 7500),
  ('00000000-0000-4000-8000-00000000094f', '00000000-0000-4000-8000-00000000094c', 1, 5000);

-- Two orders in the same window: one paid, one not, so the paid count cannot be the order count.
insert into public.online_orders(id, company_id, order_no, status, subtotal_minor, total_minor, idempotency_key, payment_status, created_at) values
  ('00000000-0000-4000-8000-000000000941', '10000000-0000-4000-8000-000000000001', 'ON-94-PAID', 'pending', 5000, 5000, 'test-94-paid', 'paid', (current_date - 400)::timestamp at time zone 'Africa/Cairo' + interval '7 hours'),
  ('00000000-0000-4000-8000-000000000942', '10000000-0000-4000-8000-000000000001', 'ON-94-UNPAID', 'confirmed', 3000, 3000, 'test-94-unpaid', 'unpaid', (current_date - 400)::timestamp at time zone 'Africa/Cairo' + interval '8 hours');

select t.login('aaaaaaaa-0000-4000-8000-000000000002');
create temp table ov94 as select public.admin_overview_stats(current_date - 400, current_date - 400) as answer;
grant select on ov94 to public;

-- 20,000 - 8,000 + 5,000 - 4,000 - 500 = 12,500. The 7,500 line has no cost, so it is not profit.
select t.ok((select (answer->'profit'->>'estimated_minor')::bigint from ov94) = 12500, 'profit counts the lines whose cost is known and the invoice discount still applies');
select t.ok((select (answer->'profit'->>'estimated_minor')::bigint from ov94) <> 20000, 'a line with no cost is not counted at cost zero any more');
select t.ok((select (answer->'profit'->>'uncosted_lines')::int from ov94) = 1, 'the profit says how many lines it left out');
select t.ok((select (answer->'profit'->>'uncosted_revenue_minor')::bigint from ov94) = 7500, 'the profit says what revenue those lines carried');
select t.ok((select (answer->'profit'->>'cost_coverage_pct')::numeric from ov94) = 66.7, 'coverage stays costed lines over all lines');
select t.ok((select (answer->'online'->>'paid_orders')::int from ov94) = 1, 'the online block counts the paid orders, not every order');
select t.ok((select (answer->'online'->>'paid_minor')::bigint from ov94) = 5000, 'the paid money is the paid orders money');
select t.ok((select (answer->'online'->'by_status'->>'pending')::int from ov94) = 1, 'the status breakdown still counts every order');
select t.logout();
