-- 73: the whole life of a shipment that comes back (0260).
--
-- Dispatch takes the quantity out of the sender, receiving puts what arrived into the receiver, and the return puts the
-- rest back where it started. Before 0260 a transfer in transit had no way back: out of the sender's ledger, never in
-- anyone else's. This walks the whole thing once, on real rows, and checks the shelf after each step.

select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000001');

-- A warehouse and a branch, and a piece on the warehouse shelf to send.
create temp table tr_fixture as
select (select id from public.locations where kind = 'main_warehouse' and active order by id limit 1) as wh,
       (select id from public.locations where kind = 'branch' and active order by id limit 1) as br,
       (select variant_id from public.stock_movements order by created_at limit 1) as variant;

select t.ok((select wh is not null and br is not null and variant is not null from tr_fixture),
  'a warehouse, a branch and a piece to move exist');

-- The shelf may already hold this piece, so every step is measured against where it started, not against zero.
create temp table tr_base as select
  (select coalesce(sum(quantity_delta),0) from public.stock_movements
    where location_id = (select wh from tr_fixture) and variant_id = (select variant from tr_fixture)) as wh,
  (select coalesce(sum(quantity_delta),0) from public.stock_movements
    where location_id = (select br from tr_fixture) and variant_id = (select variant from tr_fixture)) as br;

select public.post_stock_adjustment((select wh from tr_fixture), 'TEST-73', 'رصيد اختبار التحويل',
  jsonb_build_array(jsonb_build_object('variantId', (select variant from tr_fixture), 'quantityDelta', 50)));

create temp table tr_id as select public.create_stock_transfer(
  (select wh from tr_fixture), (select br from tr_fixture), 'TR-TEST-73',
  jsonb_build_array(jsonb_build_object('variantId', (select variant from tr_fixture), 'quantity', 5))) as id;

select t.ok((select id is not null from tr_id), 'the transfer is created');

select public.approve_stock_transfer((select id from tr_id));
select t.ok((select status = 'approved' from public.transfers where id = (select id from tr_id)), 'the sender approves it');

select public.dispatch_stock_transfer((select id from tr_id));
select t.ok((select status = 'in_transit' from public.transfers where id = (select id from tr_id)),
  'dispatch puts it on the road');
select t.ok((select coalesce(sum(quantity_delta),0) from public.stock_movements
              where location_id = (select wh from tr_fixture) and variant_id = (select variant from tr_fixture))
            = (select wh from tr_base) + 45,
  'and takes the five off the sender');

-- Two of the five arrive; the rest never does.
select public.receive_stock_transfer((select id from tr_id),
  jsonb_build_array(jsonb_build_object('variantId', (select variant from tr_fixture), 'quantity', 2)));
select t.ok((select status = 'partially_received' from public.transfers where id = (select id from tr_id)),
  'a partial delivery leaves the transfer open');

-- The remaining three come back to the warehouse.
select public.return_stock_transfer((select id from tr_id), 'التحويل ضاع في الطريق');
select t.ok((select status = 'cancelled' from public.transfers where id = (select id from tr_id)),
  'the return closes the transfer');
select t.ok((select coalesce(sum(quantity_delta),0) from public.stock_movements
              where location_id = (select wh from tr_fixture) and variant_id = (select variant from tr_fixture))
            = (select wh from tr_base) + 48,
  'the three that never arrived are back on the sender''s shelf');
select t.ok((select coalesce(sum(quantity_delta),0) from public.stock_movements
              where location_id = (select br from tr_fixture) and variant_id = (select variant from tr_fixture))
            = (select br from tr_base) + 2,
  'and the two that did arrive stay where they arrived');

-- A second return would take the same three out of thin air.
select t.fails(format($$select public.return_stock_transfer(%L, 'مرة تانية')$$, (select id from tr_id)),
  'INVALID_TRANSFER_STATE', 'a second return is refused');

select t.ok((select count(*) from public.audit_logs
              where entity = 'transfer' and entity_id = (select id from tr_id)::text
                and action = 'transfer.returned_to_sender') = 1,
  'and the return is on the audit trail');

select t.logout();
