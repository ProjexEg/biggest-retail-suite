-- 0235: void after return, over-return, refund cash and the return location.
--
-- Three defects fixed here:
--   1. void_sale_core returned the stock of every sale line, ignoring units a return had already put back,
--      so voiding an invoice that had a return inflated stock.
--   2. void_sale_core refunded the full cash of the sale even when a return had already refunded part of it,
--      and post_sale_return never recorded a cash refund at all, so the cashbox drifted.
--   3. post_sale_return accepted any quantity and posted the stock to an arbitrary branch location.
--
-- Safe to run more than once: every function is create or replace and no table is altered.

begin;

-- Returned quantity per variant for one sale, read from whichever return tables this database has.
-- The console reads public.returns / public.return_lines; post_sale_return writes sales_returns /
-- sales_return_lines where those exist. Both are counted so a void never misses a return.
create or replace function public.returned_qty_for_sale(p_sale uuid)
 returns table(variant_id uuid, quantity int)
 language plpgsql
 stable
 security definer
 set search_path to 'public'
as $function$
declare
  has_sales_returns boolean := to_regclass('public.sales_returns') is not null
                           and to_regclass('public.sales_return_lines') is not null;
begin
  if has_sales_returns then
    return query
      select x.variant_id, sum(x.quantity)::int
        from (
          select rl.variant_id, rl.quantity
            from public.return_lines rl
            join public.returns r on r.id = rl.return_id
           where r.original_sale_id = p_sale
          union all
          select srl.variant_id, srl.quantity
            from public.sales_return_lines srl
            join public.sales_returns sr on sr.id = srl.return_id
           where sr.sale_id = p_sale
        ) x
       group by 1;
  else
    return query
      select rl.variant_id, sum(rl.quantity)::int
        from public.return_lines rl
        join public.returns r on r.id = rl.return_id
       where r.original_sale_id = p_sale
       group by 1;
  end if;
end $function$;

-- The void, corrected: stock nets out what returns already brought back, cash nets out what returns
-- already refunded. Everything else (state, audit, reason) stays as migration 0113 wrote it.
create or replace function public.void_sale_core(p_company uuid, p_branch uuid, p_sale uuid, p_reason text, p_actor uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  s public.sales%rowtype;
  loc uuid;
  cash_minor bigint := 0;
  refunded_minor bigint := 0;
  net_cash bigint := 0;
  cb uuid;
  v_reason text;
begin
  select * into s from public.sales where id = p_sale and company_id = p_company for update;
  if not found then raise exception 'SALE_NOT_FOUND'; end if;
  if p_branch is not null and s.branch_id <> p_branch then raise exception 'SALE_NOT_IN_BRANCH'; end if;
  if s.status = 'void' then
    return jsonb_build_object('applied', false, 'reason', 'already_void', 'sale', s.id, 'invoiceNo', s.invoice_no);
  end if;

  v_reason := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'إلغاء فاتورة ' || s.invoice_no);
  update public.sales set status = 'void' where id = s.id;

  loc := public.console_branch_location(s.branch_id);
  if loc is null then
    select l.id into loc from public.locations l where l.branch_id = s.branch_id order by l.id limit 1;
  end if;

  if loc is not null then
    insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
        reference_type, reference_id, device_id, created_at, reason)
    select p_company, loc, sl.variant_id, 'sale_void', net.quantity, 'sale', s.id, s.device_id, now(), v_reason
      from (
        select sl.variant_id,
               sum(sl.quantity) - coalesce(sum(rq.quantity), 0) as quantity
          from public.sale_lines sl
          left join public.returned_qty_for_sale(s.id) rq on rq.variant_id = sl.variant_id
         where sl.sale_id = s.id and sl.variant_id is not null
         group by sl.variant_id
      ) net
     where net.quantity > 0;
  end if;

  select coalesce(sum(amount_minor), 0) into cash_minor
    from public.sale_payments where sale_id = s.id and method = 'cash';

  select coalesce(sum(amount_minor), 0) into refunded_minor
    from public.cashbox_movements
   where reference_type = 'sale' and reference_id = s.id and kind = 'refund';

  net_cash := greatest(cash_minor - refunded_minor, 0);

  if net_cash > 0 then
    select cbx.id into cb from public.cashboxes cbx
     where cbx.branch_id = s.branch_id and cbx.company_id = p_company
     order by cbx.name limit 1;
    if cb is not null then
      insert into public.cashbox_movements (cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason, created_at)
      values (cb, 'refund', net_cash, 'sale', s.id, p_actor, v_reason, now());
    end if;
  end if;

  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (p_company, s.branch_id, p_actor, 'sale.voided', 'sale', s.id::text,
    jsonb_build_object('invoiceNo', s.invoice_no, 'totalMinor', s.total_minor,
                       'cashPaidMinor', cash_minor, 'cashAlreadyRefundedMinor', refunded_minor,
                       'cashRefundMinor', net_cash, 'reason', v_reason, 'stockLocation', loc));

  return jsonb_build_object('applied', true, 'sale', s.id, 'invoiceNo', s.invoice_no,
                            'cashPaidMinor', cash_minor, 'cashAlreadyRefundedMinor', refunded_minor,
                            'cashRefundMinor', net_cash, 'stockLocation', loc);
end $function$;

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

commit;

-- After applying, check on the live data:
--   select s.invoice_no, s.total_minor, s.paid_minor, s.status,
--          coalesce(sum(sl.quantity),0) as sold,
--          coalesce((select sum(rq.quantity) from public.returned_qty_for_sale(s.id) rq),0) as returned
--     from public.sales s left join public.sale_lines sl on sl.sale_id = s.id
--    where exists (select 1 from public.returns r where r.original_sale_id = s.id)
--    group by 1,2,3,4 order by 1 desc limit 50;
