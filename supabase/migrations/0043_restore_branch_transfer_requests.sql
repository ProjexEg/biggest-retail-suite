-- 0043_restore_branch_transfer_requests.sql
-- 0038 re-created create_stock_transfer from its 0008 text, which silently dropped the branch path
-- added in 0036: a branch user asking another branch or the warehouse for stock for itself. The
-- function now carries both the document-number generation from 0038 and the branch rules from 0036.
CREATE OR REPLACE FUNCTION public.create_stock_transfer(p_from uuid, p_to uuid, p_document_no text default null, p_lines jsonb default null)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid:=public.current_company_id(); uid uuid:=auth.uid(); transfer_id uuid; ln record; v_doc text;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  v_doc := coalesce(nullif(upper(trim(coalesce(p_document_no,''))),''), public.next_document_no('TRANSFER'));
  -- company-wide roles may move stock anywhere; a branch user may only ASK another branch for stock for himself
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') then
    if not public.is_branch_user() then raise exception 'FORBIDDEN'; end if;
    if not public.owns_location(p_to) then raise exception 'FORBIDDEN_DESTINATION'; end if;
    if public.owns_location(p_from) then raise exception 'TRANSFER_FROM_OWN_BRANCH'; end if;
  end if;
  if p_from=p_to or not exists(select 1 from public.locations where id=p_from and company_id=c and active) or not exists(select 1 from public.locations where id=p_to and company_id=c and active) then raise exception 'INVALID_LOCATIONS'; end if;
  if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<1 then raise exception 'INVALID_LINES'; end if;
  insert into public.transfers(company_id,document_no,from_location,to_location,status,created_by) values(c,v_doc,p_from,p_to,'draft',uid) returning id into transfer_id;
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    if ln.quantity<1 or not exists(select 1 from public.variants v join public.models m on m.id=v.model_id where v.id=ln.variant_id and m.company_id=c and v.active and m.active) then raise exception 'INVALID_TRANSFER_LINE'; end if;
    insert into public.transfer_lines(transfer_id,variant_id,quantity_sent) values(transfer_id,ln.variant_id,ln.quantity);
  end loop;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,after_data) values(c,uid,'transfer.created','transfer',transfer_id::text,jsonb_build_object('from',p_from,'to',p_to,'lines',p_lines));
  return transfer_id;
end $function$;
revoke all on function public.create_stock_transfer(uuid,uuid,text,jsonb) from public, anon;
grant execute on function public.create_stock_transfer(uuid,uuid,text,jsonb) to authenticated;
