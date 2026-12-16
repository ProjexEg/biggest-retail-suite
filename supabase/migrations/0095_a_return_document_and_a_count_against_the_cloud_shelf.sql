-- 0095 — the supplier-return document number, and a count checked against the cloud's own shelf.
--
-- 1. The branch is adding documentNo to stock.supplier_returned. It arrives one event per variant, so the document number is
--    what lets the office group four variants back into the one return it was. Nullable now, accepted as soon as it starts
--    arriving; nothing waits on it.
-- 2. A count carried only the till's `expected`. When the till's shelf figure is stale, the count is taken against a number
--    the cloud never had, and the difference between the two was invisible. Each line now records the cloud's own on-hand at
--    the moment the count is processed, and the count row counts how many lines disagreed and by how much at worst. The
--    on-hand still moves by the till's delta: the shelf was counted, so the count stands. The disagreement is recorded.

alter table public.supplier_returns add column if not exists document_no text;
create index if not exists supplier_returns_document_idx on public.supplier_returns(branch_id, document_no);

alter table public.stock_count_lines add column if not exists cloud_on_hand integer;
alter table public.stock_counts add column if not exists stale_lines integer not null default 0;
alter table public.stock_counts add column if not exists stale_max_diff integer;

create or replace function public.apply_stock_supplier_returned(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_return uuid := nullif(p_payload->>'returnId','')::uuid;
  v_variant uuid := nullif(p_payload->>'variantId','')::uuid;
  v_qty int := (p_payload->>'quantity')::int;
  v_doc text := nullif(btrim(coalesce(p_payload->>'documentNo','')),'');
  v_cost bigint; v_id uuid;
begin
  if v_return is null or v_variant is null then raise exception 'INVALID_RETURN'; end if;
  if v_qty is null or v_qty < 1 or v_qty > 100000 then raise exception 'INVALID_QUANTITY'; end if;
  if exists (select 1 from public.supplier_returns where branch_id = p_branch and return_id = v_return and variant_id = v_variant) then
    return jsonb_build_object('applied', false, 'reason', 'duplicate');
  end if;
  if not exists (select 1 from public.variants v join public.models m on m.id = v.model_id
                  where v.id = v_variant and m.company_id = p_company) then raise exception 'INVALID_VARIANT'; end if;
  select cost_minor into v_cost from public.variant_costs where branch_id = p_branch and variant_id = v_variant;
  insert into public.supplier_returns (company_id, branch_id, return_id, variant_id, quantity, reason, occurred_at,
      cashier_name, cashier_id, cost_minor, device_id, document_no)
  values (p_company, p_branch, v_return, v_variant, v_qty, p_payload->>'reason',
      coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), p_payload->>'cashierName',
      nullif(p_payload->>'cashierId','')::uuid, v_cost, p_device, v_doc)
  returning id into v_id;
  insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
      reference_type, reference_id, device_id, created_at, reason)
  values (p_company, p_location, v_variant, 'supplier_return', -v_qty, 'supplier_return', v_id, p_device,
      coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), p_payload->>'reason');
  insert into public.audit_logs (company_id, branch_id, action, entity, entity_id, after_data)
  values (p_company, p_branch, 'stock.supplier_returned', 'supplier_return', v_id::text,
    jsonb_build_object('variantId', v_variant, 'quantity', v_qty, 'reason', p_payload->>'reason',
                       'costMinor', v_cost, 'documentNo', v_doc, 'cashierName', p_payload->>'cashierName'));
  return jsonb_build_object('applied', true, 'supplierReturn', v_id, 'costMinor', v_cost, 'documentNo', v_doc);
end $$;

create or replace function public.apply_stock_counted(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_count uuid := nullif(p_payload->>'countId','')::uuid;
  v_id uuid; line jsonb; rec record; v_variant uuid; v_expected int; v_counted int; v_delta int; v_cloud int;
  v_lines int := 0; v_adjustments int := 0; v_stale int := 0; v_max_diff int := 0; v_diff int;
begin
  if v_count is null then raise exception 'INVALID_COUNT_ID'; end if;
  if jsonb_typeof(p_payload->'lines') <> 'array' or jsonb_array_length(p_payload->'lines') < 1 then raise exception 'INVALID_LINES'; end if;
  if exists (select 1 from public.stock_counts where branch_id = p_branch and count_id = v_count) then
    return jsonb_build_object('applied', false, 'reason', 'duplicate');
  end if;
  insert into public.stock_counts (company_id, branch_id, count_id, reason, occurred_at, cashier_name, cashier_id, device_id)
  values (p_company, p_branch, v_count, p_payload->>'reason',
      coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), p_payload->>'cashierName',
      nullif(p_payload->>'cashierId','')::uuid, p_device)
  returning id into v_id;

  -- First pass: store every line and read the cloud's shelf for it. Nothing moves yet, so every line is compared against the
  -- same shelf the count started from, even when one document carries two lines for the same variant.
  for line in select * from jsonb_array_elements(p_payload->'lines') loop
    v_variant := nullif(line->>'variantId','')::uuid;
    v_expected := (line->>'expected')::int;
    v_counted := (line->>'counted')::int;
    v_delta := (line->>'delta')::int;
    if v_variant is null or v_expected is null or v_counted is null then raise exception 'INVALID_COUNT_LINE'; end if;
    if v_delta is distinct from v_counted - v_expected then raise exception 'COUNT_DELTA_MISMATCH'; end if;
    if not exists (select 1 from public.variants v join public.models m on m.id = v.model_id
                    where v.id = v_variant and m.company_id = p_company) then raise exception 'INVALID_VARIANT'; end if;
    v_cloud := public.on_hand_at(p_location, v_variant);
    insert into public.stock_count_lines (count_id, variant_id, expected, counted, delta, cloud_on_hand)
    values (v_id, v_variant, v_expected, v_counted, v_delta, v_cloud);
    v_lines := v_lines + 1;
    if v_cloud is distinct from v_expected then
      v_diff := v_expected - v_cloud;
      v_stale := v_stale + 1;
      if abs(v_diff) > abs(v_max_diff) then v_max_diff := v_diff; end if;
    end if;
  end loop;

  -- Second pass: the on-hand moves by the till's delta, and only that. A zero line is stored and moves nothing.
  for rec in select variant_id, delta from public.stock_count_lines where count_id = v_id and delta <> 0 loop
    insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
        reference_type, reference_id, device_id, created_at, reason)
    values (p_company, p_location, rec.variant_id, 'count_adjustment', rec.delta, 'stock_count', v_id, p_device,
        coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), p_payload->>'reason');
    v_adjustments := v_adjustments + 1;
  end loop;

  update public.stock_counts set stale_lines = v_stale, stale_max_diff = case when v_stale > 0 then v_max_diff else null end
   where id = v_id;
  insert into public.audit_logs (company_id, branch_id, action, entity, entity_id, after_data)
  values (p_company, p_branch, 'stock.counted', 'stock_count', v_id::text,
    jsonb_build_object('reason', p_payload->>'reason', 'lines', v_lines, 'adjustments', v_adjustments,
                       'staleLines', v_stale, 'staleMaxDiff', v_max_diff, 'cashierName', p_payload->>'cashierName'));
  return jsonb_build_object('applied', true, 'stockCount', v_id, 'lines', v_lines, 'adjustments', v_adjustments,
    'staleLines', v_stale, 'staleMaxDiff', case when v_stale > 0 then v_max_diff else null end);
end $$;

revoke all on function public.apply_stock_supplier_returned(uuid,uuid,uuid,text,jsonb) from public, anon, authenticated;
revoke all on function public.apply_stock_counted(uuid,uuid,uuid,text,jsonb) from public, anon, authenticated;
