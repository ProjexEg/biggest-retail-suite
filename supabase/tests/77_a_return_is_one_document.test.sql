-- 77: one return document — the branch's hours, the branch's own invoice, the paid share, and the same answer twice.
--
-- 0235 rewrote post_sale_return from a base older than 0152 and dropped four guards with it (0271 puts them back
-- and keeps what 0235 got right). This file asks the behaviour, on a sale it builds itself, so it fails on the body
-- 0235 shipped and passes on 0271's.
--
-- The clock cannot be moved inside a test, so the branch whose hours are being tested gets a window computed from
-- now: two to three hours ahead is outside it whichever side of midnight the day falls on (0156 reads a window whose
-- start is later than its end as spanning midnight).

-- ---- fixtures this file owns (postgres, before anyone signs in) ----
insert into public.models(id,company_id,code,name,base_price_minor) values
  ('ccdd0000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','RET77','Return 77 model',20000);
insert into public.variants(id,model_id,sku,template_version,size,color_code,color_name) values
  ('ccdd0000-0000-4000-8000-000000000002','ccdd0000-0000-4000-8000-000000000001','RET77-M','1','M','BLK','اسود');

-- A branch with a window that excludes now (the hours case), and a branch with no window and a drawer open.
insert into public.branches(id,company_id,code,name,shift_start_time,shift_end_time) values
  ('ccdd0000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','RET77H','فرع ساعات',
   ((now() at time zone 'Africa/Cairo') + interval '2 hours')::time,
   ((now() at time zone 'Africa/Cairo') + interval '3 hours')::time);
-- This branch trades all day (a window that always contains the clock) and has no cashbox: the case the money rule
-- is about is the missing cashbox, not the hour.
insert into public.branches(id,company_id,code,name,shift_start_time,shift_end_time) values
  ('ccdd0000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','RET77N','فرع بلا خزنة','00:00','23:59');
insert into public.locations(id,branch_id,company_id,name,kind,active) values
  ('ccdd0000-0000-4000-8000-000000000005','ccdd0000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','مخزن بلا خزنة','branch',true)
  on conflict do nothing;

-- An active cashbox at the first branch (the money has somewhere to land) and an open drawer there.
insert into public.cashboxes(company_id,branch_id,name,active) values
  ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','درج 77',true);
insert into public.cash_shifts(branch_id,device_id,cashier_id,opened_at,opening_cash_minor) values
  ('20000000-0000-4000-8000-000000000001','t77','aaaaaaaa-0000-4000-8000-000000000004', now() - interval '3 hours', 0);

-- Sales: one per case.
insert into public.sales(id,company_id,branch_id,device_id,invoice_no,subtotal_minor,discount_minor,tax_minor,total_minor,paid_minor,status,occurred_at) values
  ('ccdd0000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001','ccdd0000-0000-4000-8000-000000000003','t77','T77-HOURS',20000,0,0,20000,20000,'posted', now() - interval '1 hour'),
  ('ccdd0000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','t77','T77-TWOLINES',20000,0,0,20000,20000,'posted', now() - interval '1 hour'),
  ('ccdd0000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','t77','T77-RETRY',20000,0,0,20000,20000,'posted', now() - interval '1 hour'),
  ('ccdd0000-0000-4000-8000-000000000013','10000000-0000-4000-8000-000000000001','ccdd0000-0000-4000-8000-000000000004','t77','T77-NOCASH',20000,0,0,20000,20000,'posted', now() - interval '1 hour'),
  ('ccdd0000-0000-4000-8000-000000000014','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','t77','T77-VOID',20000,0,0,20000,20000,'void', now() - interval '1 hour'),
  ('ccdd0000-0000-4000-8000-000000000015','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','t77','T77-OLD',20000,0,0,20000,20000,'posted', now() - interval '60 days');
insert into public.sale_lines(sale_id,variant_id,quantity,unit_price_minor) values
  ('ccdd0000-0000-4000-8000-000000000010','ccdd0000-0000-4000-8000-000000000002',1,20000),
  ('ccdd0000-0000-4000-8000-000000000011','ccdd0000-0000-4000-8000-000000000002',1,10000),
  ('ccdd0000-0000-4000-8000-000000000011','ccdd0000-0000-4000-8000-000000000002',1,10000),
  ('ccdd0000-0000-4000-8000-000000000012','ccdd0000-0000-4000-8000-000000000002',1,20000),
  ('ccdd0000-0000-4000-8000-000000000013','ccdd0000-0000-4000-8000-000000000002',1,20000),
  ('ccdd0000-0000-4000-8000-000000000014','ccdd0000-0000-4000-8000-000000000002',1,20000),
  ('ccdd0000-0000-4000-8000-000000000015','ccdd0000-0000-4000-8000-000000000002',1,20000);

-- ---- 1. the branch's hours ----
select t.login('aaaaaaaa-0000-4000-8000-000000000001');  -- super admin: passes the branch-ownership check
select t.fails(
  $$select public.post_sale_return('ccdd0000-0000-4000-8000-000000000010','T77-1','probe','[{"variantId":"ccdd0000-0000-4000-8000-000000000002","quantity":1}]'::jsonb)$$,
  'OUTSIDE_BRANCH_HOURS', 'a return is refused outside the branch window the admin set');

-- ---- 2. the branch's own invoice ----
select t.login('aaaaaaaa-0000-4000-8000-000000000006');  -- cashier of the second branch
select t.fails(
  $$select public.post_sale_return('ccdd0000-0000-4000-8000-000000000012','T77-2','probe','[{"variantId":"ccdd0000-0000-4000-8000-000000000002","quantity":1}]'::jsonb)$$,
  'FORBIDDEN_BRANCH', 'a branch account cannot return another branch invoice');

-- ---- 3. the paid share, with the same variant on two lines ----
select t.login('aaaaaaaa-0000-4000-8000-000000000003');  -- branch staff of the first branch
select t.ok(
  (public.post_sale_return('ccdd0000-0000-4000-8000-000000000011','T77-3','probe','[{"variantId":"ccdd0000-0000-4000-8000-000000000002","quantity":2}]'::jsonb)) is not null,
  'a return of both units posts');
-- The rows are read as the table owner: a branch account's RLS hides other branches' rows, and this check is about
-- what the function wrote, not about what the caller may see.
select t.logout();
select t.ok(
  (select coalesce(sum(rl.refund_minor),0) from public.return_lines rl join public.returns r on r.id = rl.return_id
    where r.original_sale_id = 'ccdd0000-0000-4000-8000-000000000011') = 20000,
  'two units on two lines refund the 20,000 paid, not 40,000');
select t.ok(
  (select coalesce(sum(m.amount_minor),0) from public.cashbox_movements m
    where m.reference_type = 'return'
      and m.reference_id in (select r.id from public.returns r where r.original_sale_id = 'ccdd0000-0000-4000-8000-000000000011')) = 20000,
  'the refund is booked into the branch cashbox once, at the paid share');

-- ---- 4. more units than were sold and not yet returned ----
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.fails(
  $$select public.post_sale_return('ccdd0000-0000-4000-8000-000000000011','T77-4','probe','[{"variantId":"ccdd0000-0000-4000-8000-000000000002","quantity":1}]'::jsonb)$$,
  'RETURN_EXCEEDS_SOLD', 'a return of units already returned is refused');

-- ---- 5. the same request twice ----
select t.ok(
  public.post_sale_return('ccdd0000-0000-4000-8000-000000000012','T77-5','probe','[{"variantId":"ccdd0000-0000-4000-8000-000000000002","quantity":1}]'::jsonb)
  = public.post_sale_return('ccdd0000-0000-4000-8000-000000000012','T77-5','probe','[{"variantId":"ccdd0000-0000-4000-8000-000000000002","quantity":1}]'::jsonb),
  'the same document number answers with the same return instead of a second one');
select t.ok(
  (select count(*) from public.returns where document_no = 'T77-5') = 1,
  'and only one return document exists for it');

-- ---- 6. a refund with no cashbox ----
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.fails(
  $$select public.post_sale_return('ccdd0000-0000-4000-8000-000000000013','T77-6','probe','[{"variantId":"ccdd0000-0000-4000-8000-000000000002","quantity":1}]'::jsonb)$$,
  'CASHBOX_NOT_CONFIGURED', 'a refund with no active cashbox is refused instead of posted unrecorded');

-- ---- 7. a voided invoice and an expired window ----
select t.fails(
  $$select public.post_sale_return('ccdd0000-0000-4000-8000-000000000014','T77-7','probe','[{"variantId":"ccdd0000-0000-4000-8000-000000000002","quantity":1}]'::jsonb)$$,
  'SALE_IS_VOID', 'a voided invoice cannot be returned');
select t.fails(
  $$select public.post_sale_return('ccdd0000-0000-4000-8000-000000000015','T77-8','probe','[{"variantId":"ccdd0000-0000-4000-8000-000000000002","quantity":1}]'::jsonb)$$,
  'RETURN_WINDOW_EXPIRED', 'a return past the company window is refused');
