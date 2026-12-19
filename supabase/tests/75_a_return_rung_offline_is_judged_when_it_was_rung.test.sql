-- 75: a return rung inside the window at the till is not refused because the branch came back online later.
--
-- 0190 put the return window on the row, comparing the sale's date with now() - the moment of the insert. For a till
-- that was offline that moment is the sync, so a return rung on day 13 of a 14-day window and synced on day 15 was
-- quarantined: the refund left the drawer, the goods went back on the shelf, and the office saw neither. 0268 judges the
-- row by its own created_at, which the outbox now fills with the till's occurredAt.
--
-- Both directions are asserted: inside the window passes, outside it is still refused.

do $$
declare
  v_company uuid;
  v_branch uuid;
  v_cashier uuid := gen_random_uuid();
  v_location uuid;
  v_model uuid := 'cc000000-0000-4000-8000-000000000001';
  v_variant uuid := 'cc000000-0000-4000-8000-000000000002';
  v_device uuid := 'cc000000-0000-4000-8000-000000000003';
  v_shift uuid := 'cc000000-0000-4000-8000-000000000004';
  v_box uuid := 'cc000000-0000-4000-8000-000000000005';
  v_old_sale uuid := 'cc000000-0000-4000-8000-000000000006';
  v_ancient_sale uuid := 'cc000000-0000-4000-8000-000000000007';
  v_return uuid := 'cc000000-0000-4000-8000-000000000008';
  v_return_bad uuid := 'cc000000-0000-4000-8000-000000000009';
  v_rung timestamptz := now() - interval '2 days';
  v_row record;
begin
  -- Read the branch and its location from the data: a test pinned to one uuid only runs on the database it was written
  -- on. MAIN is a closed tombstone on production, so a fixed id there would fail on a healthy system.
  select b.company_id, b.id, l.id into v_company, v_branch, v_location
    from public.locations l
    join public.branches b on b.id = l.branch_id
   where l.kind = 'branch' and l.active and b.active
   order by b.company_id, b.name, l.name
   limit 1;
  perform t.ok(v_branch is not null and v_location is not null, 'a live branch with a live location exists to run this on');

  insert into auth.users(id, email) values (v_cashier, 'ret-window-' || v_cashier || '@test.local');
  insert into public.profiles(id, company_id, branch_id, full_name, role)
  values (v_cashier, v_company, v_branch, 'كاشير مهلة المرتجع', 'cashier');

  insert into public.models(id, company_id, code, name, base_price_minor, active)
  values (v_model, v_company, 'RET-WINDOW-1', 'موديل مهلة المرتجع', 10000, true);
  insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name, active, price_minor)
  values (v_variant, v_model, 'RET-WINDOW-1-BLK-L', 1, 'L', 'BLK', 'أسود', true, 10000);
  insert into public.sync_devices(id, company_id, branch_id, token_hash, active)
  values (v_device, v_company, v_branch, 'ret-window-device', true);
  insert into public.cashboxes(id, company_id, branch_id, name, active)
  values (v_box, v_company, v_branch, 'درج مهلة المرتجع', true);
  insert into public.cash_shifts(id, branch_id, device_id, cashier_id, opened_at, opening_cash_minor)
  values (v_shift, v_branch, v_device, v_cashier, now() - interval '1 day', 0);

  insert into public.sales(id, company_id, branch_id, device_id, invoice_no, subtotal_minor, discount_minor, tax_minor,
                           total_minor, paid_minor, status, occurred_at)
  values (v_old_sale, v_company, v_branch, v_device, 'INV-WINDOW-15', 10000, 0, 0, 10000, 10000, 'posted', now() - interval '15 days'),
         (v_ancient_sale, v_company, v_branch, v_device, 'INV-WINDOW-30', 10000, 0, 0, 10000, 10000, 'posted', now() - interval '30 days');
  insert into public.sale_lines(sale_id, variant_id, quantity, unit_price_minor)
  values (v_old_sale, v_variant, 1, 10000), (v_ancient_sale, v_variant, 1, 10000);

  -- A: rung on day 13 of a 14-day window, synced on day 15.
  insert into public.outbox(id, company_id, branch_id, device_id, event_type, payload, created_at)
  values (gen_random_uuid(), v_company, v_branch, v_device, 'return.posted',
          jsonb_build_object('returnId', v_return, 'saleId', v_old_sale, 'documentNo', 'RET-WINDOW-1', 'reason', 'مقاس',
                             'occurredAt', v_rung,
                             'lines', jsonb_build_array(jsonb_build_object('variantId', v_variant, 'quantity', 1, 'refundMinor', 10000))),
          v_rung);
  -- B: rung on day 28, genuinely outside the window.
  insert into public.outbox(id, company_id, branch_id, device_id, event_type, payload, created_at)
  values (gen_random_uuid(), v_company, v_branch, v_device, 'return.posted',
          jsonb_build_object('returnId', v_return_bad, 'saleId', v_ancient_sale, 'documentNo', 'RET-WINDOW-2', 'reason', 'مقاس',
                             'occurredAt', v_rung,
                             'lines', jsonb_build_array(jsonb_build_object('variantId', v_variant, 'quantity', 1, 'refundMinor', 10000))),
          v_rung);

  perform public.process_branch_outbox(v_branch, v_device::text);

  select id, created_at into v_row from public.returns where id = v_return;
  perform t.ok(v_row.id is not null, 'the return rung inside the window reaches the cloud');
  perform t.ok(v_row.created_at = v_rung, 'and it carries the time it was rung, not the time it synced');
  perform t.ok(not exists (select 1 from public.returns where id = v_return_bad), 'a return outside the window is still refused');
  perform t.ok(exists (select 1 from public.outbox where quarantined_at is not null and error = 'RETURN_WINDOW_EXPIRED'),
               'and it is quarantined with the reason the cashier can be told');
end $$;
