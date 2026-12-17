-- 0142: the office asks the permission matrix who may take a return, the same way the till now does.
--
-- post_sale_return refused anyone whose role was not one of super_admin, admin, branch_manager or cashier. That is
-- the role-name gate the branch program carried, and it is what made a "branch manager" concept load-bearing: a
-- branch account whose role is not on the list could not give a refund even when the company's matrix said it may.
-- The gate now reads sales.return through has_permission(), which covers the role's own row and any custom role the
-- company attached to the person.
--
-- Nothing else about the function changes. The rebuild is from the definition that was live before this file (0131,
-- which itself rebuilt 0124): the gate still runs before the sale is read, a voided invoice is still refused, the
-- return window still applies, the branch scoping check is untouched, a refund still needs an open shift, a repeated
-- document number still returns the existing return, the paid-share refund arithmetic is unchanged, the cashbox row
-- and the stock movement are still written, and the audit row is unchanged.

CREATE OR REPLACE FUNCTION public.post_sale_return(p_sale uuid, p_document_no text DEFAULT NULL::text, p_reason text DEFAULT NULL::text, p_lines jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.sales%rowtype; c uuid:=public.current_company_id(); rid uuid; ln record; ln_sale record; sold int; returned int; refund bigint:=0; location_id uuid; v_doc text; v_box uuid; v_gross bigint; v_ratio numeric; v_taken int; v_avail int; v_use int; v_skip int; v_line_refund numeric; v_refund_line bigint; v_existing uuid; v_refunded bigint; v_paid_left bigint;
begin
  -- The role gate comes before the sale is read: otherwise a caller with no right to return anything could tell a
  -- real sale id from a fake one by the error he gets, and would lock a row he cannot touch.
  -- Who may take a return is the office's own permission matrix, not a list of role names: the branch signs in with
  -- one account, and a role the company never invented must not be what decides whether a refund can be given.
  if not public.has_permission('sales.return') then raise exception 'FORBIDDEN'; end if;
  select * into s from public.sales where id=p_sale and company_id=c for update;
  if not found or s.training then raise exception 'SALE_NOT_RETURNABLE'; end if;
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
  if s.paid_minor > 0 and not exists (select 1 from public.cash_shifts cs where cs.branch_id=s.branch_id and cs.closed_at is null) then
    raise exception 'SHIFT_REQUIRED';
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
end $function$;

revoke all on function public.post_sale_return(uuid,text,text,jsonb) from public, anon;
grant execute on function public.post_sale_return(uuid,text,text,jsonb) to authenticated;
