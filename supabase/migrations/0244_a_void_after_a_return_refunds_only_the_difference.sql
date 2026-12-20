-- 0244: voiding an invoice after a return refunds the difference, not the whole invoice twice.
--
-- 0235 set out to net the void's cash against what a return had already refunded, but it looked for those
-- refunds with reference_type = 'sale'. post_sale_return books its refund against the return document
-- (reference_type 'sales_return', or 'return' on the console path), so the lookup always found nothing and a
-- void after a partial return handed the customer the return refund AND the full invoice amount back.
-- Example: 500.00 invoice, 250.00 returned, then voided -> 750.00 refunded against 500.00 paid.
-- The lookup now counts the refunds booked against any return of that sale as well.
--
-- Safe to run more than once: the function is create or replace and no table is altered.

begin;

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
    select p_company, loc, net.variant_id, 'sale_void', net.quantity, 'sale', s.id, s.device_id, now(), v_reason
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

  -- A return books its refund against the return document (reference_type 'return' or 'sales_return'), never
  -- against the sale, so looking only at reference_type = 'sale' saw zero and the void refunded the whole
  -- invoice on top of what the customer had already been handed back.
  select coalesce(sum(m.amount_minor), 0) into refunded_minor
    from public.cashbox_movements m
   where m.kind = 'refund'
     and ((m.reference_type = 'sale' and m.reference_id = s.id)
       or (m.reference_type in ('return', 'sales_return')
           and m.reference_id in (select r.id from public.returns r where r.original_sale_id = s.id)));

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

commit;
