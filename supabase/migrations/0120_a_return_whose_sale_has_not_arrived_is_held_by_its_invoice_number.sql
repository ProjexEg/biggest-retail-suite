-- 0118: a return whose sale is not on the server yet is held by the invoice number on the paper, and links when the sale
-- arrives. Today a return needs a sale id, so a branch whose sale has not synced cannot ring one at all — and the paper
-- and the office cannot be matched afterwards. The number on the paper is the key: it is what the customer and the
-- office both hold, and it is searchable.

alter table public.returns alter column original_sale_id drop not null;
alter table public.returns add column if not exists original_invoice_no text;
create index if not exists returns_unmatched_invoice_idx
  on public.returns (branch_id, original_invoice_no) where original_sale_id is null;

-- Accepts the return with no sale behind it. Everything else is the same shape a matched return writes, so the stock
-- comes back the same way and the report reads the same row.
create or replace function public.post_unmatched_return(
  p_branch uuid, p_invoice_no text, p_document_no text, p_reason text, p_lines jsonb)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  c uuid := public.current_company_id();
  v_invoice text := nullif(upper(btrim(coalesce(p_invoice_no,''))),'');
  v_doc text := coalesce(nullif(upper(btrim(coalesce(p_document_no,''))),''), public.next_document_no('RETURN'));
  loc uuid; rid uuid; ln jsonb; v_variant uuid; v_qty int; v_existing uuid;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','branch_manager','cashier') then raise exception 'FORBIDDEN'; end if;
  if v_invoice is null then raise exception 'INVOICE_NO_REQUIRED'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'INVALID_LINES';
  end if;
  select id into v_existing from public.returns where branch_id = p_branch and document_no = v_doc;
  if v_existing is not null then return v_existing; end if;
  -- If the sale is here after all, this is an ordinary return and the caller should use the matched path.
  select id into v_existing from public.sales where company_id = c and branch_id = p_branch and invoice_no = v_invoice;
  if v_existing is not null then
    raise exception 'SALE_IS_PRESENT';
  end if;
  loc := public.console_branch_location(p_branch);
  if loc is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
  insert into public.returns (original_sale_id, original_invoice_no, branch_id, document_no, reason)
  values (null, v_invoice, p_branch, v_doc, coalesce(nullif(btrim(coalesce(p_reason,'')),''), 'مرتجع بانتظار الفاتورة ' || v_invoice))
  returning id into rid;
  for ln in select * from jsonb_array_elements(p_lines) loop
    v_variant := nullif(ln->>'variantId','')::uuid;
    v_qty := (ln->>'quantity')::int;
    if v_variant is null or v_qty is null or v_qty < 1 then raise exception 'INVALID_LINES'; end if;
    insert into public.return_lines (return_id, variant_id, quantity, refund_minor)
    values (rid, v_variant, v_qty, coalesce((ln->>'refundMinor')::bigint, 0));
    insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
        reference_type, reference_id, created_at, reason)
    values (c, loc, v_variant, 'return_in', v_qty, 'return', rid, now(), 'مرتجع بانتظار الفاتورة ' || v_invoice);
  end loop;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, p_branch, auth.uid(), 'return.unmatched', 'return', rid::text,
    jsonb_build_object('invoiceNo', v_invoice, 'documentNo', v_doc, 'lines', p_lines));
  return rid;
end $function$;

grant execute on function public.post_unmatched_return(uuid, text, text, text, jsonb) to authenticated;

-- The sale arrives: every held return naming that invoice on that branch now points at it.
create or replace function public.link_unmatched_returns(p_company uuid, p_branch uuid, p_invoice_no text)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_sale uuid; v_n int := 0;
begin
  if nullif(btrim(coalesce(p_invoice_no,'')),'') is null then return 0; end if;
  select id into v_sale from public.sales
   where company_id = p_company and branch_id = p_branch and invoice_no = p_invoice_no;
  if v_sale is null then return 0; end if;
  with linked as (
    update public.returns set original_sale_id = v_sale
     where company_id is not null and branch_id = p_branch and original_sale_id is null
       and original_invoice_no = p_invoice_no
    returning 1)
  select count(*) into v_n from linked;
  return v_n;
end $function$;
