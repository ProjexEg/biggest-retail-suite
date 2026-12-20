-- 0213: every action on a transfer belongs to a side of that transfer, and the side is the account's own places.
--
-- 0195 gave the four stock-moving actions a side, but it read that side from one location (my_stock_location) and only
-- approve, send and receive asked the question. Two holes stayed open:
--   * a side with no location read as "no restriction". A branch whose location was deactivated, or a warehouse with
--     none, could approve, send, receive and cancel every transfer in the company. The warehouse is a real case: its
--     location is found by kind, and nothing guaranteed the kind was there.
--   * «رفض» and «حذف» had no side at all, so the warehouse could cancel a transfer between two branches.
--
-- The side is now a set of locations, because a branch may hold more than one, and an empty set means "you are on no
-- side of any transfer" instead of "you may do anything". All six actions ask the same question. Company-wide accounts
-- (super admin, admin) keep both sides: they oversee every transfer, which is what they already did.

create or replace function public.my_stock_locations()
returns uuid[] language sql stable security definer set search_path = public as $$
  select case
    when public.current_company_id() is null then '{}'::uuid[]
    when public.current_app_role() in ('super_admin','admin') then null
    when public.current_app_role() in ('branch','branch_manager') then (
      select coalesce(array_agg(l.id order by l.id), '{}'::uuid[]) from public.locations l
       where l.company_id = public.current_company_id() and l.active and l.kind = 'branch'
         and l.branch_id = public.current_branch_id())
    else (
      select coalesce(array_agg(l.id order by l.id), '{}'::uuid[]) from public.locations l
       where l.company_id = public.current_company_id() and l.active and l.kind = 'main_warehouse')
  end
$$;
revoke all on function public.my_stock_locations() from public, anon;
grant execute on function public.my_stock_locations() to authenticated;

-- Is this place on the caller's side of a stock move? A company-wide account is on every side.
create or replace function public.on_my_stock_side(p_location uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case when public.my_stock_locations() is null then true
              else p_location = any(public.my_stock_locations()) end
$$;
revoke all on function public.on_my_stock_side(uuid) from public, anon;
grant execute on function public.on_my_stock_side(uuid) to authenticated;

-- The transfer list follows the same side. The old policy read one location per account, so a branch that holds two
-- locations lost sight of the transfers into its second one, and a warehouse with no location fell through to a branch's
-- transfers instead of none. Company-wide accounts, and the accountant, keep the whole company.
drop policy if exists company_isolation_transfers on public.transfers;
create policy company_isolation_transfers on public.transfers for select using (
  company_id = public.current_company_id() and (
    public.current_app_role() in ('super_admin','admin','accountant')
    or public.my_stock_locations() is null
    or from_location = any(public.my_stock_locations())
    or to_location = any(public.my_stock_locations())
  )
);

create or replace function public.create_stock_transfer(p_from uuid, p_to uuid, p_document_no text default null, p_lines jsonb default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.current_company_id();
  uid uuid := auth.uid();
  role_name public.app_role := public.current_app_role();
  transfer_id uuid;
  ln record;
  v_doc text;
  from_mine boolean;
  to_mine boolean;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if role_name not in ('super_admin','admin','stock_keeper','branch') then raise exception 'FORBIDDEN'; end if;
  from_mine := public.on_my_stock_side(p_from);
  to_mine := public.on_my_stock_side(p_to);
  -- A company-wide account has no place of its own and may open a transfer between any two locations; an account with a
  -- place of its own opens only transfers that touch it, on one side.
  if public.my_stock_locations() is not null then
    if not (from_mine or to_mine) then raise exception 'TRANSFER_SIDE_NOT_YOURS'; end if;
    if from_mine and to_mine then raise exception 'INVALID_LOCATIONS'; end if;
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

create or replace function public.approve_stock_transfer(p_transfer uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  transfer_row public.transfers%rowtype;
  line record;
  available_qty bigint;
  reserved_qty bigint;
  role_name public.app_role := public.current_app_role();
begin
  select * into transfer_row from public.transfers
    where id = p_transfer and company_id = public.current_company_id() for update;
  if not found or role_name not in ('super_admin','admin','stock_keeper','branch') then raise exception 'FORBIDDEN'; end if;
  if not public.on_my_stock_side(transfer_row.from_location) then raise exception 'FORBIDDEN_NOT_SENDER'; end if;
  if transfer_row.status <> 'draft' then raise exception 'INVALID_TRANSFER_STATE'; end if;

  for line in select variant_id,quantity_sent from public.transfer_lines where transfer_id = p_transfer loop
    perform pg_advisory_xact_lock(hashtextextended(transfer_row.from_location::text || line.variant_id::text, 29));
    select coalesce(sum(quantity_delta),0) into available_qty
      from public.stock_movements where company_id = transfer_row.company_id
        and location_id = transfer_row.from_location and variant_id = line.variant_id;
    select coalesce(sum(quantity),0) into reserved_qty
      from public.stock_reservations where location_id = transfer_row.from_location
        and variant_id = line.variant_id and status = 'active' and expires_at > now();
    if available_qty - reserved_qty < line.quantity_sent then raise exception 'INSUFFICIENT_STOCK'; end if;
  end loop;

  update public.transfers set status = 'approved' where id = p_transfer;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(transfer_row.company_id,auth.uid(),'transfer.approved','transfer',p_transfer::text,
    jsonb_build_object('status','draft'),jsonb_build_object('status','approved'));
end $$;

create or replace function public.dispatch_stock_transfer(p_transfer uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  t public.transfers%rowtype;
  ln record;
  available bigint;
  reserved bigint;
begin
  select * into t from public.transfers
    where id = p_transfer and company_id = public.current_company_id() for update;
  if not found or public.current_app_role() not in ('super_admin','admin','stock_keeper','branch') then raise exception 'FORBIDDEN'; end if;
  if not public.on_my_stock_side(t.from_location) then raise exception 'FORBIDDEN_NOT_SENDER'; end if;
  if t.status not in ('approved','preparing') then raise exception 'TRANSFER_MUST_BE_APPROVED_FIRST'; end if;

  for ln in select variant_id,quantity_sent from public.transfer_lines where transfer_id = p_transfer loop
    perform pg_advisory_xact_lock(hashtextextended(t.from_location::text || ln.variant_id::text, 29));
    select coalesce(sum(quantity_delta),0) into available
      from public.stock_movements where company_id = t.company_id and location_id = t.from_location and variant_id = ln.variant_id;
    select coalesce(sum(quantity),0) into reserved
      from public.stock_reservations where location_id = t.from_location and variant_id = ln.variant_id
        and status = 'active' and expires_at > now();
    if available - reserved < ln.quantity_sent then raise exception 'INSUFFICIENT_STOCK'; end if;
    insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
    values(t.company_id,t.from_location,ln.variant_id,'transfer_out',-ln.quantity_sent,'transfer',p_transfer,'إرسال تحويل');
  end loop;

  update public.transfers set status = 'in_transit' where id = p_transfer;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(t.company_id,auth.uid(),'transfer.dispatched','transfer',p_transfer::text,
    jsonb_build_object('status',t.status),jsonb_build_object('status','in_transit'));
end $$;

create or replace function public.receive_stock_transfer(p_transfer uuid,p_lines jsonb)
returns text language plpgsql security definer set search_path=public as $$
declare t public.transfers%rowtype; ln record; sent int; received int; all_done boolean;
begin
  select * into t from public.transfers where id=p_transfer and company_id=public.current_company_id() for update;
  if not found or public.current_app_role() not in ('super_admin','admin','stock_keeper','branch','branch_manager') then raise exception 'FORBIDDEN'; end if;
  -- The receiving side, whoever they are. This is the action a sender must never be offered: a warehouse that sent a
  -- transfer cannot also inspect and receive it, and a branch cannot receive into itself what it sent out.
  -- One place is nobody's home: the online store is a pool, not a desk with a person at it, so the warehouse that filled
  -- it confirms the handover. Without this the pool could only be filled by a company-wide account, and a transfer into it
  -- would sit in transit for ever.
  if not public.on_my_stock_side(t.to_location) then
    if not (public.on_my_stock_side(t.from_location)
            and exists(select 1 from public.locations l where l.id = t.to_location and l.kind = 'online')) then
      raise exception 'FORBIDDEN_NOT_RECEIVER';
    end if;
  end if;
  if t.status not in ('in_transit','partially_received') then raise exception 'INVALID_TRANSFER_STATE'; end if;
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    select quantity_sent,quantity_received into sent,received from public.transfer_lines where transfer_id=p_transfer and variant_id=ln.variant_id for update;
    if not found or ln.quantity<0 or received+ln.quantity>sent then raise exception 'INVALID_RECEIVED_QUANTITY'; end if;
    if ln.quantity>0 then
      update public.transfer_lines set quantity_received=quantity_received+ln.quantity where transfer_id=p_transfer and variant_id=ln.variant_id;
      insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
        values(t.company_id,t.to_location,ln.variant_id,'transfer_in',ln.quantity,'transfer',p_transfer,'استلام تحويل');
    end if;
  end loop;
  select bool_and(quantity_received=quantity_sent) into all_done from public.transfer_lines where transfer_id=p_transfer;
  update public.transfers set status=case when all_done then 'completed'::public.transfer_status else 'partially_received'::public.transfer_status end where id=p_transfer;
  return case when all_done then 'completed' else 'partially_received' end;
end $$;

create or replace function public.refuse_stock_transfer(p_transfer uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare t public.transfers%rowtype;
begin
  select * into t from public.transfers where id = p_transfer and company_id = public.current_company_id() for update;
  if not found then raise exception 'TRANSFER_NOT_FOUND'; end if;
  if t.status not in ('draft','approved','preparing') then raise exception 'INVALID_TRANSFER_STATE'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper','branch','branch_manager') then raise exception 'FORBIDDEN'; end if;
  -- Either side may end a transfer that has not moved stock: the branch asked may decline, the sender may withdraw.
  -- Nobody outside the transfer may cancel it, which is what let the warehouse cancel a transfer between two branches.
  if not (public.on_my_stock_side(t.from_location) or public.on_my_stock_side(t.to_location)) then raise exception 'FORBIDDEN'; end if;
  update public.transfers set status = 'cancelled' where id = p_transfer;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(t.company_id,auth.uid(),'transfer.refused','transfer',p_transfer::text,
    jsonb_build_object('status',t.status),jsonb_build_object('status','cancelled','reason',coalesce(p_reason,'')));
end $$;

create or replace function public.delete_stock_transfer(p_transfer uuid)
returns void language plpgsql security definer set search_path = public as $$
declare t public.transfers%rowtype;
begin
  select * into t from public.transfers
   where id = p_transfer and company_id = public.current_company_id() for update;
  if not found then raise exception 'TRANSFER_NOT_FOUND'; end if;
  if t.status <> 'draft' then raise exception 'ONLY_DRAFTS_CAN_BE_DELETED'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper','branch','branch_manager') then raise exception 'FORBIDDEN'; end if;
  -- A draft belongs to whoever wrote it and to the side it leaves from. A branch that asked for stock can drop its own
  -- request; the warehouse can drop a draft it made; nobody can delete a draft between two other places.
  if not (t.created_by = auth.uid() or public.on_my_stock_side(t.from_location)) then raise exception 'FORBIDDEN'; end if;

  delete from public.transfer_lines where transfer_id = p_transfer;
  delete from public.transfers where id = p_transfer;

  insert into public.audit_logs(company_id, actor_id, action, entity, entity_id, before_data, after_data)
  values(t.company_id, auth.uid(), 'transfer.deleted_draft', 'transfer', p_transfer::text,
    jsonb_build_object('document_no',t.document_no,'status',t.status,'from_location',t.from_location,'to_location',t.to_location),
    jsonb_build_object('deleted',true));
end $$;
