-- A return refunded the list price of the units even when the invoice carried a discount or VAT, so the shop paid back
-- more than the customer ever paid (829 EGP across the 60 existing return lines). The refund is now the paid share, and
-- units are taken from the sale's own lines in order so a variant sold twice at two prices refunds each at its own price.
CREATE OR REPLACE FUNCTION public.post_sale_return(p_sale uuid, p_document_no text DEFAULT NULL::text, p_reason text DEFAULT NULL::text, p_lines jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.sales%rowtype; c uuid:=public.current_company_id(); rid uuid; ln record; ln_sale record; sold int; returned int; refund bigint:=0; location_id uuid; v_doc text; v_box uuid; v_gross bigint; v_ratio numeric; v_taken int; v_avail int; v_use int; v_skip int; v_line_refund numeric; v_refund_line bigint;
begin
  select * into s from public.sales where id=p_sale and company_id=c for update;
  if not found or s.training then raise exception 'SALE_NOT_RETURNABLE'; end if;
  if public.current_app_role() not in ('super_admin','admin','branch_manager','cashier') then raise exception 'FORBIDDEN'; end if;
  v_doc := coalesce(nullif(upper(trim(coalesce(p_document_no,''))),''), public.next_document_no('RETURN'));
  if s.branch_id is distinct from (select branch_id from public.profiles where id=auth.uid()) and public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN_BRANCH'; end if;
  select id into location_id from public.locations where branch_id=s.branch_id and kind='branch' and active limit 1;
  if location_id is null then raise exception 'BRANCH_LOCATION_MISSING'; end if;
  insert into public.returns(original_sale_id,branch_id,document_no,reason) values(p_sale,s.branch_id,v_doc,p_reason) returning id into rid;
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    select coalesce(sum(quantity),0) into sold from public.sale_lines where sale_id=p_sale and variant_id=ln.variant_id;
    select coalesce(sum(rl.quantity),0) into returned from public.return_lines rl join public.returns r on r.id=rl.return_id where r.original_sale_id=p_sale and rl.variant_id=ln.variant_id;
    -- The refund is the share the customer actually paid for these units: the invoice's own discount and VAT are
    -- applied the same way the invoice applied them, so a return on a discounted invoice never pays back list price.
    select coalesce(sum(l.quantity*l.unit_price_minor),0) into v_gross from public.sale_lines l where l.sale_id=p_sale;
    v_ratio := case when v_gross>0 then s.total_minor::numeric/v_gross else 1 end;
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
    v_refund_line := round(v_line_refund * v_ratio)::bigint;
    refund:=refund+v_refund_line;
    insert into public.return_lines(return_id,variant_id,quantity,refund_minor) values(rid,ln.variant_id,ln.quantity,v_refund_line);
    if ln.quantity<1 or returned+ln.quantity>sold then raise exception 'RETURN_QUANTITY_EXCEEDED'; end if;

    insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
      values(c,location_id,ln.variant_id,'return_in',ln.quantity,'return',rid,p_reason);
  end loop;
  -- The money left the till with the customer, so the cashbox has to show it. Until now only the seed
  -- data carried refund movements: a return taken in the admin gave stock back and recorded the refund
  -- amount while the cash ledger kept the full amount in the box.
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
;
