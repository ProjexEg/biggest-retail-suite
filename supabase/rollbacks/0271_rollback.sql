-- Rollback for 0271: put back the post_sale_return body the database had before it (0235's).
--
-- Rolling back re-opens what 0271 closed: a return outside the branch's hours, a return against another branch's
-- invoice, a refund larger than the paid share when a variant sits on two lines, and a refused retry. Only use it
-- to get the console working again if 0271 itself is the problem, and write the replacement straight after.
-- The return, corrected: it refuses more than was sold and not yet returned, puts the stock on the
-- branch's console location, and books the money back to the cashbox. The console calls this RPC.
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
  sold_qty integer;
  already_qty integer;
  unit_minor bigint;
  ratio numeric := 1;
  line_refund bigint;
  total_refund bigint := 0;
  loc uuid;
  cb uuid;
  has_sales_returns boolean := to_regclass('public.sales_returns') is not null
                           and to_regclass('public.sales_return_lines') is not null;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if not public.has_permission('sales.return') then raise exception 'FORBIDDEN'; end if;

  select * into s from public.sales where id = p_sale and company_id = c for update;
  if not found then raise exception 'SALE_NOT_FOUND'; end if;
  if s.status = 'void' then raise exception 'SALE_IS_VOID'; end if;
  if not exists (select 1 from public.cash_shifts where branch_id = s.branch_id and closed_at is null) then
    raise exception 'SHIFT_REQUIRED';
  end if;
  if s.subtotal_minor > 0 then
    ratio := s.paid_minor::numeric / s.subtotal_minor::numeric;
  end if;

  for line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    line_variant := (line ->> 'variantId')::uuid;
    line_qty := coalesce((line ->> 'quantity')::integer, 0);
    if line_qty <= 0 then raise exception 'INVALID_QUANTITY'; end if;

    select coalesce(sum(sl.quantity), 0) into sold_qty
      from public.sale_lines sl where sl.sale_id = s.id and sl.variant_id = line_variant;
    if sold_qty = 0 then raise exception 'VARIANT_NOT_ON_SALE'; end if;

    select coalesce(sum(rq.quantity), 0) into already_qty
      from public.returned_qty_for_sale(s.id) rq where rq.variant_id = line_variant;

    if already_qty + line_qty > sold_qty then
      raise exception 'RETURN_EXCEEDS_SOLD';
    end if;
  end loop;

  if doc is null then
    doc := 'RET-' || to_char(now(), 'YYMMDD-HH24MISS');
  end if;

  if has_sales_returns then
    execute 'insert into public.sales_returns(company_id, sale_id, branch_id, document_no, reason, created_by)
             values ($1,$2,$3,$4,$5,$6) returning id'
      into ret_id using c, s.id, s.branch_id, doc, p_reason, auth.uid();
  else
    insert into public.returns(original_sale_id, branch_id, document_no, reason)
    values (s.id, s.branch_id, doc, coalesce(p_reason, ''))
    returning id into ret_id;
  end if;

  loc := public.console_branch_location(s.branch_id);
  if loc is null then
    select l.id into loc from public.locations l where l.branch_id = s.branch_id order by l.id limit 1;
  end if;

  for line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    line_variant := (line ->> 'variantId')::uuid;
    line_qty := (line ->> 'quantity')::integer;

    select coalesce(sum(sl.unit_price_minor), 0) into unit_minor
      from public.sale_lines sl where sl.sale_id = s.id and sl.variant_id = line_variant;
    line_refund := round(unit_minor * ratio) * line_qty;
    total_refund := total_refund + line_refund;

    if has_sales_returns then
      execute 'insert into public.sales_return_lines(return_id, variant_id, quantity) values ($1,$2,$3)'
        using ret_id, line_variant, line_qty;
    else
      insert into public.return_lines(return_id, variant_id, quantity, refund_minor)
      values (ret_id, line_variant, line_qty, line_refund);
    end if;

    if loc is not null then
      insert into public.stock_movements(company_id, location_id, variant_id, kind, quantity_delta,
          reference_type, reference_id, reason)
      values (c, loc, line_variant, 'return_in', line_qty, 'sales_return', ret_id,
              coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'return'));
    end if;
  end loop;

  if total_refund > 0 then
    select cbx.id into cb from public.cashboxes cbx
     where cbx.branch_id = s.branch_id and cbx.company_id = c
     order by cbx.name limit 1;
    if cb is not null then
      insert into public.cashbox_movements(cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason, created_at)
      values (cb, 'refund', total_refund, 'sales_return', ret_id, auth.uid(),
              coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'return refund'), now());
    end if;
  end if;

  return ret_id;
end $function$;

revoke all on function public.post_sale_return(uuid,text,text,jsonb) from public, anon;
grant execute on function public.post_sale_return(uuid,text,text,jsonb) to authenticated;
