-- 95: the shared drawer formula answers only inside the caller's company.
--
-- 0285 granted cash_shift_expected to authenticated and filtered by the shift id alone, so a signed-in user of one company
-- could read another company's expected drawer. 0287 puts the company back in the query.
--
-- This file makes a second company with a branch, a cashier and a shift of its own, then asks both companies for both
-- shifts: each one answers its own and gets null for the other's.
select t.logout();

insert into public.companies(id, name) values ('ccdd0000-0000-4000-8000-000000000950', 'شركة ٩٥');
insert into public.branches(id, company_id, code, name, active) values
  ('ccdd0000-0000-4000-8000-000000000951', 'ccdd0000-0000-4000-8000-000000000950', 'D95', 'فرع ٩٥', true);
insert into auth.users(id, email) values
  ('aaaaaaaa-0000-4000-8000-00000000095c', 'cashier95a@test.local'),
  ('aaaaaaaa-0000-4000-8000-00000000095d', 'cashier95b@test.local');
insert into public.profiles(id, company_id, branch_id, full_name, role) values
  ('aaaaaaaa-0000-4000-8000-00000000095c', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Cashier 95 A', 'cashier'),
  ('aaaaaaaa-0000-4000-8000-00000000095d', 'ccdd0000-0000-4000-8000-000000000950', 'ccdd0000-0000-4000-8000-000000000951', 'Cashier 95 B', 'cashier');

-- Two shifts in June 2020, where this database has no sale at all: the formula's window is the shift itself, so a quiet
-- night answers exactly its opening cash. The date also keeps the one-open-shift-per-branch-a-day rule (0147) out of the
-- way, and each shift sits on a cashier of this file's own.
insert into public.cash_shifts(id, branch_id, device_id, cashier_id, opened_at, opening_cash_minor) values
  ('00000000-0000-4000-8000-00000000095a', '20000000-0000-4000-8000-000000000001', 'TEST-95-A', 'aaaaaaaa-0000-4000-8000-00000000095c', '2020-06-01 20:00:00+02', 50000),
  ('ccdd0000-0000-4000-8000-000000000952', 'ccdd0000-0000-4000-8000-000000000951', 'TEST-95-B', 'aaaaaaaa-0000-4000-8000-00000000095d', '2020-06-01 20:00:00+02', 70000);

-- One cash sale on the first branch, inside that shift's window: the test writes the money it counts instead of
-- assuming some other file left a sale behind. 50,000 opening + 12,000 cash = 62,000, and the second company's
-- branch has no sale at all, so its shift still answers its opening cash alone.
insert into public.sales(id, company_id, branch_id, device_id, invoice_no, subtotal_minor, discount_minor, tax_minor, total_minor, paid_minor, status, occurred_at) values
  ('00000000-0000-4000-8000-00000000095e', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-95-A', 'INV-95-A', 12000, 0, 0, 12000, 12000, 'posted', '2020-06-01 21:00:00+02');
insert into public.sale_payments(sale_id, method, amount_minor) values ('00000000-0000-4000-8000-00000000095e', 'cash', 12000);

-- The first company's super admin sees its own drawer and nothing of the other company's.
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.ok(public.cash_shift_expected('00000000-0000-4000-8000-00000000095a', '2020-06-01 23:00:00+02') = 62000, 'a shift of my own company answers its opening cash plus the cash it took');
select t.ok(public.cash_shift_expected('ccdd0000-0000-4000-8000-000000000952', '2020-06-01 23:00:00+02') is null, 'another company''s shift answers nothing');

-- And the other company's cashier gets the mirror image, so the null is the company filter and not a missing row.
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-00000000095d');
select t.ok(public.cash_shift_expected('ccdd0000-0000-4000-8000-000000000952', '2020-06-01 23:00:00+02') = 70000, 'its own shift answers for its own company');
select t.ok(public.cash_shift_expected('00000000-0000-4000-8000-00000000095a', '2020-06-01 23:00:00+02') is null, 'and the first company''s shift stays hidden');

-- The close path still reads the same formula for a shift inside the caller's company: the figure the formula gives just
-- before the close is the figure the close stores, so the drawer matches and the variance is zero.
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
create temp table exp95 as select public.cash_shift_expected('00000000-0000-4000-8000-00000000095a', now()) as v;
grant select on exp95 to public;
select t.ok((select v from exp95) = 62000, 'the formula counts the branch''s cash takings since the shift opened');
select t.ok(public.close_cash_shift('00000000-0000-4000-8000-00000000095a', (select v from exp95)) = 0, 'the normal close still answers from the same formula');
select t.logout();
