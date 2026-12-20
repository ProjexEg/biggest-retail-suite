-- 0250: the warehouse receives a delivery too.
--
-- A supplier delivery could only be booked to a branch: purchase_receipts.branch_id was NOT NULL and
-- console_post_delivery resolved the shelf from the branch (console_branch_location). The office that runs the central
-- warehouse therefore could not record what the supplier actually delivered there - it had to post the goods as an
-- "intake without a supplier", which loses the supplier, the document number and the unit cost.
--
-- A receipt now belongs to a *place*: location_id is the shelf the goods landed on, and branch_id is kept for the
-- branch that owns it and stays NULL when the place is the warehouse. Everything that scoped receipts by branch keeps
-- working: a branch still reads only its own (a NULL branch matches no branch), admins and the warehouse read all.
--
-- Safe to run more than once.

begin;

alter table public.purchase_receipts alter column branch_id drop not null;
alter table public.purchase_receipts add column if not exists location_id uuid references public.locations(id) on delete set null;
create index if not exists purchase_receipts_location_idx on public.purchase_receipts(location_id);

-- The two unique keys are per branch, and a NULL branch never collides in a unique index: a warehouse receipt would
-- lose both guards - the till's own id as the idempotency key, and the document number. These partial indexes hold
-- them per place instead.
create unique index if not exists purchase_receipts_place_receipt_key
  on public.purchase_receipts(location_id, receipt_id) where branch_id is null;
create unique index if not exists purchase_receipts_place_document_key
  on public.purchase_receipts(location_id, document_no) where branch_id is null;

-- apply_stock_received: carry the place on the document, and keep the cost ledger per branch.
--
-- variant_costs is keyed by branch, and a NULL branch would never collide on (branch_id, variant_id): a warehouse
-- receipt would have written a fresh cost row on every delivery. The document still keeps the weighted cost it
-- computed on each line (cost_after_minor), so the paper says what the goods cost; only the per-branch ledger is
-- skipped, because the warehouse is not a branch.
create or replace function public.apply_stock_received(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_receipt uuid := nullif(p_payload->>'receiptId','')::uuid;
  v_doc text := btrim(coalesce(p_payload->>'documentNo',''));
  v_supplier_name text := nullif(btrim(coalesce(p_payload->>'supplier','')),'');
  v_place uuid := nullif(p_payload->>'locationId','')::uuid;
  v_supplier uuid; v_id uuid; v_total bigint := 0; line jsonb;
  v_variant uuid; v_qty int; v_unit bigint; v_on_hand int; v_cost_before bigint; v_cost_after bigint;
begin
  if v_receipt is null then raise exception 'INVALID_RECEIPT_ID'; end if;
  if v_doc = '' then raise exception 'INVALID_DOCUMENT_NUMBER'; end if;
  if jsonb_typeof(p_payload->'lines') <> 'array' or jsonb_array_length(p_payload->'lines') < 1 then raise exception 'INVALID_LINES'; end if;
  -- A receipt written before this migration has no location_id: for a branch receipt that means "the branch's own
  -- shelf", so the same key still answers "already recorded" instead of dying on the unique index.
  if exists (select 1 from public.purchase_receipts
              where receipt_id = v_receipt
                and branch_id is not distinct from p_branch
                and (location_id is not distinct from v_place or (location_id is null and p_branch is not null))) then
    return jsonb_build_object('applied', false, 'reason', 'duplicate');
  end if;
  if v_supplier_name is not null then
    insert into public.suppliers (company_id, name) values (p_company, v_supplier_name)
    on conflict (company_id, name) do update set updated_at = now()
    returning id into v_supplier;
  end if;
  insert into public.purchase_receipts (company_id, branch_id, location_id, receipt_id, document_no, supplier_id, supplier_name,
      occurred_at, cashier_name, cashier_id, device_id)
  values (p_company, p_branch, v_place, v_receipt, v_doc, v_supplier, v_supplier_name,
      coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), p_payload->>'cashierName',
      nullif(p_payload->>'cashierId','')::uuid, p_device)
  returning id into v_id;
  for line in select * from jsonb_array_elements(p_payload->'lines') loop
    v_variant := nullif(line->>'variantId','')::uuid;
    v_qty := (line->>'quantity')::int;
    v_unit := (line->>'unitCostMinor')::bigint;
    if v_qty is null or v_qty < 1 or v_qty > 100000 then raise exception 'INVALID_QUANTITY'; end if;
    if v_unit is null or v_unit < 0 then raise exception 'INVALID_UNIT_COST'; end if;
    if not exists (select 1 from public.variants v join public.models m on m.id = v.model_id
                    where v.id = v_variant and m.company_id = p_company) then raise exception 'INVALID_VARIANT'; end if;
    v_on_hand := public.on_hand_at(p_location, v_variant);
    if p_branch is not null then
      select cost_minor into v_cost_before from public.variant_costs where branch_id = p_branch and variant_id = v_variant;
    end if;
    v_cost_after := public.weighted_cost_after(v_on_hand, v_cost_before, v_qty, v_unit);
    insert into public.purchase_receipt_lines (receipt_id, variant_id, sku, quantity, unit_cost_minor,
        cost_before_minor, cost_after_minor, till_cost_after_minor, on_hand_before, on_hand_after)
    values (v_id, v_variant, line->>'sku', v_qty, v_unit, v_cost_before, v_cost_after,
        nullif(line->>'costAfter','')::bigint, v_on_hand, v_on_hand + v_qty);
    insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
        reference_type, reference_id, device_id, created_at, reason)
    values (p_company, p_location, v_variant, 'purchase', v_qty, 'purchase_receipt', v_id, p_device,
        coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), 'توريد ' || v_doc);
    if p_branch is not null then
      insert into public.variant_costs (company_id, branch_id, variant_id, cost_minor)
      values (p_company, p_branch, v_variant, v_cost_after)
      on conflict (branch_id, variant_id) do update set cost_minor = excluded.cost_minor, updated_at = now();
    end if;
    v_total := v_total + v_qty::bigint * v_unit;
  end loop;
  update public.purchase_receipts set total_cost_minor = v_total where id = v_id;
  insert into public.audit_logs (company_id, branch_id, action, entity, entity_id, after_data)
  values (p_company, p_branch, 'stock.received', 'purchase_receipt', v_id::text,
    jsonb_build_object('documentNo', v_doc, 'supplier', v_supplier_name, 'totalCostMinor', v_total,
                       'cashierName', p_payload->>'cashierName'));
  return jsonb_build_object('applied', true, 'receipt', v_id, 'totalCostMinor', v_total);
end $$;

-- console_post_delivery gains the place: p_location names the shelf (branch or warehouse). When it is given the
-- branch comes from the shelf, so a warehouse delivery carries no branch at all.
drop function if exists public.console_post_delivery(uuid,text,text,timestamptz,jsonb,text,uuid);

create or replace function public.console_post_delivery(
  p_branch uuid, p_document_no text, p_supplier text, p_occurred_at timestamptz, p_lines jsonb,
  p_reason text default null, p_client_key uuid default null, p_location uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  c uuid := public.current_company_id();
  loc uuid; v_branch uuid; doc text; res jsonb; rid uuid; v_key uuid := coalesce(p_client_key, gen_random_uuid());
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') or not public.has_permission('stock.intake') then
    raise exception 'FORBIDDEN';
  end if;
  if p_location is not null then
    select l.id, l.branch_id into loc, v_branch
      from public.locations l
     where l.id = p_location and l.company_id = c and l.active;
    if loc is null then raise exception 'INVALID_LOCATION'; end if;
  else
    v_branch := p_branch;
    if not exists (select 1 from public.branches where id = v_branch and company_id = c and active) then raise exception 'INVALID_BRANCH'; end if;
    loc := public.console_branch_location(v_branch);
    if loc is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 then raise exception 'INVALID_LINES'; end if;
  -- The same key twice is the same document: answer with the one that exists instead of writing a second.
  -- Older receipts carry no location_id; for a branch receipt that is the branch's shelf, so a resend of a document
  -- booked before this migration is recognised as the same document rather than failing on the unique index.
  if exists (select 1 from public.purchase_receipts
              where receipt_id = v_key and branch_id is not distinct from v_branch
                and (location_id is not distinct from loc or (location_id is null and v_branch is not null))) then
    select id, document_no into rid, doc from public.purchase_receipts
     where receipt_id = v_key and branch_id is not distinct from v_branch
       and (location_id is not distinct from loc or (location_id is null and v_branch is not null));
    return jsonb_build_object('applied', false, 'reason', 'duplicate', 'receipt', rid, 'documentNo', doc);
  end if;
  doc := coalesce(nullif(btrim(coalesce(p_document_no,'')),''), public.next_document_no('SUP'));
  -- A document number already used in this branch (or on this shelf) is a refusal a person can read, not a unique-index message.
  if exists (select 1 from public.purchase_receipts
              where document_no = doc and branch_id is not distinct from v_branch
                and (location_id is not distinct from loc or (location_id is null and v_branch is not null))) then
    raise exception 'DUPLICATE_DOCUMENT_NUMBER';
  end if;
  res := public.apply_stock_received(c, v_branch, loc, null, jsonb_build_object(
    'receiptId', v_key, 'documentNo', doc, 'supplier', p_supplier, 'locationId', loc,
    'lines', p_lines, 'occurredAt', coalesce(p_occurred_at, now()), 'cashierName', null, 'cashierId', null));
  rid := (res->>'receipt')::uuid;
  update public.purchase_receipts set source = 'console' where id = rid;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, v_branch, auth.uid(), 'stock.received.console', 'purchase_receipt', rid::text,
    jsonb_build_object('documentNo', doc, 'supplier', p_supplier, 'lines', p_lines, 'reason', p_reason, 'clientKey', v_key, 'location', loc));
  return res || jsonb_build_object('documentNo', doc);
end $$;

revoke all on function public.console_post_delivery(uuid,text,text,timestamptz,jsonb,text,uuid,uuid) from public, anon;
grant execute on function public.console_post_delivery(uuid,text,text,timestamptz,jsonb,text,uuid,uuid) to authenticated;

commit;
