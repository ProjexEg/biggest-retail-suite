-- 0102 — a document typed in the console carries the key the form generated.
--
-- The three console functions made their own receipt / return / count id, so the server could not tell a retry from a
-- second document: a double click, or a resend after a connection died between the click and the answer, posted the same
-- delivery twice and moved the stock twice. The form now sends the key it generated, and the handler's existing duplicate
-- check (unique per branch on that id) makes the second attempt a no-op that reports what the first one did.

create or replace function public.console_post_delivery(
  p_branch uuid, p_document_no text, p_supplier text, p_occurred_at timestamptz, p_lines jsonb,
  p_reason text default null, p_client_key uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  c uuid := public.current_company_id();
  loc uuid; doc text; res jsonb; rid uuid; v_key uuid := coalesce(p_client_key, gen_random_uuid());
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') or not public.has_permission('stock.intake') then
    raise exception 'FORBIDDEN';
  end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = c and active) then raise exception 'INVALID_BRANCH'; end if;
  loc := public.console_branch_location(p_branch);
  if loc is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 then raise exception 'INVALID_LINES'; end if;
  -- The same key twice is the same document: answer with the one that exists instead of writing a second.
  if exists (select 1 from public.purchase_receipts where branch_id = p_branch and receipt_id = v_key) then
    select id, document_no into rid, doc from public.purchase_receipts where branch_id = p_branch and receipt_id = v_key;
    return jsonb_build_object('applied', false, 'reason', 'duplicate', 'receipt', rid, 'documentNo', doc);
  end if;
  doc := coalesce(nullif(btrim(coalesce(p_document_no,'')),''), public.next_document_no('SUP'));
  -- A document number already used in this branch is a refusal a person can read, not a unique-index message.
  if exists (select 1 from public.purchase_receipts where branch_id = p_branch and document_no = doc) then
    raise exception 'DUPLICATE_DOCUMENT_NUMBER';
  end if;
  res := public.apply_stock_received(c, p_branch, loc, null, jsonb_build_object(
    'receiptId', v_key, 'documentNo', doc, 'supplier', p_supplier,
    'lines', p_lines, 'occurredAt', coalesce(p_occurred_at, now()), 'cashierName', null, 'cashierId', null));
  rid := (res->>'receipt')::uuid;
  update public.purchase_receipts set source = 'console' where id = rid;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, p_branch, auth.uid(), 'stock.received.console', 'purchase_receipt', rid::text,
    jsonb_build_object('documentNo', doc, 'supplier', p_supplier, 'lines', p_lines, 'reason', p_reason, 'clientKey', v_key));
  return res || jsonb_build_object('documentNo', doc);
end $$;

create or replace function public.console_post_supplier_return(
  p_branch uuid, p_variant uuid, p_quantity integer, p_reason text, p_document_no text default null,
  p_receipt_document text default null, p_client_key uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  c uuid := public.current_company_id();
  loc uuid; on_hand int; res jsonb; rid uuid;
  v_receipt uuid; v_delivered int; v_returned int; v_receipt_doc text := nullif(btrim(coalesce(p_receipt_document,'')),'');
  v_doc text := nullif(btrim(coalesce(p_document_no,'')),'');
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
    select id into v_receipt from public.purchase_receipts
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
     set purchase_receipt_id = v_receipt, receipt_document_no = v_receipt_doc
   where id = rid;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, p_branch, auth.uid(), 'stock.supplier_returned.console', 'supplier_return', rid::text,
    jsonb_build_object('variantId', p_variant, 'quantity', p_quantity, 'reason', btrim(p_reason),
                       'documentNo', v_doc, 'receiptDocumentNo', v_receipt_doc, 'clientKey', v_key,
                       'onHandBefore', on_hand, 'deliveredOnReceipt', v_delivered, 'alreadyReturned', v_returned));
  return res || jsonb_build_object('onHandAfter', on_hand - p_quantity, 'receiptDocumentNo', v_receipt_doc);
end $$;

create or replace function public.console_post_count(p_branch uuid, p_reason text, p_lines jsonb, p_client_key uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  c uuid := public.current_company_id();
  loc uuid; res jsonb; rid uuid; line jsonb; v uuid; expected int; counted int; fixed jsonb := '[]'::jsonb;
  v_key uuid := coalesce(p_client_key, gen_random_uuid());
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') or not public.has_permission('stock.adjust') then
    raise exception 'FORBIDDEN';
  end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = c and active) then raise exception 'INVALID_BRANCH'; end if;
  if coalesce(length(btrim(p_reason)), 0) < 4 then raise exception 'REASON_REQUIRED'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 then raise exception 'INVALID_LINES'; end if;
  if exists (select 1 from public.stock_counts where branch_id = p_branch and count_id = v_key) then
    select id into rid from public.stock_counts where branch_id = p_branch and count_id = v_key;
    return jsonb_build_object('applied', false, 'reason', 'duplicate', 'stockCount', rid);
  end if;
  loc := public.console_branch_location(p_branch);
  if loc is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
  for line in select * from jsonb_array_elements(p_lines) loop
    v := nullif(line->>'variantId','')::uuid;
    counted := (line->>'counted')::int;
    if v is null or counted is null or counted < 0 then raise exception 'INVALID_COUNT_LINE'; end if;
    expected := public.on_hand_at(loc, v);
    fixed := fixed || jsonb_build_array(jsonb_build_object('variantId', v, 'expected', expected, 'counted', counted, 'delta', counted - expected));
  end loop;
  res := public.apply_stock_counted(c, p_branch, loc, null, jsonb_build_object(
    'countId', v_key, 'reason', btrim(p_reason), 'lines', fixed, 'occurredAt', now(),
    'cashierName', null, 'cashierId', null));
  rid := (res->>'stockCount')::uuid;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, p_branch, auth.uid(), 'stock.counted.console', 'stock_count', rid::text,
    jsonb_build_object('reason', btrim(p_reason), 'lines', fixed, 'clientKey', v_key));
  return res || jsonb_build_object('lines', fixed);
end $$;

revoke all on function public.console_post_delivery(uuid,text,text,timestamptz,jsonb,text,uuid) from public, anon;
revoke all on function public.console_post_supplier_return(uuid,uuid,integer,text,text,text,uuid) from public, anon;
revoke all on function public.console_post_count(uuid,text,jsonb,uuid) from public, anon;
grant execute on function public.console_post_delivery(uuid,text,text,timestamptz,jsonb,text,uuid) to authenticated;
grant execute on function public.console_post_supplier_return(uuid,uuid,integer,text,text,text,uuid) to authenticated;
grant execute on function public.console_post_count(uuid,text,jsonb,uuid) to authenticated;

drop function if exists public.console_post_delivery(uuid,text,text,timestamptz,jsonb,text);
drop function if exists public.console_post_supplier_return(uuid,uuid,integer,text,text,text);
drop function if exists public.console_post_count(uuid,text,jsonb);
