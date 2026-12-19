-- Fixture users for tests on the bootstrap company created by migration 0006.
insert into auth.users(id, email) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'sa@test.local'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'admin@test.local'),
  ('aaaaaaaa-0000-4000-8000-000000000003', 'bm@test.local'),
  ('aaaaaaaa-0000-4000-8000-000000000004', 'cashier@test.local'),
  ('aaaaaaaa-0000-4000-8000-000000000005', 'stock@test.local'),
  ('aaaaaaaa-0000-4000-8000-000000000006', 'cashier-b@test.local'),
  ('aaaaaaaa-0000-4000-8000-000000000007', 'sa2@test.local');
-- 0248 closes the bootstrap branch on a fresh installation, so the fixtures reopen it: these tests are about the rules,
-- and they need a first branch that trades.
update public.branches set active = true where id = '20000000-0000-4000-8000-000000000001';
update public.locations set active = true where branch_id = '20000000-0000-4000-8000-000000000001';
insert into public.branches(id, company_id, code, name) values
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'BR2', 'فرع الاختبار الثاني');
insert into public.profiles(id, company_id, branch_id, full_name, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', null, 'Super Admin', 'super_admin'),
  ('aaaaaaaa-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', null, 'Admin', 'admin'),
  ('aaaaaaaa-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Branch Staff', 'branch'),
  ('aaaaaaaa-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Cashier A', 'cashier'),
  ('aaaaaaaa-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Stock Keeper', 'stock_keeper'),
  ('aaaaaaaa-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'Cashier B', 'cashier'),
  ('aaaaaaaa-0000-4000-8000-000000000007', '10000000-0000-4000-8000-000000000001', null, 'Super Admin 2', 'super_admin');
