-- 93: a forced close counts the money that happened, not the money dated for later.
--
-- On 21 Dec a shift on فرع القاهرة was opened at 07:34 and force-closed a minute later with no sales on it. The console
-- asked for the cash in the drawer, 0, and the shift closed with «المتوقع 11,140 ج.م»: force_close_cash_shift (0271)
-- summed cash payments with no upper bound, so every invoice dated after the shift opened counted - and this database
-- carries invoices dated days ahead.
--
-- This file opens a shift with two facts around it: a cash sale that happened inside the shift, and a cash sale dated
-- for later that night. The forced close has to answer the first and ignore the second. (The sale sits twenty hours
-- ahead rather than days ahead because 0294 now refuses a sale dated more than a day ahead at the table itself; it is
-- still after the shift opened, which is what the unbounded sum got wrong.)
select t.logout();

-- Cashiers of this file's own, so no other fixture's open shift is in the way (0147 allows one open shift per cashier).
insert into auth.users(id, email) values
  ('aaaaaaaa-0000-4000-8000-000000000093', 'cashier93@test.local'),
  ('aaaaaaaa-0000-4000-8000-000000000094', 'cashier94@test.local');
insert into public.profiles(id, company_id, branch_id, full_name, role) values
  ('aaaaaaaa-0000-4000-8000-000000000093', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Cashier 93', 'branch'),
  ('aaaaaaaa-0000-4000-8000-000000000094', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Cashier 94', 'branch');

insert into public.cash_shifts(id, branch_id, device_id, cashier_id, opened_at, opening_cash_minor)
values ('00000000-0000-4000-8000-00000000093a', '20000000-0000-4000-8000-000000000001', 'TEST-93', 'aaaaaaaa-0000-4000-8000-000000000093', now() - interval '10 days', 100000);

-- The sale that happened: an hour ago, cash, 5,000.00.
insert into public.sales(id, company_id, branch_id, device_id, invoice_no, subtotal_minor, discount_minor, tax_minor, total_minor, paid_minor, status, occurred_at)
values ('00000000-0000-4000-8000-00000000093b', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-93', 'INV-93-NOW', 5000, 0, 0, 5000, 5000, 'posted', now() - interval '10 days' + interval '1 hour');
insert into public.sale_payments(sale_id, method, amount_minor)
values ('00000000-0000-4000-8000-00000000093b', 'cash', 5000);

-- The sale that has not happened: dated twenty hours from now, cash, 90,000.00.
insert into public.sales(id, company_id, branch_id, device_id, invoice_no, subtotal_minor, discount_minor, tax_minor, total_minor, paid_minor, status, occurred_at)
values ('00000000-0000-4000-8000-00000000093c', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-93', 'INV-93-FUTURE', 90000, 0, 0, 90000, 90000, 'posted', now() + interval '20 hours');
insert into public.sale_payments(sale_id, method, amount_minor)
values ('00000000-0000-4000-8000-00000000093c', 'cash', 90000);

-- A second shift, on a cashier of its own, for the role guard at the end.
insert into public.cash_shifts(id, branch_id, device_id, cashier_id, opened_at, opening_cash_minor)
values ('00000000-0000-4000-8000-00000000093d', '20000000-0000-4000-8000-000000000001', 'TEST-93-B', 'aaaaaaaa-0000-4000-8000-000000000094', now() - interval '11 days', 1000);

-- The console's super admin, whatever its id is in this database: the fixtures carry aaaaaaaaa-...0001, the live project
-- carries its own, and what this file proves does not depend on which one it is.
select t.login((select p.id from public.profiles p
  where p.company_id = '10000000-0000-4000-8000-000000000001' and p.role = 'super_admin' and p.active
  order by p.id limit 1));
create temp table forced93 as select public.force_close_cash_shift('00000000-0000-4000-8000-00000000093a', 105000, 'اختبار الإغلاق الإداري على وردية بلا مبيعات') as answer;
grant select on forced93 to public;

-- 100,000 opening + 5,000 that happened = 105,000. The 90,000 dated for later is not in this drawer tonight.
select t.ok((select (answer->>'expected_cash_minor')::bigint from forced93) = 105000, 'the forced close counts the cash sale that happened and not the one dated for later');
select t.ok((select (answer->>'variance_minor')::bigint from forced93) = 0, 'a drawer that matches the money that happened has no variance');
select t.ok((select expected_cash_minor from public.cash_shifts where id = '00000000-0000-4000-8000-00000000093a') = 105000, 'the shift row carries the same expected figure');
select t.ok((select force_closed from public.cash_shifts where id = '00000000-0000-4000-8000-00000000093a'), 'the shift is marked as closed administratively');

-- The guard 0263 put on this function is still there: a role without shifts.force_close cannot close anything.
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000093');
select t.fails('select public.force_close_cash_shift(''00000000-0000-4000-8000-00000000093d'', 0, ''محاولة من دور الفرع'')', 'FORBIDDEN', 'a branch role cannot force-close a shift');
select t.logout();
