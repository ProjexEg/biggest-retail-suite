-- 0093 — the office side of buying: suppliers, deliveries with a unit cost, a weighted average cost that a delivery moves,
-- supplier returns, and stock counts with their adjustment.
--
-- Until now the only intake the cloud knew was post_stock_intake: variant ids and quantities, no supplier, no unit cost, and
-- a model carried one cost figure that a delivery never touched. The till already pushes three events the cloud had no
-- handler for (stock.received, stock.supplier_returned, stock.counted) and the dispatcher quarantined every one of them as
-- UNSUPPORTED_BRANCH_EVENT. These tables hold what the till sent, and the cost is recomputed here from the cloud's own
-- on-hand and cost, with the till's own figure kept beside it so the two can be compared instead of assumed equal.

create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  phone text,
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint suppliers_name_not_blank check (length(btrim(name)) between 1 and 120),
  constraint suppliers_company_name_key unique (company_id, name)
);

create table if not exists public.purchase_receipts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  -- The till's own receipt id: the idempotency key, because the till resends after a local commit it could not confirm.
  receipt_id uuid not null,
  document_no text not null,
  supplier_id uuid references public.suppliers(id) on delete set null,
  -- The name as it was written on the delivery: renaming a supplier later must not rewrite an old document.
  supplier_name text,
  occurred_at timestamptz not null,
  cashier_name text,
  cashier_id uuid,
  total_cost_minor bigint not null default 0,
  device_id text,
  source text not null default 'branch',
  created_at timestamptz not null default now(),
  constraint purchase_receipts_branch_receipt_key unique (branch_id, receipt_id),
  constraint purchase_receipts_branch_document_key unique (branch_id, document_no),
  constraint purchase_receipts_total_not_negative check (total_cost_minor >= 0)
);

create table if not exists public.purchase_receipt_lines (
  id bigserial primary key,
  receipt_id uuid not null references public.purchase_receipts(id) on delete cascade,
  variant_id uuid not null references public.variants(id),
  sku text,
  quantity integer not null check (quantity > 0),
  unit_cost_minor bigint not null check (unit_cost_minor >= 0),
  -- What the cloud computed, and what the till computed, so a difference is visible rather than hidden by one overwriting the other.
  cost_before_minor bigint,
  cost_after_minor bigint,
  till_cost_after_minor bigint,
  on_hand_before integer,
  on_hand_after integer
);
create index if not exists purchase_receipt_lines_receipt_idx on public.purchase_receipt_lines(receipt_id);
create index if not exists purchase_receipt_lines_variant_idx on public.purchase_receipt_lines(variant_id);

create table if not exists public.variant_costs (
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  variant_id uuid not null references public.variants(id) on delete cascade,
  cost_minor bigint not null check (cost_minor >= 0),
  updated_at timestamptz not null default now(),
  primary key (branch_id, variant_id)
);

create table if not exists public.supplier_returns (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  -- The till sends one event per variant, so the pair is the idempotency key.
  return_id uuid not null,
  variant_id uuid not null references public.variants(id),
  quantity integer not null check (quantity > 0),
  reason text,
  occurred_at timestamptz not null,
  cashier_name text,
  cashier_id uuid,
  -- The weighted average in force when the units left, so the value of the return does not drift afterwards.
  cost_minor bigint,
  device_id text,
  created_at timestamptz not null default now(),
  constraint supplier_returns_key unique (branch_id, return_id, variant_id)
);

create table if not exists public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  count_id uuid not null,
  reason text,
  occurred_at timestamptz not null,
  cashier_name text,
  cashier_id uuid,
  device_id text,
  created_at timestamptz not null default now(),
  constraint stock_counts_key unique (branch_id, count_id)
);

create table if not exists public.stock_count_lines (
  id bigserial primary key,
  count_id uuid not null references public.stock_counts(id) on delete cascade,
  variant_id uuid not null references public.variants(id),
  expected integer not null,
  counted integer not null,
  delta integer not null,
  constraint stock_count_lines_delta_matches check (delta = counted - expected)
);
create index if not exists stock_count_lines_count_idx on public.stock_count_lines(count_id);

alter table public.suppliers enable row level security;
alter table public.purchase_receipts enable row level security;
alter table public.purchase_receipt_lines enable row level security;
alter table public.variant_costs enable row level security;
alter table public.supplier_returns enable row level security;
alter table public.stock_counts enable row level security;
alter table public.stock_count_lines enable row level security;

do $$
declare t text;
begin
  foreach t in array array['suppliers','purchase_receipts','purchase_receipt_lines','variant_costs','supplier_returns','stock_counts','stock_count_lines'] loop
    execute format('drop policy if exists %I on public.%I', t || '_company', t);
    if t = 'purchase_receipt_lines' then
      execute format($p$create policy %I on public.%I for all using (
        exists (select 1 from public.purchase_receipts r where r.id = receipt_id and r.company_id = public.current_company_id()))$p$, t || '_company', t);
    elsif t = 'stock_count_lines' then
      execute format($p$create policy %I on public.%I for all using (
        exists (select 1 from public.stock_counts c where c.id = count_id and c.company_id = public.current_company_id()))$p$, t || '_company', t);
    else
      execute format($p$create policy %I on public.%I for all using (company_id = public.current_company_id())
        with check (company_id = public.current_company_id())$p$, t || '_company', t);
    end if;
    execute format('drop policy if exists server_operator_denied on public.%I', t);
    execute format($p$create policy server_operator_denied on public.%I for all
      using ((select public.current_app_role()) is distinct from 'server_operator'::public.app_role)$p$, t);
  end loop;
end $$;

grant select on public.suppliers, public.purchase_receipts, public.purchase_receipt_lines, public.variant_costs,
  public.supplier_returns, public.stock_counts, public.stock_count_lines to authenticated;

-- On-hand at a location, straight from the movement ledger: the same number every screen already sums.
create or replace function public.on_hand_at(p_location uuid, p_variant uuid)
returns integer language sql stable security definer set search_path to 'public' as $$
  select coalesce(sum(quantity_delta), 0)::integer from public.stock_movements
   where location_id = p_location and variant_id = p_variant
$$;

-- Weighted average after a delivery. A variant with no cost yet, or with nothing on hand, takes the delivery's unit cost:
-- averaging against a zero or negative on-hand would invent a cost from units that are not there.
create or replace function public.weighted_cost_after(p_on_hand integer, p_cost_before bigint, p_quantity integer, p_unit_cost bigint)
returns bigint language sql immutable as $$
  select case
    when p_cost_before is null or coalesce(p_on_hand, 0) <= 0 then p_unit_cost
    else round((greatest(coalesce(p_on_hand, 0), 0)::numeric * p_cost_before + p_quantity::numeric * p_unit_cost)
               / (greatest(coalesce(p_on_hand, 0), 0) + p_quantity))::bigint
  end
$$;

create or replace function public.apply_stock_received(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_receipt uuid := nullif(p_payload->>'receiptId','')::uuid;
  v_doc text := btrim(coalesce(p_payload->>'documentNo',''));
  v_supplier_name text := nullif(btrim(coalesce(p_payload->>'supplier','')),'');
  v_supplier uuid; v_id uuid; v_total bigint := 0; line jsonb;
  v_variant uuid; v_qty int; v_unit bigint; v_on_hand int; v_cost_before bigint; v_cost_after bigint;
begin
  if v_receipt is null then raise exception 'INVALID_RECEIPT_ID'; end if;
  if v_doc = '' then raise exception 'INVALID_DOCUMENT_NUMBER'; end if;
  if jsonb_typeof(p_payload->'lines') <> 'array' or jsonb_array_length(p_payload->'lines') < 1 then raise exception 'INVALID_LINES'; end if;
  if exists (select 1 from public.purchase_receipts where branch_id = p_branch and receipt_id = v_receipt) then
    return jsonb_build_object('applied', false, 'reason', 'duplicate');
  end if;
  if v_supplier_name is not null then
    insert into public.suppliers (company_id, name) values (p_company, v_supplier_name)
    on conflict (company_id, name) do update set updated_at = now()
    returning id into v_supplier;
  end if;
  insert into public.purchase_receipts (company_id, branch_id, receipt_id, document_no, supplier_id, supplier_name,
      occurred_at, cashier_name, cashier_id, device_id)
  values (p_company, p_branch, v_receipt, v_doc, v_supplier, v_supplier_name,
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
    select cost_minor into v_cost_before from public.variant_costs where branch_id = p_branch and variant_id = v_variant;
    v_cost_after := public.weighted_cost_after(v_on_hand, v_cost_before, v_qty, v_unit);
    insert into public.purchase_receipt_lines (receipt_id, variant_id, sku, quantity, unit_cost_minor,
        cost_before_minor, cost_after_minor, till_cost_after_minor, on_hand_before, on_hand_after)
    values (v_id, v_variant, line->>'sku', v_qty, v_unit, v_cost_before, v_cost_after,
        nullif(line->>'costAfter','')::bigint, v_on_hand, v_on_hand + v_qty);
    insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
        reference_type, reference_id, device_id, created_at, reason)
    values (p_company, p_location, v_variant, 'purchase', v_qty, 'purchase_receipt', v_id, p_device,
        coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), 'توريد ' || v_doc);
    insert into public.variant_costs (company_id, branch_id, variant_id, cost_minor)
    values (p_company, p_branch, v_variant, v_cost_after)
    on conflict (branch_id, variant_id) do update set cost_minor = excluded.cost_minor, updated_at = now();
    v_total := v_total + v_qty::bigint * v_unit;
  end loop;
  update public.purchase_receipts set total_cost_minor = v_total where id = v_id;
  insert into public.audit_logs (company_id, branch_id, action, entity, entity_id, after_data)
  values (p_company, p_branch, 'stock.received', 'purchase_receipt', v_id::text,
    jsonb_build_object('documentNo', v_doc, 'supplier', v_supplier_name, 'totalCostMinor', v_total,
                       'cashierName', p_payload->>'cashierName'));
  return jsonb_build_object('applied', true, 'receipt', v_id, 'totalCostMinor', v_total);
end $$;

create or replace function public.apply_stock_supplier_returned(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_return uuid := nullif(p_payload->>'returnId','')::uuid;
  v_variant uuid := nullif(p_payload->>'variantId','')::uuid;
  v_qty int := (p_payload->>'quantity')::int;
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
      cashier_name, cashier_id, cost_minor, device_id)
  values (p_company, p_branch, v_return, v_variant, v_qty, p_payload->>'reason',
      coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), p_payload->>'cashierName',
      nullif(p_payload->>'cashierId','')::uuid, v_cost, p_device)
  returning id into v_id;
  insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
      reference_type, reference_id, device_id, created_at, reason)
  values (p_company, p_location, v_variant, 'supplier_return', -v_qty, 'supplier_return', v_id, p_device,
      coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), p_payload->>'reason');
  insert into public.audit_logs (company_id, branch_id, action, entity, entity_id, after_data)
  values (p_company, p_branch, 'stock.supplier_returned', 'supplier_return', v_id::text,
    jsonb_build_object('variantId', v_variant, 'quantity', v_qty, 'reason', p_payload->>'reason',
                       'costMinor', v_cost, 'cashierName', p_payload->>'cashierName'));
  return jsonb_build_object('applied', true, 'supplierReturn', v_id, 'costMinor', v_cost);
end $$;

create or replace function public.apply_stock_counted(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_count uuid := nullif(p_payload->>'countId','')::uuid;
  v_id uuid; line jsonb; v_variant uuid; v_expected int; v_counted int; v_delta int;
  v_lines int := 0; v_adjustments int := 0;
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
  for line in select * from jsonb_array_elements(p_payload->'lines') loop
    v_variant := nullif(line->>'variantId','')::uuid;
    v_expected := (line->>'expected')::int;
    v_counted := (line->>'counted')::int;
    v_delta := (line->>'delta')::int;
    if v_variant is null or v_expected is null or v_counted is null then raise exception 'INVALID_COUNT_LINE'; end if;
    if v_delta is distinct from v_counted - v_expected then raise exception 'COUNT_DELTA_MISMATCH'; end if;
    if not exists (select 1 from public.variants v join public.models m on m.id = v.model_id
                    where v.id = v_variant and m.company_id = p_company) then raise exception 'INVALID_VARIANT'; end if;
    insert into public.stock_count_lines (count_id, variant_id, expected, counted, delta)
    values (v_id, v_variant, v_expected, v_counted, v_delta);
    v_lines := v_lines + 1;
    -- A line that matches the shelf is stored but moves nothing: the movement table refuses a zero delta, and a zero
    -- adjustment would be a lie about what changed.
    if v_delta <> 0 then
      insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
          reference_type, reference_id, device_id, created_at, reason)
      values (p_company, p_location, v_variant, 'count_adjustment', v_delta, 'stock_count', v_id, p_device,
          coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), p_payload->>'reason');
      v_adjustments := v_adjustments + 1;
    end if;
  end loop;
  insert into public.audit_logs (company_id, branch_id, action, entity, entity_id, after_data)
  values (p_company, p_branch, 'stock.counted', 'stock_count', v_id::text,
    jsonb_build_object('reason', p_payload->>'reason', 'lines', v_lines, 'adjustments', v_adjustments,
                       'cashierName', p_payload->>'cashierName'));
  return jsonb_build_object('applied', true, 'stockCount', v_id, 'lines', v_lines, 'adjustments', v_adjustments);
end $$;

revoke all on function public.apply_stock_received(uuid,uuid,uuid,text,jsonb) from public, anon, authenticated;
revoke all on function public.apply_stock_supplier_returned(uuid,uuid,uuid,text,jsonb) from public, anon, authenticated;
revoke all on function public.apply_stock_counted(uuid,uuid,uuid,text,jsonb) from public, anon, authenticated;
revoke all on function public.on_hand_at(uuid,uuid) from public, anon;
grant execute on function public.on_hand_at(uuid,uuid) to authenticated;
