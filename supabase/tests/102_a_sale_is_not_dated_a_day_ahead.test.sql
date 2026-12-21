-- 102: a sale dated more than a day ahead is refused, and a clock a few hours fast still trades.
--
-- 0294: ten invoices on this database were dated days ahead - the furthest on 27 December, 17,595.00 EGP of revenue
-- that had not happened - because the sale's occurred_at comes from the device's own clock and nothing read it. The
-- guard is loose on purpose: a till a few hours fast is a working till, so only a sale more than a day ahead is
-- refused, with a code the console turns into words for the branch.
select t.logout();

-- 0294: a clock days out is refused, a clock a few hours fast still trades.
select t.fails($$insert into public.sales(id, company_id, branch_id, device_id, invoice_no, subtotal_minor, discount_minor, tax_minor, total_minor, paid_minor, status, occurred_at)
  values ('00000000-0000-4000-8000-00000000098c', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-98', 'INV-98-AHEAD', 1000, 0, 0, 1000, 1000, 'posted', now() + interval '2 days')$$,
  'SALE_DATED_AHEAD', 'a sale dated two days ahead is refused');
insert into public.sales(id, company_id, branch_id, device_id, invoice_no, subtotal_minor, discount_minor, tax_minor, total_minor, paid_minor, status, occurred_at)
values ('00000000-0000-4000-8000-00000000098d', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-98', 'INV-98-SOON', 1000, 0, 0, 1000, 1000, 'posted', now() + interval '20 hours');
select t.ok(exists (select 1 from public.sales where invoice_no = 'INV-98-SOON'), 'a sale twenty hours ahead is written: a till a few hours fast still trades');
select t.ok(not exists (select 1 from public.sales where invoice_no = 'INV-98-AHEAD'), 'and the refused sale left nothing behind');
