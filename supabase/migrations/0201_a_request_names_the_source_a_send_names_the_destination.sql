-- 0201: a transfer is either a send or a request, and each names its own side.
--
-- 0197 made every transfer leave from the account's own place, which is right for a send: a branch that ships stock out
-- of its own store room approves and sends it. It is wrong for a request. The transfers screen lets a person search an
-- item, see every place that holds it and ask one of them for it - the branch near him, the warehouse, whichever - and
-- that transfer leaves from the place he picked, not from him. Under 0197 that request was refused.
--
-- So a transfer must name exactly one of the caller's own places: the source when he is sending, the destination when he
-- is asking. Never both, never neither. Approving and sending stay with the source side, receiving stays with the
-- destination side (0195), so a request is approved and sent by the place it was asked of, and received by the person
-- who asked.

create or replace function public.create_stock_transfer(p_from uuid, p_to uuid, p_document_no text default null, p_lines jsonb default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare
  c uuid := public.current_company_id();
  uid uuid := auth.uid();
  role_name public.app_role := public.current_app_role();
  transfer_id uuid;
  ln record;
  v_doc text;
  home uuid := public.my_stock_location();
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if role_name not in ('super_admin','admin','stock_keeper','branch') then raise exception 'FORBIDDEN'; end if;
  if home is not null then
    if p_from is distinct from home and p_to is distinct from home then raise exception 'TRANSFER_SIDE_NOT_YOURS'; end if;
    if p_from is not distinct from home and p_to is not distinct from home then raise exception 'INVALID_LOCATIONS'; end if;
  end if;
  v_doc := coalesce(nullif(upper(trim(coalesce(p_document_no,''))),''), public.next_document_no('TRANSFER'));
  if p_from = p_to or not exists(select 1 from public.locations where id=p_from and company_id=c and active) or not exists(select 1 from public.locations where id=p_to and company_id=c and active) then raise exception 'INVALID_LOCATIONS'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 then raise exception 'INVALID_LINES'; end if;
  insert into public.transfers(company_id,document_no,from_location,to_location,status,created_by) values(c,v_doc,p_from,p_to,'draft',uid) returning id into transfer_id;
  for ln in select (x->>'variantId')::uuid variant_id, (x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    if ln.quantity < 1 or not exists(select 1 from public.variants v join public.models m on m.id=v.model_id where v.id=ln.variant_id and m.company_id=c and v.active and m.active) then raise exception 'INVALID_TRANSFER_LINE'; end if;
    insert into public.transfer_lines(transfer_id,variant_id,quantity_sent) values(transfer_id,ln.variant_id,ln.quantity);
  end loop;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,after_data) values(c,uid,'transfer.created','transfer',transfer_id::text,jsonb_build_object('from',p_from,'to',p_to,'lines',p_lines));
  return transfer_id;
end $$;
revoke all on function public.create_stock_transfer(uuid,uuid,text,jsonb) from public, anon;
grant execute on function public.create_stock_transfer(uuid,uuid,text,jsonb) to authenticated;
