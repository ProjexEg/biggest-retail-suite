-- 0282: a transfer that waited too long says it is busy, instead of answering 500.
--
-- What happened on production (20 Dec, 23:32): the «اعتماد» button on a transfer answered HTTP 500 once out of 89.
-- The exception was 57014, a statement timeout, and it was not one of the function's own refusals - every refusal in
-- these six functions is a plain `raise exception 'CODE'`, which PostgREST answers 400 with `code: P0001`. 57014 is
-- not in PostgREST's mapping, so it leaves as 500 and the console can only say "the server failed".
--
-- Why a timeout is even possible: every one of these functions takes the transfer row with `for update`, and approve
-- and dispatch then take an advisory lock on (location, variant). A batch of transfers running at the same moment
-- queues behind those locks, and the `authenticated` role's statement_timeout (8s) cancels the queued call. Under the
-- 1000-operation run the database was carrying two agents at once, which is exactly when one call out of 89 waits.
--
-- What this migration does: the six functions catch `query_canceled` and answer `TRANSFER_BUSY`, a P0001, so the
-- console gets 400 with a name it can explain and retry, and a person is never shown a server error for a lock.
--
-- What it deliberately does not do: it does not touch statement_timeout. That is a database setting and the owner's
-- decision, not something a function reaches for.
--
-- Bodies are the tree's last definition of each function plus the two rewrites that production carries and the files
-- do not: 0263's role guard (`coalesce(public.current_app_role()::text,'')`) and this migration's wrapper. Nothing
-- else moved, so a literal diff against production shows the wrapper and nothing more.
--
-- Privileges are not touched: CREATE OR REPLACE keeps the ACL it finds.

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
  exception when query_canceled then raise exception 'TRANSFER_BUSY';
  end;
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
  exception when query_canceled then raise exception 'TRANSFER_BUSY';
  end;
end $$;

create or replace function public.dispatch_stock_transfer(p_transfer uuid)
returns void language plpgsql security definer set search_path=public as $$
declare
  t public.transfers%rowtype;
  ln record;
  available bigint;
  reserved bigint;
  from_branch uuid;
begin
  begin
    select * into t from public.transfers
      where id = p_transfer and company_id = public.current_company_id() for update;
    if not found or coalesce(public.current_app_role()::text,'') not in ('super_admin','admin','stock_keeper','branch') then raise exception 'FORBIDDEN'; end if;
    if not public.on_my_stock_side(t.from_location) then raise exception 'FORBIDDEN_NOT_SENDER'; end if;
    if t.status not in ('approved','preparing') then raise exception 'TRANSFER_MUST_BE_APPROVED_FIRST'; end if;

    select branch_id into from_branch from public.locations where id = t.from_location and kind = 'branch';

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
      -- What left the shelf leaves the offline promise too, never below what the branch already sold offline.
      if from_branch is not null then
        update public.branch_offline_quotas
           set allocated = greatest(consumed, allocated - ln.quantity_sent), version = version + 1
         where branch_id = from_branch and variant_id = ln.variant_id;
      end if;
    end loop;

    update public.transfers set status = 'in_transit' where id = p_transfer;
    insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
    values(t.company_id,auth.uid(),'transfer.dispatched','transfer',p_transfer::text,
      jsonb_build_object('status',t.status),jsonb_build_object('status','in_transit'));
  exception when query_canceled then raise exception 'TRANSFER_BUSY';
  end;
end $$;

create or replace function public.receive_stock_transfer(p_transfer uuid,p_lines jsonb)
returns text language plpgsql security definer set search_path=public as $$
declare t public.transfers%rowtype; ln record; sent int; received int; all_done boolean;
begin
  begin
    select * into t from public.transfers where id=p_transfer and company_id=public.current_company_id() for update;
    if not found or coalesce(public.current_app_role()::text,'') not in ('super_admin','admin','stock_keeper','branch','branch_manager') then raise exception 'FORBIDDEN'; end if;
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
  exception when query_canceled then raise exception 'TRANSFER_BUSY';
  end;
end $$;

create or replace function public.refuse_stock_transfer(p_transfer uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare t public.transfers%rowtype;
begin
  begin
    select * into t from public.transfers where id = p_transfer and company_id = public.current_company_id() for update;
    if not found then raise exception 'TRANSFER_NOT_FOUND'; end if;
    if coalesce(public.current_app_role()::text,'') not in ('super_admin','admin','stock_keeper','branch','branch_manager') then raise exception 'FORBIDDEN'; end if;
    if t.status not in ('draft','approved','preparing') then raise exception 'INVALID_TRANSFER_STATE'; end if;
    -- Nobody outside the transfer may cancel it: the branch asked may decline, the sender may withdraw.
    if not (public.on_my_stock_side(t.from_location) or public.on_my_stock_side(t.to_location)) then raise exception 'FORBIDDEN'; end if;
    if t.status = 'draft' and not public.on_my_stock_side(t.from_location) then raise exception 'ONLY_THE_SENDER_CAN_DECLINE_A_DRAFT'; end if;
    update public.transfers set status = 'cancelled' where id = p_transfer;
    insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
    values(t.company_id,auth.uid(),'transfer.refused','transfer',p_transfer::text,
      jsonb_build_object('status',t.status),jsonb_build_object('status','cancelled','reason',coalesce(p_reason,'')));
  exception when query_canceled then raise exception 'TRANSFER_BUSY';
  end;
end $$;

create or replace function public.delete_stock_transfer(p_transfer uuid)
returns void language plpgsql security definer set search_path = public as $$
declare t public.transfers%rowtype;
begin
  begin
    select * into t from public.transfers
     where id = p_transfer and company_id = public.current_company_id() for update;
    if not found then raise exception 'TRANSFER_NOT_FOUND'; end if;
    if t.status <> 'draft' then raise exception 'ONLY_DRAFTS_CAN_BE_DELETED'; end if;
    if coalesce(public.current_app_role()::text,'') not in ('super_admin','admin','stock_keeper','branch','branch_manager') then raise exception 'FORBIDDEN'; end if;
    -- A draft belongs to whoever wrote it and to the side it leaves from. A branch that asked for stock can drop its own
    -- request; the warehouse can drop a draft it made; nobody can delete a draft between two other places.
    if not (t.created_by = auth.uid() or public.on_my_stock_side(t.from_location)) then raise exception 'FORBIDDEN'; end if;

    delete from public.transfer_lines where transfer_id = p_transfer;
    delete from public.transfers where id = p_transfer;

    insert into public.audit_logs(company_id, actor_id, action, entity, entity_id, before_data, after_data)
    values(t.company_id, auth.uid(), 'transfer.deleted_draft', 'transfer', p_transfer::text,
      jsonb_build_object('document_no',t.document_no,'status',t.status,'from_location',t.from_location,'to_location',t.to_location),
      jsonb_build_object('deleted',true));
  exception when query_canceled then raise exception 'TRANSFER_BUSY';
  end;
end $$;

-- Proves its own result, twice: every one of the six carries the handler, and the four that 0263 guards still read
-- the role through coalesce (a re-created body is exactly how that guard was lost before).
do $$
declare
  missing text[];
  unguarded text[];
  fn text;
begin
  foreach fn in array array['create_stock_transfer','approve_stock_transfer','dispatch_stock_transfer',
                            'receive_stock_transfer','refuse_stock_transfer','delete_stock_transfer'] loop
    if not exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = fn and p.prosrc like '%TRANSFER_BUSY%'
    ) then
      missing := coalesce(missing, '{}') || fn;
    end if;
  end loop;
  if cardinality(missing) > 0 then raise exception 'FUNCTION_STILL_ANSWERS_500: %', array_to_string(missing, ', '); end if;

  select coalesce(array_agg(p.proname order by p.proname), '{}') into unguarded
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname = any (array['delete_stock_transfer','dispatch_stock_transfer','receive_stock_transfer','refuse_stock_transfer'])
     and position('current_app_role()' in p.prosrc) > 0
     and position('coalesce(public.current_app_role()::text' in p.prosrc) = 0;
  if cardinality(unguarded) > 0 then raise exception 'ROLE_GUARD_MISSING_AFTER_MIGRATION: %', array_to_string(unguarded, ', '); end if;
end $$;
