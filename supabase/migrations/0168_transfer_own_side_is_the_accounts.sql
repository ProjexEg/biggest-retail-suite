-- A branch's own side of a transfer is the account's, not a choice: the screen locks it and this function refuses
-- anything else. The caller names the counterparty; the destination is derived from the caller's profile.
create or replace function public.create_stock_transfer(p_from uuid, p_to uuid, p_document_no text default null, p_lines jsonb default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare
  c uuid := public.current_company_id();
  uid uuid := auth.uid();
  role_name public.app_role := public.current_app_role();
  transfer_id uuid;
  ln record;
  v_doc text;
  my_location uuid;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if role_name = 'branch' then
    select id into my_location from public.locations
     where company_id = c and active and kind = 'branch'
       and branch_id = (select branch_id from public.profiles where id = uid)
     limit 1;
    if my_location is null then raise exception 'BRANCH_LOCATION_MISSING'; end if;
    -- Receiving into its own location only, and never from itself.
    if p_to is distinct from my_location then raise exception 'TRANSFER_SIDE_NOT_YOURS'; end if;
    if p_from is not distinct from my_location then raise exception 'INVALID_LOCATIONS'; end if;
  elsif role_name not in ('super_admin','admin','stock_keeper') then
    raise exception 'FORBIDDEN';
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
