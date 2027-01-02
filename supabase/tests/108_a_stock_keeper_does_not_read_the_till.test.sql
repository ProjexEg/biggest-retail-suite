-- 100: the stock keeper reads his stock, not the till.
--
-- The branch-scoped money tables answered anyone with a branch, and the stock keeper has one: his session read the
-- invoices, the shifts, the returns, the sale lines, the payments, the print logs and the company's online orders,
-- while his console shows him none of those screens. 0317 names the branch role instead. This pins both sides: the
-- stock keeper reads none of it and still reads the catalogue, the till keeps its own numbers, and the office keeps
-- the company.
select t.logout();

insert into public.models(id, company_id, code, name)
  values ('00000000-0000-4000-8000-00000000100a', '10000000-0000-4000-8000-000000000001', 'M-100', 'موديل ١٠٠');
insert into public.variants(id, model_id, company_id, sku, template_version, size, color_code, color_name)
  values ('00000000-0000-4000-8000-00000000100b', '00000000-0000-4000-8000-00000000100a', '10000000-0000-4000-8000-000000000001', 'M-100-BLK-M', 1, 'M', 'BLK', 'أسود');

insert into public.sales(id, company_id, branch_id, device_id, invoice_no, subtotal_minor, discount_minor, tax_minor, total_minor, paid_minor, status, occurred_at)
  values ('00000000-0000-4000-8000-00000000100c', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-100', 'INV-100-A', 5000, 0, 0, 5000, 5000, 'posted', now() - interval '1 hour');
insert into public.sale_lines(sale_id, variant_id, quantity, unit_price_minor, discount_minor)
  values ('00000000-0000-4000-8000-00000000100c', '00000000-0000-4000-8000-00000000100b', 1, 5000, 0);
insert into public.sale_payments(sale_id, method, amount_minor)
  values ('00000000-0000-4000-8000-00000000100c', 'cash', 5000);
insert into public.invoice_print_logs(sale_id, device_id)
  values ('00000000-0000-4000-8000-00000000100c', 'TEST-100');
insert into public.cash_shifts(branch_id, device_id, cashier_id, opened_at, opening_cash_minor)
  values ('20000000-0000-4000-8000-000000000001', 'TEST-100', 'aaaaaaaa-0000-4000-8000-000000000004', now() - interval '2 hours', 0);
insert into public.returns(branch_id, original_sale_id, document_no, reason)
  values ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000100c', 'RET-100-A', 'مقاس');
insert into public.online_orders(company_id, order_no, subtotal_minor, total_minor, idempotency_key)
  values ('10000000-0000-4000-8000-000000000001', 'WEB-100-A', 5000, 5000, 'idem-100-a');
-- The order carries its own 'created' event (a trigger), so the event row needs no insert here.

-- The stock keeper: none of the till, and the catalogue still answers him.
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.ok((select count(*) from public.sales) = 0, 'a stock keeper reads no invoice');
select t.ok((select count(*) from public.sale_lines) = 0, 'a stock keeper reads no invoice line');
select t.ok((select count(*) from public.sale_payments) = 0, 'a stock keeper reads no payment');
select t.ok((select count(*) from public.invoice_print_logs) = 0, 'a stock keeper reads no print log');
select t.ok((select count(*) from public.cash_shifts) = 0, 'a stock keeper reads no shift');
select t.ok((select count(*) from public.returns) = 0, 'a stock keeper reads no return');
select t.ok((select count(*) from public.online_orders) = 0, 'a stock keeper reads no online order');
select t.ok((select count(*) from public.online_order_events) = 0, 'a stock keeper reads no online order event');
select t.ok((select count(*) from public.models) = 1, 'the catalogue still answers the stock keeper');
select t.ok((select count(*) from public.variants) = 1, 'the variants still answer the stock keeper');

-- The till keeps its own numbers.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok((select count(*) from public.sales) = 1, 'the till still reads its branch invoice');
select t.ok((select count(*) from public.sale_lines) = 1, 'the till still reads the invoice line');
select t.ok((select count(*) from public.sale_payments) = 1, 'the till still reads the payment');
select t.ok((select count(*) from public.cash_shifts) = 1, 'the till still reads its shift');
select t.ok((select count(*) from public.returns) = 1, 'the till still reads its branch return');

-- The office keeps the company.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.sales) = 1, 'an admin still reads the invoice');
select t.ok((select count(*) from public.sale_payments) = 1, 'an admin still reads the payment');
select t.ok((select count(*) from public.online_orders) = 1, 'an admin still reads the online order');
select t.ok((select count(*) from public.online_order_events) = 1, 'an admin still reads the online order event');
select t.logout();
