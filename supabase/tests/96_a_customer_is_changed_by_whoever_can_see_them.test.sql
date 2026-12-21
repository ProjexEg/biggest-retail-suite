-- 96: a customer can be changed only by someone who can see them.
--
-- The console writes customers straight to the table, so the row-level policy is the gate. 0223 asked the company only,
-- which let a cashier rewrite a customer of another branch - even one they could not read. 0288 asks the same question
-- the select asks.
--
-- Three customers: one with a sale at the cashier's own branch, one with a sale at another branch, and one with no sale at
-- all. The cashier must reach the first, and only the first. Insert stays open for the till, and an admin still reaches
-- every row of the company.
select t.logout();

insert into public.customers(id, company_id, name, phone_normalized, phone_last4) values
  ('00000000-0000-4000-8000-00000000096a', '10000000-0000-4000-8000-000000000001', 'عميل ٩٦ أ', '960000000001', '0001'),
  ('00000000-0000-4000-8000-00000000096b', '10000000-0000-4000-8000-000000000001', 'عميل ٩٦ ب', '960000000002', '0002'),
  ('00000000-0000-4000-8000-00000000096c', '10000000-0000-4000-8000-000000000001', 'عميل ٩٦ ج', '960000000003', '0003');

insert into public.sales(id, company_id, branch_id, device_id, invoice_no, customer_id, subtotal_minor, discount_minor, tax_minor, total_minor, paid_minor, status, occurred_at) values
  ('00000000-0000-4000-8000-00000000096d', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-96', 'INV-96-A', '00000000-0000-4000-8000-00000000096a', 5000, 0, 0, 5000, 5000, 'posted', now() - interval '1 day'),
  ('00000000-0000-4000-8000-00000000096e', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'TEST-96', 'INV-96-B', '00000000-0000-4000-8000-00000000096b', 5000, 0, 0, 5000, 5000, 'posted', now() - interval '1 day');

-- The cashier of the first branch.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
with changed as (update public.customers set name = 'عميل ٩٦ أ بعد التعديل' where id = '00000000-0000-4000-8000-00000000096a' returning 1)
  select t.ok((select count(*) from changed) = 1, 'a cashier changes the customer of a sale at their own branch');
with changed as (update public.customers set name = 'محاولة على فرع تاني' where id = '00000000-0000-4000-8000-00000000096b' returning 1)
  select t.ok((select count(*) from changed) = 0, 'a cashier cannot change a customer of another branch');
with changed as (update public.customers set name = 'محاولة على عميل مش ظاهر' where id = '00000000-0000-4000-8000-00000000096c' returning 1)
  select t.ok((select count(*) from changed) = 0, 'a cashier cannot change a customer they cannot see');
-- The till still adds a customer: insert is not part of this change. The row is read back as the owner, because the
-- cashier cannot see a customer of their branch until that customer has a sale there.
insert into public.customers(id, company_id, name, phone_normalized, phone_last4)
  values ('00000000-0000-4000-8000-00000000096f', '10000000-0000-4000-8000-000000000001', 'عميل جديد من الكاشير', '960000000009', '0009');

-- Everything the cashier may not see is checked as the owner of the data, not as the cashier.
select t.logout();
select t.ok((select name from public.customers where id = '00000000-0000-4000-8000-00000000096b') = 'عميل ٩٦ ب', 'the other branch customer kept its name');
select t.ok((select count(*) from public.customers where id = '00000000-0000-4000-8000-00000000096f') = 1, 'a cashier still adds a customer at the till');

-- The office roles reach every row of the company, whichever branch it belongs to.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
with changed as (update public.customers set name = 'عميل ٩٦ ب بعد تعديل الإدارة' where id = '00000000-0000-4000-8000-00000000096b' returning 1)
  select t.ok((select count(*) from changed) = 1, 'an admin changes a customer of any branch');
with changed as (update public.customers set name = 'عميل ٩٦ ج بعد تعديل الإدارة' where id = '00000000-0000-4000-8000-00000000096c' returning 1)
  select t.ok((select count(*) from changed) = 1, 'and one with no sale at all');
select t.logout();
