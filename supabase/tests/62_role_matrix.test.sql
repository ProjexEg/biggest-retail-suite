-- 62: the role matrix, measured with data in the tables rather than with empty ones.
--
-- A permission that "returns nothing" because the table is empty proves nothing. This file puts one row of every
-- sensitive kind into the fixtures first, then asks each role what it can read - and asks the branch to write where
-- it must not.

insert into public.suppliers(id, company_id, name) values
  ('60000000-0000-4000-8000-0000000000a1', '10000000-0000-4000-8000-000000000001', 'مورد الاختبار')
on conflict do nothing;

insert into public.models(id, company_id, code, name) values
  ('40000000-0000-4000-8000-0000000000a2', '10000000-0000-4000-8000-000000000001', 'T-SEC-2', 'تي شيرت تاني')
on conflict do nothing;
insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name) values
  ('50000000-0000-4000-8000-0000000000a2', '40000000-0000-4000-8000-0000000000a2', 'T-SEC-2-BLK-L', 1, 'L', 'BLK', 'أسود')
on conflict do nothing;

insert into public.variant_costs(company_id, branch_id, variant_id, cost_minor) values
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-0000000000a2', 45000)
on conflict do nothing;

insert into public.cashboxes(id, company_id, branch_id, name) values
  ('70000000-0000-4000-8000-0000000000a1', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'خزنة الفرع الأول')
on conflict do nothing;

insert into public.expenses(id, company_id, branch_id, category, amount_minor, description) values
  ('80000000-0000-4000-8000-0000000000a1', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'نقل', 15000, 'مصروف اختبار')
on conflict do nothing;

insert into public.sales(id, company_id, branch_id, device_id, invoice_no, subtotal_minor, discount_minor, tax_minor, total_minor, paid_minor, status, occurred_at) values
  ('90000000-0000-4000-8000-0000000000a1', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'till-sec-1', 'INV-SEC-1', 100000, 0, 0, 100000, 100000, 'posted', now()),
  ('90000000-0000-4000-8000-0000000000a2', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'till-sec-2', 'INV-SEC-2', 200000, 0, 0, 200000, 200000, 'posted', now())
on conflict do nothing;

insert into public.online_payment_settings(company_id) values ('10000000-0000-4000-8000-000000000001')
on conflict do nothing;

select t.logout();

-- M1: the branch and the till read their own trading, and nothing of the office's.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.ok((select count(*) from public.sales) = 1, 'a branch reads one invoice, its own');
select t.ok((select count(*) from public.expenses) = 0, 'a branch reads no expenses');
select t.ok((select count(*) from public.audit_logs) = 0, 'a branch reads no audit log');
select t.ok((select count(*) from public.suppliers) = 0, 'a branch reads no suppliers');
select t.ok((select count(*) from public.variant_costs) = 0, 'a branch reads no cost prices');
select t.ok((select count(*) from public.cashboxes) = 0, 'a branch reads no cashboxes');
select t.ok((select count(*) from public.online_payment_settings) = 0, 'a branch reads no payment destination');
select t.ok((select count(*) from public.settings_versions) = 0, 'a branch reads no settings history');
select t.fails($$insert into public.expenses(company_id, branch_id, category, amount_minor, description) values ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','نقل',100,'x')$$, 'permission denied', 'a branch cannot write an expense');
select t.fails($$update public.sales set total_minor = 1 where id = '90000000-0000-4000-8000-0000000000a1'$$, 'permission denied', 'a branch cannot edit a posted invoice');

-- M2: the till is the same account as its branch.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok((select count(*) from public.sales) = 1, 'a cashier reads one invoice');
select t.ok((select count(*) from public.expenses) = 0, 'a cashier reads no expenses');
select t.ok((select count(*) from public.variant_costs) = 0, 'a cashier reads no cost prices');
select t.ok((select count(*) from public.online_orders) = 0, 'a cashier reads no online orders');

-- M3: the stock keeper reads what the shelves and the suppliers cost, because that is the job.
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.ok((select count(*) from public.suppliers) = 1, 'a stock keeper reads the supplier list');
select t.ok((select count(*) from public.variant_costs) = 1, 'a stock keeper reads the cost prices');
select t.ok((select count(*) from public.expenses) = 0, 'a stock keeper reads no expenses');
select t.ok((select count(*) from public.cashboxes) = 0, 'a stock keeper reads no cashboxes');

-- M4: the accountant reads the money and the log.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.expenses) = 1, 'an admin reads the expense');
select t.ok((select count(*) from public.cashboxes) >= 1, 'an admin reads the cashbox');
select t.ok((select count(*) from public.sales) = 2, 'an admin reads both invoices');

select t.logout();
