-- 66: the warehouse receives a supplier delivery too.
--
-- A delivery could only be booked to a branch, so the office that runs the central warehouse posted the goods as an
-- "intake without a supplier" and lost the supplier, the document number and the unit cost. A receipt now carries the
-- place it landed on (location_id) and a NULL branch when that place is the warehouse.
--
-- What this file holds down: the document is written, the goods move on the warehouse shelf, the idempotency key still
-- works per place, a branch account sees none of it, and the per-branch cost ledger is not polluted with a NULL branch.

insert into public.locations(id, company_id, branch_id, name, kind) values
  ('30000000-0000-4000-8000-0000000000e1', '10000000-0000-4000-8000-000000000001', null, 'المخزن الرئيسي للتوريد', 'main_warehouse')
on conflict do nothing;

insert into public.models(id, company_id, code, name) values
  ('40000000-0000-4000-8000-0000000000e1', '10000000-0000-4000-8000-000000000001', 'T-WH-1', 'منتج المخزن')
on conflict do nothing;

insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name) values
  ('50000000-0000-4000-8000-0000000000e1', '40000000-0000-4000-8000-0000000000e1', 'T-WH-1-BLK-M', 1, 'M', 'BLK', 'أسود')
on conflict do nothing;

select t.login('aaaaaaaa-0000-4000-8000-000000000001');

select t.ok(
  (public.console_post_delivery(null, 'T-WH-1', 'مورد المخزن', now(),
     jsonb_build_array(jsonb_build_object('variantId', '50000000-0000-4000-8000-0000000000e1', 'quantity', 4, 'unitCostMinor', 2500)),
     null, '70000000-0000-4000-8000-0000000000f1'::uuid, '30000000-0000-4000-8000-0000000000e1'::uuid))->>'applied' = 'true',
  'the warehouse can receive a delivery from a supplier');

select t.ok(
  (select branch_id is null and location_id = '30000000-0000-4000-8000-0000000000e1'
     from public.purchase_receipts where document_no = 'T-WH-1'),
  'the delivery carries the warehouse as its place and no branch');

select t.ok(
  (select count(*) from public.purchase_receipt_lines l join public.purchase_receipts r on r.id = l.receipt_id
    where r.document_no = 'T-WH-1' and l.quantity = 4 and l.unit_cost_minor = 2500) = 1,
  'the line keeps its quantity and unit cost');

select t.ok(public.on_hand_at('30000000-0000-4000-8000-0000000000e1', '50000000-0000-4000-8000-0000000000e1') = 4,
  'the goods moved onto the warehouse shelf');

select t.ok(not exists (select 1 from public.variant_costs where branch_id is null),
  'the per-branch cost ledger gets no NULL-branch row');

select t.ok(
  (public.console_post_delivery(null, 'T-WH-1', 'مورد المخزن', now(),
     jsonb_build_array(jsonb_build_object('variantId', '50000000-0000-4000-8000-0000000000e1', 'quantity', 4, 'unitCostMinor', 2500)),
     null, '70000000-0000-4000-8000-0000000000f1'::uuid, '30000000-0000-4000-8000-0000000000e1'::uuid))->>'applied' = 'false',
  'the same key twice is the same document, not a second delivery');

select t.ok(public.on_hand_at('30000000-0000-4000-8000-0000000000e1', '50000000-0000-4000-8000-0000000000e1') = 4,
  'the second attempt moved no stock');

select t.fails($$select public.console_post_delivery(null, 'T-WH-1', 'مورد المخزن', now(),
     jsonb_build_array(jsonb_build_object('variantId', '50000000-0000-4000-8000-0000000000e1', 'quantity', 1, 'unitCostMinor', 2500)),
     null, '70000000-0000-4000-8000-0000000000f2'::uuid, '30000000-0000-4000-8000-0000000000e1'::uuid)$$,
  'DUPLICATE_DOCUMENT_NUMBER', 'a document number already used on that shelf is refused');

select t.fails($$select public.console_post_delivery(null, 'T-WH-2', 'مورد المخزن', now(),
     jsonb_build_array(jsonb_build_object('variantId', '50000000-0000-4000-8000-0000000000e1', 'quantity', 1, 'unitCostMinor', 2500)),
     null, '70000000-0000-4000-8000-0000000000f3'::uuid, '30000000-0000-4000-8000-0000000000ff'::uuid)$$,
  'INVALID_LOCATION', 'a place that is not this company is refused');

-- A receipt booked before 0250 carries no location_id. A resend of that document must be recognised as the same
-- document, not die on the unique index with a raw database error.
select t.logout();
insert into public.purchase_receipts(id, company_id, branch_id, receipt_id, document_no, supplier_name, occurred_at, total_cost_minor, location_id)
values ('70000000-0000-4000-8000-0000000000a2', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        '70000000-0000-4000-8000-0000000000f4', 'T-OLD-1', 'مورد قديم', now(), 0, null)
on conflict do nothing;

select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.ok(
  (public.console_post_delivery('20000000-0000-4000-8000-000000000001', 'T-OLD-1', 'مورد قديم', now(),
     jsonb_build_array(jsonb_build_object('variantId', '50000000-0000-4000-8000-0000000000e1', 'quantity', 1, 'unitCostMinor', 2500)),
     null, '70000000-0000-4000-8000-0000000000f4'::uuid))->>'applied' = 'false',
  'a resend of a receipt booked before 0250 is recognised as the same document');

-- A branch account sees none of it: the warehouse is not a branch.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.ok((select count(*) from public.purchase_receipts where document_no = 'T-WH-1') = 0,
  'a branch account does not read a warehouse delivery');

select t.logout();
