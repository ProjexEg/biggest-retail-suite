-- 0156: a return is guarded by the branch's working hours, not by a shift row.
--
-- Policy, in plain words:
--   * A branch whose admin-set window exists (branches.shift_start_time and shift_end_time) may post a return only
--     while the local Cairo clock is inside that window. Outside it the call raises OUTSIDE_BRANCH_HOURS and nothing
--     is written. No person has to open or close anything for this to hold.
--   * A branch with no window configured keeps today's rule exactly: a return that moves money needs an open shift,
--     and raises SHIFT_REQUIRED without one. Nothing opens silently for a branch nobody configured.
--   * A window that runs past midnight (start later than end) is read as spanning midnight.
--   * Nothing else in post_sale_return changes: the same permission check, the same line loop, the same stock and
--     cash movements, the same document number handling.
--
-- Scope and limits, stated plainly:
--   * This governs posting a return. It does not touch how shifts are opened, closed or reviewed, and it does not
--     change any row-level policy.
--   * The time is evaluated in Africa/Cairo, the company's own timezone, not the server's.

CREATE OR REPLACE FUNCTION public.post_sale_return(p_sale uuid, p_document_no text DEFAULT NULL::text, p_reason text DEFAULT NULL::text, p_lines jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.sales%rowtype; c uuid:=public.current_company_id(); rid uuid; ln record; ln_sale record; sold int; returned int; refund bigint:=0; location_id uuid; v_doc text; v_box uuid; v_gross bigint; v_ratio numeric; v_taken int; v_avail int; v_use int; v_skip int; v_line_refund numeric; v_refund_line bigint; v_existing uuid; v_refunded bigint; v_paid_left bigint;
begin
  if not public.has_permission('sales.return') then raise exception 'FORBIDDEN'; end if;
  -- The role gate comes before the sale is read: otherwise a caller with no right to return anything could tell a
  -- real sale id from a fake one by the error he gets, and would lock a row he cannot touch.
  -- Who may take a return is the office's own permission matrix, not a list of role names: the branch signs in with
  -- one account, and a role the company never invented must not be what decides whether a refund can be given.
  if not public.has_permission('sales.return') then raise exception 'FORBIDDEN'; end if;
  select * into s from public.sales where id=p_sale and company_id=c for update;
  if not found then raise exception 'SALE_NOT_RETURNABLE'; end if;
  -- A voided invoice is not revenue and its goods are already back on the shelf; a return against it would refund money
  -- a second time and take the stock out again.
  if s.status = 'void' then raise exception 'SALE_VOIDED'; end if;
  -- The company's return window, which sat on the settings screen and was read by nothing.
  if s.occurred_at < now() - make_interval(days => greatest(0, public.setting_number('returns.window_days', 14)::int)) then
    raise exception 'RETURN_WINDOW_EXPIRED';
  end if;
  if s.branch_id is distinct from (select branch_id from public.profiles where id=auth.uid()) and public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN_BRANCH'; end if;
  -- A refund takes money out of a drawer, and a drawer belongs to a shift. The till refuses a return with no open shift
  -- and says «افتح وردية قبل تسجيل مرتجع.»; this path wrote the refund regardless. The check sits before the first
  -- write, so a refusal leaves no return, no stock movement and no cashbox row behind.
  -- The guard is the branch's own working window now, not a shift row. A refund still may not post outside the
  -- hours the admin set for that branch; when a branch has no window configured, the old rule stands and a shift
  -- row is required, so nothing silently opens for a branch nobody configured.
  if s.paid_minor > 0 then
    if exists (select 1 from public.branches b where b.id = s.branch_id and (b.shift_start_time is not null and b.shift_end_time is not null)) then
      if not exists (
        select 1 from public.branches b
        where b.id = s.branch_id
          and (case when b.shift_start_time <= b.shift_end_time
                    then (now() at time zone 'Africa/Cairo')::time between b.shift_start_time and b.shift_end_time
                    else ((now() at time zone 'Africa/Cairo')::time >= b.shift_start_time or (now() at time zone 'Africa/Cairo')::time <= b.shift_end_time)
               end)
      ) then
        raise exception 'OUTSIDE_BRANCH_HOURS';
      end if;
    elsif not exists (select 1 from public.cash_shifts cs where cs.branch_id=s.branch_id and cs.closed_at is null) then
      raise exception 'SHIFT_REQUIRED';
    end if;
  end if;
  end if;
  -- The same request sent twice (a retry, a reload mid-save, a double click) must not post a second return: the number
  -- the caller minted identifies the request, so a repeat hands back the return that already exists.
  if nullif(trim(coalesce(p_document_no,'')),'') is not null then
    select r.id into v_existing from public.returns r where r.branch_id=s.branch_id and r.document_no=upper(trim(p_document_no));
    if v_existing is not null then
      if exists(select 1 from public.returns r where r.id=v_existing and r.original_sale_id=p_sale) then return v_existing; end if;
      raise exception 'RETURN_DOCUMENT_NO_EXISTS';
    end if;
  end if;
  v_doc := coalesce(nullif(upper(trim(coalesce(p_document_no,''))),''), public.next_document_no('RETURN'));
  select id into location_id from public.locations where branch_id=s.branch_id and kind='branch' and active limit 1;
  if location_id is null then raise exception 'BRANCH_LOCATION_MISSING'; end if;
  insert into public.returns(original_sale_id,branch_id,document_no,reason) values(p_sale,s.branch_id,v_doc,p_reason) returning id into rid;
  -- Money already paid back on this sale, and what is left of the money the customer actually handed over.
  select coalesce(sum(rl.refund_minor),0) into v_refunded from public.return_lines rl join public.returns r on r.id=rl.return_id where r.original_sale_id=p_sale;
  v_paid_left := greatest(s.paid_minor - v_refunded, 0);
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    select coalesce(sum(quantity),0) into sold from public.sale_lines where sale_id=p_sale and variant_id=ln.variant_id;
    select coalesce(sum(rl.quantity),0) into returned from public.return_lines rl join public.returns r on r.id=rl.return_id where r.original_sale_id=p_sale and rl.variant_id=ln.variant_id;
    -- The refund is the share the customer actually paid for these units: the invoice's own discount and VAT are
    -- applied the same way the invoice applied them, and the ratio is what was collected over what was invoiced.
    select coalesce(sum(l.quantity*l.unit_price_minor),0) into v_gross from public.sale_lines l where l.sale_id=p_sale;
    v_ratio := case when v_gross>0 then s.paid_minor::numeric/v_gross else 1 end;
    -- Units are taken from the sale's own lines in order, so a variant sold twice on one invoice at two prices refunds
    -- each unit at the price of the line it came from. `returned` units are already consumed from the front.
    v_taken := 0; v_line_refund := 0::numeric; v_skip := returned;
    for ln_sale in select l.id, l.quantity, l.unit_price_minor from public.sale_lines l
                   where l.sale_id=p_sale and l.variant_id=ln.variant_id order by l.id loop
      exit when v_taken >= ln.quantity;
      v_avail := greatest(ln_sale.quantity - least(v_skip, ln_sale.quantity), 0);
      v_skip := greatest(v_skip - ln_sale.quantity, 0);
      v_use := least(v_avail, ln.quantity - v_taken);
      if v_use > 0 then
        v_line_refund := v_line_refund + (v_use::numeric * ln_sale.unit_price_minor);
        v_taken := v_taken + v_use;
      end if;
    end loop;
    if v_taken < ln.quantity then raise exception 'RETURN_QUANTITY_EXCEEDED'; end if;
    -- Never more than what is left of the collected money on this sale.
    v_refund_line := least(round(v_line_refund * v_ratio)::bigint, v_paid_left);
    v_paid_left := v_paid_left - v_refund_line;
    refund:=refund+v_refund_line;
    insert into public.return_lines(return_id,variant_id,quantity,refund_minor) values(rid,ln.variant_id,ln.quantity,v_refund_line);
    if ln.quantity<1 or returned+ln.quantity>sold then raise exception 'RETURN_QUANTITY_EXCEEDED'; end if;

    insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
      values(c,location_id,ln.variant_id,'return_in',ln.quantity,'return',rid,p_reason);
  end loop;
  -- The money left the till with the customer, so the cashbox has to show it.
  select cb.id into v_box from public.cashboxes cb
   where cb.company_id = c and cb.branch_id = s.branch_id and cb.active
   order by cb.name limit 1;
  if v_box is not null and refund > 0 then
    insert into public.cashbox_movements(cashbox_id,kind,amount_minor,reference_type,reference_id,created_by,reason)
    values(v_box,'refund',refund,'return',rid,auth.uid(),'استرداد مرتجع '||v_doc);
  end if;
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
    values(c,auth.uid(),s.branch_id,'sale.returned','return',rid::text,jsonb_build_object('saleId',p_sale,'refundMinor',refund,'reason',p_reason));
  return rid;
end $function$

