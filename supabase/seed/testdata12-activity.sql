do $$
declare
  c uuid := '10000000-0000-4000-8000-000000000001';
  cairo uuid := 'd3000000-0000-4000-8000-000000000002';
  alex  uuid := 'd3000000-0000-4000-8000-000000000003';
  tanta uuid := 'd3000000-0000-4000-8000-000000000004';
  loc uuid; bloc uuid; saleid uuid; tid uuid; k int; suffix text; total bigint;
begin
  -- customers, clearly labelled
  insert into customers(company_id, phone_normalized, name, phone_last4, governorate, notes)
  select c, 'testdata12-'||g, 'عميل تجريبي TESTDATA-12 #'||g, '000'||g, 'القاهرة', 'TESTDATA-12'
  from generate_series(1,3) g
  on conflict do nothing;

  -- one sale per branch from that branch's own seeded variants, training so no real report moves
  foreach loc in array array[cairo, alex, tanta] loop
    suffix := substr(loc::text, -1);
    bloc := (select branch_id from locations where id = loc);
    select coalesce(sum(x.price),0) into total from (
      select coalesce(v.price_minor, m.base_price_minor) price
      from variants v join models m on m.id = v.model_id join stock_movements s on s.variant_id = v.id
      where m.code like 'TESTDATA-12%' and s.location_id = loc limit 2) x;
    insert into sales(company_id, branch_id, device_id, invoice_no, subtotal_minor, total_minor, paid_minor, training, occurred_at)
      values (c, bloc, 'TESTDATA-12', 'TESTDATA-12-'||suffix, total, total, total, true, now())
      returning id into saleid;
    insert into sale_lines(sale_id, variant_id, quantity, unit_price_minor)
      select saleid, v.id, 1, coalesce(v.price_minor, m.base_price_minor)
      from variants v join models m on m.id = v.model_id join stock_movements s on s.variant_id = v.id
      where m.code like 'TESTDATA-12%' and s.location_id = loc limit 2;
    insert into stock_movements(company_id, location_id, variant_id, kind, quantity_delta, reason, reference_type, reference_id)
      select c, loc, variant_id, 'sale', -quantity, 'TESTDATA-12 بيع تجريبي', 'sale', saleid
      from sale_lines where sale_id = saleid;
    insert into returns(original_sale_id, branch_id, document_no, reason)
      values (saleid, bloc, 'TESTDATA-12-R-'||suffix, 'TESTDATA-12 مرتجع تجريبي');
  end loop;

  -- expenses, two per branch
  insert into expenses(company_id, branch_id, category, amount_minor, description, created_at)
  select c, l.branch_id, e.cat, e.amt, 'TESTDATA-12 مصروف تجريبي', now()
  from locations l
  cross join (values ('كهرباء', 45000), ('شحن وتوصيل', 22000)) as e(cat, amt)
  where l.id in (cairo, alex, tanta);

  -- transfers in four different statuses, marked by document number
  for k in 1..4 loop
    insert into transfers(company_id, document_no, from_location, to_location, status)
      values (c, 'TESTDATA-12-T'||k,
              case k when 1 then alex when 2 then tanta when 3 then cairo else alex end,
              case k when 1 then cairo when 2 then alex when 3 then tanta else tanta end,
              case k when 1 then 'draft' when 2 then 'approved' when 3 then 'in_transit' else 'completed' end::transfer_status)
      returning id into tid;
    insert into transfer_lines(transfer_id, variant_id, quantity_sent, quantity_received)
      select tid, v.id, 2, case when k = 4 then 2 else 0 end
      from variants v join models m on m.id = v.model_id
      where m.code like 'TESTDATA-12%' limit 1;
  end loop;
end $$;
