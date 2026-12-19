-- 0243: voiding an invoice works again.
--
-- 0235 rewrote void_sale_core to net out what a return had already put back, and the insert that writes the
-- sale_void movements selects from the grouped subquery "net" while naming the column through "sl", the table
-- inside that subquery. Postgres cannot see "sl" there, so every void raised
--   ERROR: missing FROM-clause entry for table "sl"
-- and no invoice could be cancelled from the console at all. The column is net.variant_id.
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

commit;
