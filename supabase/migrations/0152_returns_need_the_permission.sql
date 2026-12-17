-- 0152: a return needs the sales.return permission, not just an open shift.
--
-- post_sale_return checked that a shift was open at the branch and nothing else, so any account with a shift could
-- return any invoice of its branch. Voids already check sales.return; returns now do too, and the matrix is the one
-- place that decides who has it. The shift rule stays where it was.

create or replace function public.post_sale_return(p_sale uuid, p_document_no text default null, p_reason text default null, p_lines jsonb default null)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  s public.sales;
  c uuid := public.current_company_id();
  doc text := nullif(btrim(coalesce(p_document_no, '')), '');
  ret_id uuid;
  line jsonb;
  line_variant uuid;
  line_qty integer;
  total integer := 0;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if not public.has_permission('sales.return') then raise exception 'FORBIDDEN'; end if;
  select * into s from public.sales where id = p_sale and company_id = c;
  if not found then raise exception 'SALE_NOT_FOUND'; end if;
  if not exists (select 1 from public.cash_shifts where branch_id = s.branch_id and closed_at is null) then
    raise exception 'SHIFT_REQUIRED';
  end if;
  for line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    line_variant := (line ->> 'variantId')::uuid;
    line_qty := coalesce((line ->> 'quantity')::integer, 0);
    if line_qty <= 0 then raise exception 'INVALID_QUANTITY'; end if;
    total := total + line_qty;
  end loop;
  if total = 0 then raise exception 'RETURN_LINES_REQUIRED'; end if;
  insert into public.sales_returns(company_id, sale_id, branch_id, document_no, reason, created_by)
  values (c, s.id, s.branch_id, coalesce(doc, 'RET-' || to_char(now(), 'YYMMDD-HH24MISS')), p_reason, auth.uid())
  returning id into ret_id;
  for line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    line_variant := (line ->> 'variantId')::uuid;
    line_qty := (line ->> 'quantity')::integer;
    insert into public.sales_return_lines(return_id, variant_id, quantity)
    values (ret_id, line_variant, line_qty);
    insert into public.stock_movements(company_id, location_id, variant_id, kind, quantity_delta, reference_type, reference_id, reason)
    select c, l.id, line_variant, 'return_in', line_qty, 'sales_return', ret_id, coalesce(p_reason, 'return')
    from public.locations l where l.branch_id = s.branch_id limit 1;
  end loop;
  return ret_id;
end $function$;
