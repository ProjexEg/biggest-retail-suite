-- 0110: a supplier return names the supplier it went back to.
-- The document number was already a real column (supplier_returns.document_no, set by both the till and the console),
-- but the supplier lived only on purchase_receipts, so a return not linked to a delivery named nobody and a linked
-- one only implied it. The office now types the supplier on the return, and a return linked to a delivery inherits
-- that delivery's supplier when the field is left blank.

alter table public.supplier_returns add column if not exists supplier_name text;

CREATE OR REPLACE FUNCTION public.console_post_supplier_return(p_branch uuid, p_variant uuid, p_quantity integer, p_reason text, p_document_no text DEFAULT NULL::text, p_receipt_document text DEFAULT NULL::text, p_client_key uuid DEFAULT NULL::uuid, p_supplier text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c uuid := public.current_company_id();
  loc uuid; on_hand int; res jsonb; rid uuid;
  v_receipt uuid; v_delivered int; v_returned int; v_receipt_doc text := nullif(btrim(coalesce(p_receipt_document,'')),'');
  v_doc text := nullif(btrim(coalesce(p_document_no,'')),'');
  v_supplier text := nullif(btrim(coalesce(p_supplier,'')),'');
  v_receipt_supplier text;
  v_key uuid := coalesce(p_client_key, gen_random_uuid());
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') or not public.has_permission('stock.adjust') then
    raise exception 'FORBIDDEN';
  end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = c and active) then raise exception 'INVALID_BRANCH'; end if;
  if coalesce(length(btrim(p_reason)), 0) < 4 or v_doc is null or p_quantity is null or p_quantity < 1 then
    raise exception 'INVALID_SUPPLIER_RETURN';
  end if;
  if v_doc !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$' then raise exception 'INVALID_DOCUMENT_NUMBER'; end if;
  if exists (select 1 from public.supplier_returns where branch_id = p_branch and return_id = v_key and variant_id = p_variant) then
    select id into rid from public.supplier_returns where branch_id = p_branch and return_id = v_key and variant_id = p_variant;
    return jsonb_build_object('applied', false, 'reason', 'duplicate', 'supplierReturn', rid);
  end if;
  loc := public.console_branch_location(p_branch);
  if loc is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
  on_hand := public.on_hand_at(loc, p_variant);
  if p_quantity > on_hand then raise exception 'RETURN_EXCEEDS_ON_HAND'; end if;
  if v_receipt_doc is not null then
    select id, supplier_name into v_receipt, v_receipt_supplier
      from public.purchase_receipts
     where branch_id = p_branch and company_id = c and document_no = v_receipt_doc;
    if v_receipt is null then raise exception 'RECEIPT_NOT_FOUND'; end if;
    select coalesce(sum(quantity), 0) into v_delivered
      from public.purchase_receipt_lines where receipt_id = v_receipt and variant_id = p_variant;
    if v_delivered = 0 then raise exception 'VARIANT_NOT_IN_RECEIPT'; end if;
    select coalesce(sum(quantity), 0) into v_returned
      from public.supplier_returns where purchase_receipt_id = v_receipt and variant_id = p_variant;
    if p_quantity > v_delivered - v_returned then raise exception 'RETURN_EXCEEDS_DELIVERY'; end if;
  end if;
  res := public.apply_stock_supplier_returned(c, p_branch, loc, null, jsonb_build_object(
    'returnId', v_key, 'variantId', p_variant, 'quantity', p_quantity, 'reason', btrim(p_reason),
    'documentNo', v_doc, 'occurredAt', now(), 'cashierName', null, 'cashierId', null));
  rid := (res->>'supplierReturn')::uuid;
  update public.supplier_returns
     set purchase_receipt_id = v_receipt,
         receipt_document_no = v_receipt_doc,
         supplier_name = coalesce(v_supplier, v_receipt_supplier)
   where id = rid;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, p_branch, auth.uid(), 'stock.supplier_returned.console', 'supplier_return', rid::text,
    jsonb_build_object('variantId', p_variant, 'quantity', p_quantity, 'reason', btrim(p_reason),
                       'documentNo', v_doc, 'receiptDocumentNo', v_receipt_doc, 'clientKey', v_key,
                       'supplier', coalesce(v_supplier, v_receipt_supplier),
                       'onHandBefore', on_hand, 'deliveredOnReceipt', v_delivered, 'alreadyReturned', v_returned));
  return res || jsonb_build_object('onHandAfter', on_hand - p_quantity, 'receiptDocumentNo', v_receipt_doc,
                                   'supplier', coalesce(v_supplier, v_receipt_supplier));
end $function$;

-- The old seven-argument signature must go: with a defaulted eighth parameter both would answer the same call.
drop function if exists public.console_post_supplier_return(uuid, uuid, integer, text, text, text, uuid);

-- The till already sends the document number; it now sends the supplier with it when the app knows it.
CREATE OR REPLACE FUNCTION public.apply_stock_supplier_returned(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_return uuid := nullif(p_payload->>'returnId','')::uuid;
  v_variant uuid := nullif(p_payload->>'variantId','')::uuid;
  v_qty int := (p_payload->>'quantity')::int;
  v_doc text := nullif(btrim(coalesce(p_payload->>'documentNo','')),'');
  v_supplier text := nullif(btrim(coalesce(p_payload->>'supplier','')),'');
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
      cashier_name, cashier_id, cost_minor, device_id, document_no, supplier_name)
  values (p_company, p_branch, v_return, v_variant, v_qty, p_payload->>'reason',
      coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), p_payload->>'cashierName',
      nullif(p_payload->>'cashierId','')::uuid, v_cost, p_device, v_doc, v_supplier)
  returning id into v_id;
  insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
      reference_type, reference_id, device_id, created_at, reason)
  values (p_company, p_location, v_variant, 'supplier_return', -v_qty, 'supplier_return', v_id, p_device,
      coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), p_payload->>'reason');
  insert into public.audit_logs (company_id, branch_id, action, entity, entity_id, after_data)
  values (p_company, p_branch, 'stock.supplier_returned', 'supplier_return', v_id::text,
    jsonb_build_object('variantId', v_variant, 'quantity', v_qty, 'reason', p_payload->>'reason',
                       'costMinor', v_cost, 'documentNo', v_doc, 'supplier', v_supplier,
                       'cashierName', p_payload->>'cashierName'));
  return jsonb_build_object('applied', true, 'supplierReturn', v_id, 'costMinor', v_cost, 'documentNo', v_doc, 'supplier', v_supplier);
end $function$;

-- The document view carries the supplier so the office can list returns by document and match the paper the supplier signs.
CREATE OR REPLACE VIEW public.supplier_return_documents AS
 SELECT r.company_id,
    r.branch_id,
    COALESCE(r.document_no, 'undoc:'::text || r.return_id::text) AS group_key,
    COALESCE(r.document_no, 'undoc:'::text || r.return_id::text) AS id,
    r.document_no,
    max(r.receipt_document_no) AS receipt_document_no,
    min(r.occurred_at) AS occurred_at,
    sum(r.quantity) AS quantity,
        CASE
            WHEN count(r.cost_minor) = 0 THEN NULL::bigint
            ELSE sum(r.cost_minor * r.quantity)::bigint
        END AS value_minor,
    count(*) AS line_count,
    max(r.reason) AS reason,
    max(r.cashier_name) AS cashier_name,
    jsonb_agg(jsonb_build_object('variantId', r.variant_id, 'sku', v.sku, 'modelName', m.name, 'quantity', r.quantity, 'costMinor', r.cost_minor, 'receiptDocumentNo', r.receipt_document_no, 'reason', r.reason) ORDER BY v.sku) AS lines,
    max(r.supplier_name) AS supplier_name
   FROM public.supplier_returns r
     LEFT JOIN public.variants v ON v.id = r.variant_id
     LEFT JOIN public.models m ON m.id = v.model_id
  GROUP BY r.company_id, r.branch_id, (COALESCE(r.document_no, 'undoc:'::text || r.return_id::text)), r.document_no;
