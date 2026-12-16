-- 0098 — a supplier return names the delivery it is against.
--
-- A return used to say only how many units left. The office then had to guess which delivery they came from, and nothing
-- stopped a return of 10 against a delivery that brought in 6. The return now records the receipt document it belongs to,
-- and the console refuses a quantity the delivery cannot cover — counted net of what has already gone back against it.
--
-- The document number on the return itself is now required from the console, as it already is at the till. Rows that
-- arrived from the branch before the number existed keep their null and read as «بلا مستند» in the console; nothing here
-- rewrites them.

alter table public.supplier_returns add column if not exists purchase_receipt_id uuid references public.purchase_receipts(id) on delete set null;
alter table public.supplier_returns add column if not exists receipt_document_no text;

create index if not exists supplier_returns_receipt_idx on public.supplier_returns(purchase_receipt_id);

create or replace function public.console_post_supplier_return(
  p_branch uuid, p_variant uuid, p_quantity integer, p_reason text, p_document_no text default null,
  p_receipt_document text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  c uuid := public.current_company_id();
  loc uuid; on_hand int; res jsonb; rid uuid;
  v_receipt uuid; v_delivered int; v_returned int; v_receipt_doc text := nullif(btrim(coalesce(p_receipt_document,'')),'');
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') or not public.has_permission('stock.adjust') then
    raise exception 'FORBIDDEN';
  end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = c and active) then raise exception 'INVALID_BRANCH'; end if;
  if coalesce(length(btrim(p_reason)), 0) < 4 then raise exception 'REASON_REQUIRED'; end if;
  -- The till will not record a return without its document number, and the office now follows the same rule.
  if coalesce(btrim(coalesce(p_document_no,'')), '') = '' then raise exception 'INVALID_DOCUMENT_NUMBER'; end if;
  if p_quantity is null or p_quantity < 1 then raise exception 'INVALID_QUANTITY'; end if;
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
    -- Counted net: two returns against the same delivery cannot together take more than it brought in.
    select coalesce(sum(quantity), 0) into v_returned
      from public.supplier_returns where purchase_receipt_id = v_receipt and variant_id = p_variant;
    if p_quantity > v_delivered - v_returned then raise exception 'RETURN_EXCEEDS_DELIVERY'; end if;
  end if;

  res := public.apply_stock_supplier_returned(c, p_branch, loc, null, jsonb_build_object(
    'returnId', gen_random_uuid(), 'variantId', p_variant, 'quantity', p_quantity, 'reason', btrim(p_reason),
    'documentNo', btrim(p_document_no), 'occurredAt', now(), 'cashierName', null, 'cashierId', null));
  rid := (res->>'supplierReturn')::uuid;
  update public.supplier_returns
     set purchase_receipt_id = v_receipt, receipt_document_no = v_receipt_doc
   where id = rid;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, p_branch, auth.uid(), 'stock.supplier_returned.console', 'supplier_return', rid::text,
    jsonb_build_object('variantId', p_variant, 'quantity', p_quantity, 'reason', btrim(p_reason),
                       'documentNo', btrim(p_document_no), 'receiptDocumentNo', v_receipt_doc,
                       'onHandBefore', on_hand, 'deliveredOnReceipt', v_delivered, 'alreadyReturned', v_returned));
  return res || jsonb_build_object('onHandAfter', on_hand - p_quantity, 'receiptDocumentNo', v_receipt_doc);
end $$;

revoke all on function public.console_post_supplier_return(uuid,uuid,integer,text,text,text) from public, anon;
grant execute on function public.console_post_supplier_return(uuid,uuid,integer,text,text,text) to authenticated;

-- The grouped view carries the delivery each document was returned against.
drop view if exists public.supplier_return_documents;
create view public.supplier_return_documents
with (security_invoker = true) as
select
  r.company_id,
  r.branch_id,
  coalesce(r.document_no, 'undoc:' || r.return_id::text) as group_key,
  coalesce(r.document_no, 'undoc:' || r.return_id::text) as id,
  r.document_no,
  max(r.receipt_document_no) as receipt_document_no,
  min(r.occurred_at) as occurred_at,
  sum(r.quantity)::bigint as quantity,
  case when count(r.cost_minor) = 0 then null else sum(r.cost_minor * r.quantity)::bigint end as value_minor,
  count(*)::bigint as line_count,
  max(r.reason) as reason,
  max(r.cashier_name) as cashier_name,
  jsonb_agg(jsonb_build_object(
    'variantId', r.variant_id,
    'sku', v.sku,
    'modelName', m.name,
    'quantity', r.quantity,
    'costMinor', r.cost_minor,
    'receiptDocumentNo', r.receipt_document_no,
    'reason', r.reason
  ) order by v.sku) as lines
from public.supplier_returns r
left join public.variants v on v.id = r.variant_id
left join public.models m on m.id = v.model_id
group by r.company_id, r.branch_id, coalesce(r.document_no, 'undoc:' || r.return_id::text), r.document_no;

grant select on public.supplier_return_documents to authenticated;
