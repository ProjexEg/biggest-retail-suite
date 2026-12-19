-- 65: the lines of a purchase receipt travel with the receipt.
--
-- purchase_receipt_lines was guarded by `exists (select 1 from public.purchase_receipts r where r.id = receipt_id ...)`.
-- Inside that subquery `receipt_id` is purchase_receipts' own till id, not the line's: Postgres resolves an
-- unqualified column to the nearest table that has one. The EXISTS was therefore true only when a receipt's primary
-- key happened to equal its till id, which it never does, so every line was hidden from every role. The console's
-- «الأصناف» column read «0 سطر · 0 قطعة» for a receipt that had lines.
--
-- This file writes one receipt with two lines as the owner, then reads it as an admin, as the branch it belongs to,
-- and as another branch.

insert into public.purchase_receipts(id, company_id, branch_id, receipt_id, document_no, supplier_name, occurred_at, total_cost_minor) values
  ('70000000-0000-4000-8000-0000000000a1', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   '70000000-0000-4000-8000-0000000000b1', 'T-RL-1', 'مورد الأسطر', now(), 3000)
on conflict do nothing;

insert into public.models(id, company_id, code, name) values
  ('40000000-0000-4000-8000-0000000000d1', '10000000-0000-4000-8000-000000000001', 'T-RL-1', 'منتج الأسطر')
on conflict do nothing;

insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name) values
  ('50000000-0000-4000-8000-0000000000d1', '40000000-0000-4000-8000-0000000000d1', 'T-RL-1-BLK-M', 1, 'M', 'BLK', 'أسود')
on conflict do nothing;

insert into public.purchase_receipt_lines(receipt_id, variant_id, sku, quantity, unit_cost_minor, cost_after_minor, on_hand_before, on_hand_after) values
  ('70000000-0000-4000-8000-0000000000a1', '50000000-0000-4000-8000-0000000000d1', 'T-RL-1-BLK-M', 2, 1000, 1100, 4, 6),
  ('70000000-0000-4000-8000-0000000000a1', '50000000-0000-4000-8000-0000000000d1', 'T-RL-1-BLK-M', 1, 1000, 1100, 6, 7)
on conflict do nothing;

-- The owner wrote two lines.
select t.ok((select count(*) from public.purchase_receipt_lines where receipt_id = '70000000-0000-4000-8000-0000000000a1') = 2,
  'the delivery has two lines on disk');

-- An admin sees the receipt and both of its lines.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.purchase_receipts where id = '70000000-0000-4000-8000-0000000000a1') = 1,
  'an admin reads the delivery');
select t.ok((select count(*) from public.purchase_receipt_lines where receipt_id = '70000000-0000-4000-8000-0000000000a1') = 2,
  'an admin reads the lines of that delivery');
select t.ok((select coalesce(sum(quantity), 0) from public.purchase_receipt_lines where receipt_id = '70000000-0000-4000-8000-0000000000a1') = 3,
  'the lines carry their quantities, so the column can say «2 سطر · 3 قطعة»');

-- The branch the delivery belongs to reads them too.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.ok((select count(*) from public.purchase_receipt_lines where receipt_id = '70000000-0000-4000-8000-0000000000a1') = 2,
  'the branch that received the delivery reads its lines');

-- Another branch does not.
select t.login('aaaaaaaa-0000-4000-8000-000000000006');
select t.ok((select count(*) from public.purchase_receipt_lines where receipt_id = '70000000-0000-4000-8000-0000000000a1') = 0,
  'another branch reads no line of that delivery');

select t.logout();
