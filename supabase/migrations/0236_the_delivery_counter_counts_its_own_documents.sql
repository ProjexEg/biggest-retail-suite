-- 0236: one counter per document prefix, and a counter that can see a delivery it already numbered.
--
-- 0109 mapped both 'SUP' and 'PURCHASE' onto the prefix SUP but kept them as two counter rows, so a caller using the
-- other word minted SUP-00001 a second time. The skip loop only looked at intakes, transfers, adjustments and returns,
-- so a delivery that already carried SUP-00012 was invisible to it: a counter rolled back by a restore (the counters
-- are ordinary rows, so a restored dump brings the old value back) hands out a number the branch has already printed,
-- and the delivery is refused with DUPLICATE_DOCUMENT_NUMBER in the middle of receiving it.
--
-- One row per prefix whatever word the caller used, and the loop now sees purchase_receipts and supplier_returns too.

create or replace function public.next_document_no(p_kind text)
returns text language plpgsql security definer set search_path=public as $$
declare
  c uuid := public.current_company_id();
  k text := upper(trim(coalesce(p_kind,'')));
  v_prefix text;
  v_value bigint;
  v_doc text;
begin
  if c is null then raise exception 'NO_COMPANY'; end if;
  -- The prefix is what makes a number unique, so the counter is keyed by the prefix and not by the word.
  if k = 'PURCHASE' then k := 'SUP'; end if;
  v_prefix := case k
    when 'INTAKE' then 'IN'
    when 'TRANSFER' then 'TR'
    when 'ADJUSTMENT' then 'ADJ'
    when 'RETURN' then 'RT'
    when 'SUP' then 'SUP'
    else null end;
  if v_prefix is null then raise exception 'INVALID_DOCUMENT_KIND'; end if;

  insert into public.document_counters(company_id, kind, next_value)
  values (c, k, 2)
  on conflict (company_id, kind) do update
    set next_value = public.document_counters.next_value + 1, updated_at = now()
  returning next_value - 1 into v_value;

  v_doc := v_prefix || '-' || lpad(v_value::text, 5, '0');
  while exists (select 1 from public.stock_intakes where company_id = c and document_no = v_doc)
     or exists (select 1 from public.transfers where company_id = c and document_no = v_doc)
     or exists (select 1 from public.stock_adjustments where company_id = c and document_no = v_doc)
     or exists (select 1 from public.returns r join public.branches b on b.id = r.branch_id
                where b.company_id = c and r.document_no = v_doc)
     or exists (select 1 from public.purchase_receipts where company_id = c and document_no = v_doc)
     or exists (select 1 from public.supplier_returns where company_id = c and document_no = v_doc)
  loop
    update public.document_counters set next_value = next_value + 1, updated_at = now()
      where company_id = c and kind = k returning next_value - 1 into v_value;
    v_doc := v_prefix || '-' || lpad(v_value::text, 5, '0');
  end loop;
  return v_doc;
end $$;

revoke all on function public.next_document_no(text) from public, anon, authenticated;
