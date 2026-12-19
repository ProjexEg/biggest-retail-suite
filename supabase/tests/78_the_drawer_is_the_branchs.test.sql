-- 78: the drawer is the branch's, not the device's.
--
-- 0147 made a branch's day one shift, opened once and closed once, and the row carries the device that opened it. Both
-- closes still summed cash sales by that device while summing every cashbox movement of the branch, so a branch with a
-- second till closed short by exactly what the second till took — a variance nobody could explain and everybody would
-- chase. 0271 puts both closes on the branch.
--
-- The test builds the case the live database actually has: a shift opened on the console device, and the branch's sales
-- rung on two other tills. A close counts the drawer correctly only when every device's cash is in it — the shift row's
-- own device is just the one that opened it.

-- Whatever the previous file left the session as, the fixtures below are written as the owner.
select t.logout();

insert into public.branches(id,company_id,code,name) values
  ('ccdd0000-0000-4000-8000-000000000201','10000000-0000-4000-8000-000000000001','RET78A','فرع جهازين'),
  ('ccdd0000-0000-4000-8000-000000000202','10000000-0000-4000-8000-000000000001','RET78B','فرع جهازين ٢');

insert into public.cash_shifts(id,branch_id,device_id,cashier_id,opened_at,opening_cash_minor) values
  ('ccdd0000-0000-4000-8000-000000000211','ccdd0000-0000-4000-8000-000000000201','console','aaaaaaaa-0000-4000-8000-000000000004', now() - interval '3 hours', 0),
  ('ccdd0000-0000-4000-8000-000000000212','ccdd0000-0000-4000-8000-000000000202','till-C','aaaaaaaa-0000-4000-8000-000000000006', now() - interval '3 hours', 0);

-- Sales rung on two other tills of the same branch, paid in cash into the same drawer.
insert into public.sales(id,company_id,branch_id,device_id,invoice_no,subtotal_minor,discount_minor,tax_minor,total_minor,paid_minor,status,occurred_at) values
  ('ccdd0000-0000-4000-8000-000000000221','10000000-0000-4000-8000-000000000001','ccdd0000-0000-4000-8000-000000000201','till-A','T78-A',10000,0,0,10000,10000,'posted', now() - interval '1 hour'),
  ('ccdd0000-0000-4000-8000-000000000223','10000000-0000-4000-8000-000000000001','ccdd0000-0000-4000-8000-000000000201','till-B','T78-C',5000,0,0,5000,5000,'posted', now() - interval '1 hour'),
  ('ccdd0000-0000-4000-8000-000000000222','10000000-0000-4000-8000-000000000001','ccdd0000-0000-4000-8000-000000000202','till-D','T78-B',5000,0,0,5000,5000,'posted', now() - interval '1 hour');
insert into public.sale_payments(sale_id,method,amount_minor) values
  ('ccdd0000-0000-4000-8000-000000000221','cash',10000),
  ('ccdd0000-0000-4000-8000-000000000223','cash',5000),
  ('ccdd0000-0000-4000-8000-000000000222','cash',5000);

-- The till's own close, by the cashier who opened the shift, counting the whole drawer.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok(
  public.close_cash_shift('ccdd0000-0000-4000-8000-000000000211', 15000) = 0,
  'a shift opened on the console counts both tills'' cash: no false variance');
select t.logout();
select t.ok(
  (select expected_cash_minor from public.cash_shifts where id = 'ccdd0000-0000-4000-8000-000000000211') = 15000,
  'the expected drawer is the branch''s cash, not the opening device''s');

-- The office's force close, on the other branch, same case.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(
  ((public.force_close_cash_shift('ccdd0000-0000-4000-8000-000000000212', 5000, 'اختبار فرق الخزنة')) ->> 'variance_minor')::bigint = 0,
  'the office force close counts the second till''s cash too');
select t.logout();
