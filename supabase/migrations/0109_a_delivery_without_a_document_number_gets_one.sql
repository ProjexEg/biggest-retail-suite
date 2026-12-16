-- 0109: a delivery with no document number gets a generated one, instead of failing with INVALID_DOCUMENT_KIND.
CREATE OR REPLACE FUNCTION public.next_document_no(p_kind text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c uuid := public.current_company_id();
  k text := upper(trim(coalesce(p_kind,'')));
  v_prefix text;
  v_value bigint;
  v_doc text;
begin
  if c is null then raise exception 'NO_COMPANY'; end if;
  v_prefix := case k
    when 'INTAKE' then 'IN'
    when 'TRANSFER' then 'TR'
    when 'ADJUSTMENT' then 'ADJ'
    when 'RETURN' then 'RT'
    -- A supplier delivery with no document number gets one generated. The office form invites leaving it blank, and
    -- until now that path raised INVALID_DOCUMENT_KIND because this list did not know the kind.
    when 'SUP' then 'SUP'
    when 'PURCHASE' then 'SUP'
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
  loop
    update public.document_counters set next_value = next_value + 1, updated_at = now()
      where company_id = c and kind = k returning next_value - 1 into v_value;
    v_doc := v_prefix || '-' || lpad(v_value::text, 5, '0');
  end loop;
  return v_doc;
end $function$
