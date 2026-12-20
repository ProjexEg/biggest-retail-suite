-- 0195: a transfer is approved and sent by the side it leaves, and received by the side it is going to.
--
-- The console offered «فحص واستلام» on every transfer in transit, so the account that sent a transfer from the warehouse
-- could inspect and receive its own outgoing delivery. The buttons now follow the direction of the transfer and the
-- caller's place in it, and these two functions refuse the wrong side as well - a hidden button with a live endpoint is
-- the same defect one layer down.
--
-- The side is read from the caller's branch: a person with a branch may only send from that branch's location and only
-- receive into it. A company-wide account (super_admin, admin) has no branch and oversees both sides, which is what it
-- already did. Nothing changes about what receiving a transfer does to stock, only who may do it.

-- The account's own place in the stock flow, used by every function that moves stock between locations. A branch login
-- works at its branch's location, a stock keeper at the warehouse, and a company-wide account (super admin, admin) has
-- no single place and is not restricted. The online store is nobody's home: it receives stock, it never sends any.
create or replace function public.my_stock_location()
returns uuid language sql stable security definer set search_path = public as $$
  select case
    when public.current_company_id() is null then null
    when public.current_app_role() in ('super_admin','admin') then null
    when public.current_app_role() = 'branch' then (
      select l.id from public.locations l
       where l.company_id = public.current_company_id() and l.active and l.kind = 'branch'
         and l.branch_id = public.current_branch_id() limit 1)
    else (
      select l.id from public.locations l
       where l.company_id = public.current_company_id() and l.active and l.kind = 'main_warehouse' limit 1)
  end
$$;
revoke all on function public.my_stock_location() from public, anon;
grant execute on function public.my_stock_location() to authenticated;

create or replace function public.approve_stock_transfer(p_transfer uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  transfer_row public.transfers%rowtype;
  line record;
  available_qty bigint;
  reserved_qty bigint;
  role_name public.app_role := public.current_app_role();
  home uuid := public.my_stock_location();
begin
  select * into transfer_row from public.transfers
    where id = p_transfer and company_id = public.current_company_id() for update;
  if not found or role_name not in ('super_admin','admin','stock_keeper','branch') then raise exception 'FORBIDDEN'; end if;
  if home is not null and transfer_row.from_location is distinct from home then raise exception 'FORBIDDEN_NOT_SENDER'; end if;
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
  home uuid := public.my_stock_location();
begin
  select * into t from public.transfers
    where id = p_transfer and company_id = public.current_company_id() for update;
  if not found or public.current_app_role() not in ('super_admin','admin','stock_keeper','branch') then raise exception 'FORBIDDEN'; end if;
  if home is not null and t.from_location is distinct from home then raise exception 'FORBIDDEN_NOT_SENDER'; end if;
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
declare t public.transfers%rowtype; ln record; sent int; received int; all_done boolean; home uuid := public.my_stock_location();
begin
  select * into t from public.transfers where id=p_transfer and company_id=public.current_company_id() for update;
  if not found or public.current_app_role() not in ('super_admin','admin','stock_keeper','branch','branch_manager') then raise exception 'FORBIDDEN'; end if;
  -- The receiving side, whoever they are: a person with a branch receives only into that branch's location. This used to
  -- be checked for branch managers only, which let a stock keeper receive a transfer he had sent out himself.
  if home is not null and t.to_location is distinct from home then raise exception 'FORBIDDEN_NOT_RECEIVER'; end if;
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
