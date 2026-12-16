-- 0099 — one wording for one rule.
--
-- The till refuses a supplier return without its document number as INVALID_SUPPLIER_RETURN, and the console refused the
-- same thing as INVALID_DOCUMENT_NUMBER. Same rule, two names: a person reading the console message and a person reading
-- the till message were told the same fact in two different ways. The console now raises the till's code. A document
-- number that is present but malformed stays INVALID_DOCUMENT_NUMBER, which is a different refusal.

create or replace function public.console_post_supplier_return(
  p_branch uuid, p_variant uuid, p_quantity integer, p_reason text, p_document_no text default null,
  p_receipt_document text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  c uuid := public.current_company_id();
  loc uuid; on_hand int; res jsonb; rid uuid;
  v_receipt uuid; v_delivered int; v_returned int; v_receipt_doc text := nullif(btrim(coalesce(p_receipt_document,'')),'');
  v_doc text := nullif(btrim(coalesce(p_document_no,'')),'');
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') or not public.has_permission('stock.adjust') then
    raise exception 'FORBIDDEN';
  end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = c and active) then raise exception 'INVALID_BRANCH'; end if;
  -- The till's own code and wording for an incomplete return: number, quantity and reason are all required.
  if coalesce(length(btrim(p_reason)), 0) < 4 or v_doc is null or p_quantity is null or p_quantity < 1 then
    raise exception 'INVALID_SUPPLIER_RETURN';
  end if;
  if v_doc !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$' then raise exception 'INVALID_DOCUMENT_NUMBER'; end if;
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
    'returnId', gen_random_uuid(), 'variantId', p_variant, 'quantity', p_quantity, 'reason', btrim(p_reason),
    'documentNo', v_doc, 'occurredAt', now(), 'cashierName', null, 'cashierId', null));
  rid := (res->>'supplierReturn')::uuid;
  update public.supplier_returns
     set purchase_receipt_id = v_receipt, receipt_document_no = v_receipt_doc
   where id = rid;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, p_branch, auth.uid(), 'stock.supplier_returned.console', 'supplier_return', rid::text,
    jsonb_build_object('variantId', p_variant, 'quantity', p_quantity, 'reason', btrim(p_reason),
                       'documentNo', v_doc, 'receiptDocumentNo', v_receipt_doc,
                       'onHandBefore', on_hand, 'deliveredOnReceipt', v_delivered, 'alreadyReturned', v_returned));
  return res || jsonb_build_object('onHandAfter', on_hand - p_quantity, 'receiptDocumentNo', v_receipt_doc);
end $$;
