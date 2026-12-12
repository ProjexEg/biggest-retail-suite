-- 0036: the new role model and the two-sided branch transfer flow.
--
-- Role names in the product change, but the stored values do not:
--   branch_manager -> shown as "فرع"        (a user tied to one branch)
--   stock_keeper   -> shown as "مسؤول المخزن"
--   cashier / accountant keep their names and become permission sets you can copy into a custom role.
-- Renaming the stored values would mean rewriting ~170 policy expressions that compare role text; the
-- product does not care what the enum is called, and this way nothing can lose access mid-migration.
--
-- Custom roles are real rows: a company can create "مسؤول الموقع" with a permission set, and assign it
-- to a user. A custom role never replaces the core role for branch scoping: it only adds permissions.

create table if not exists public.roles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  key text not null,
  name_ar text not null,
  description text,
  branch_scoped boolean not null default true,
  active boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (company_id, key)
);

create table if not exists public.role_permission_sets (
  role_id uuid not null references public.roles(id) on delete cascade,
  permission text not null,
  allowed boolean not null default true,
  primary key (role_id, permission)
);

alter table public.profiles add column if not exists custom_role_id uuid references public.roles(id);

alter table public.roles enable row level security;
alter table public.role_permission_sets enable row level security;

drop policy if exists roles_company_read on public.roles;
create policy roles_company_read on public.roles for select
  using (company_id = public.current_company_id());

drop policy if exists roles_company_write on public.roles;
create policy roles_company_write on public.roles for all
  using (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin'))
  with check (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin'));

drop policy if exists role_sets_company_read on public.role_permission_sets;
create policy role_sets_company_read on public.role_permission_sets for select
  using (role_id in (select id from public.roles where company_id = public.current_company_id()));

drop policy if exists role_sets_company_write on public.role_permission_sets;
create policy role_sets_company_write on public.role_permission_sets for all
  using (role_id in (select id from public.roles where company_id = public.current_company_id()) and public.current_app_role() in ('super_admin','admin'))
  with check (role_id in (select id from public.roles where company_id = public.current_company_id()) and public.current_app_role() in ('super_admin','admin'));

/** Branch of the signed-in user, or null for company-wide roles. */
create or replace function public.current_branch_id() returns uuid
language sql stable security definer set search_path = public as $$
  select branch_id from public.profiles where id = auth.uid();
$$;

/** True when the signed-in user is tied to one branch. */
create or replace function public.is_branch_user() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('branch_manager') from public.profiles where id = auth.uid()), false);
$$;

/** True when the given stock location belongs to the signed-in user's branch. */
create or replace function public.owns_location(p_location uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.locations l
    join public.profiles p on p.id = auth.uid()
    where l.id = p_location and l.company_id = p.company_id and l.branch_id = p.branch_id
  );
$$;

/** A permission is granted when the core role matrix allows it, or the user's custom role does. */
create or replace function public.has_permission(p_permission text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select bool_or(allowed) from public.role_permissions
    where company_id = public.current_company_id() and role = public.current_app_role() and permission = p_permission
  ), false) or coalesce((
    select bool_or(s.allowed) from public.role_permission_sets s
    join public.profiles p on p.custom_role_id = s.role_id
    where p.id = auth.uid() and s.permission = p_permission
  ), false);
$$;

/** What a branch user may see of other branches: availability per branch, never the central warehouse. */
create or replace function public.branch_availability(p_variant uuid default null)
returns table (branch_id uuid, branch_name text, variant_id uuid, available bigint)
language sql stable security definer set search_path = public as $$
  select b.id, b.name, m.variant_id, greatest(0, sum(m.quantity_delta))::bigint as available
  from public.stock_movements m
  join public.locations l on l.id = m.location_id
  join public.branches b on b.id = l.branch_id
  where m.company_id = public.current_company_id()
    and l.kind <> 'warehouse'
    and (p_variant is null or m.variant_id = p_variant)
  group by b.id, b.name, m.variant_id
  having greatest(0, sum(m.quantity_delta)) > 0;
$$;
CREATE OR REPLACE FUNCTION public.create_stock_transfer(p_from uuid, p_to uuid, p_document_no text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid:=public.current_company_id(); uid uuid:=auth.uid(); transfer_id uuid; ln record;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  -- company-wide roles may move stock anywhere; a branch user may only ASK another branch for stock for himself
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') then
    if not public.is_branch_user() then raise exception 'FORBIDDEN'; end if;
    if not public.owns_location(p_to) then raise exception 'FORBIDDEN_DESTINATION'; end if;
    if public.owns_location(p_from) then raise exception 'TRANSFER_FROM_OWN_BRANCH'; end if;
  end if;
  if p_from=p_to or not exists(select 1 from public.locations where id=p_from and company_id=c and active) or not exists(select 1 from public.locations where id=p_to and company_id=c and active) then raise exception 'INVALID_LOCATIONS'; end if;
  if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<1 then raise exception 'INVALID_LINES'; end if;
  insert into public.transfers(company_id,document_no,from_location,to_location,status,created_by) values(c,p_document_no,p_from,p_to,'draft',uid) returning id into transfer_id;
  for ln in select (x->>'variantId')::uuid variant_id,(x->>'quantity')::int quantity from jsonb_array_elements(p_lines) x loop
    if ln.quantity<1 or not exists(select 1 from public.variants v join public.models m on m.id=v.model_id where v.id=ln.variant_id and m.company_id=c and v.active and m.active) then raise exception 'INVALID_TRANSFER_LINE'; end if;
    insert into public.transfer_lines(transfer_id,variant_id,quantity_sent) values(transfer_id,ln.variant_id,ln.quantity);
  end loop;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,after_data) values(c,uid,'transfer.created','transfer',transfer_id::text,jsonb_build_object('from',p_from,'to',p_to,'lines',p_lines));
  return transfer_id;
end $function$;
CREATE OR REPLACE FUNCTION public.approve_stock_transfer(p_transfer uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  transfer_row public.transfers%rowtype;
  line record;
  available_qty bigint;
  reserved_qty bigint;
  role_name public.app_role := public.current_app_role();
begin
  select * into transfer_row from public.transfers
    where id = p_transfer and company_id = public.current_company_id() for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  if role_name not in ('super_admin','admin','stock_keeper') then
    if not public.is_branch_user() or not public.owns_location(transfer_row.from_location) then raise exception 'FORBIDDEN'; end if;
  end if;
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

  update public.transfers set status = 'approved', approved_by = auth.uid() where id = p_transfer;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(transfer_row.company_id,auth.uid(),'transfer.approved','transfer',p_transfer::text,
    jsonb_build_object('status','draft'),jsonb_build_object('status','approved'));
end $function$;
CREATE OR REPLACE FUNCTION public.dispatch_stock_transfer(p_transfer uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  t public.transfers%rowtype;
  ln record;
  available bigint;
  reserved bigint;
begin
  select * into t from public.transfers
    where id = p_transfer and company_id = public.current_company_id() for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') then
    if not public.is_branch_user() or not public.owns_location(t.from_location) then raise exception 'FORBIDDEN'; end if;
  end if;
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
end $function$;
CREATE OR REPLACE FUNCTION public.receive_stock_transfer(p_transfer uuid, p_lines jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t public.transfers%rowtype; ln record; sent int; received int; all_done boolean;
begin
  select * into t from public.transfers where id=p_transfer and company_id=public.current_company_id() for update;
  if not found or public.current_app_role() not in ('super_admin','admin','stock_keeper','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role()='branch_manager' and not exists(select 1 from public.locations where id=t.to_location and branch_id=(select branch_id from public.profiles where id=auth.uid())) then raise exception 'FORBIDDEN_DESTINATION'; end if;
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
  -- who received and when, so the transfer timeline is complete for both sides
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(t.company_id,auth.uid(),'transfer.received','transfer',p_transfer::text,
    jsonb_build_object('status',t.status),
    jsonb_build_object('status',case when all_done then 'completed' else 'partially_received' end,'lines',p_lines));
  return case when all_done then 'completed' else 'partially_received' end;
end $function$

;
/** The branch that was asked may refuse a request; the requesting branch may cancel its own draft. */
create or replace function public.refuse_stock_transfer(p_transfer uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare t public.transfers%rowtype;
begin
  select * into t from public.transfers where id = p_transfer and company_id = public.current_company_id() for update;
  if not found then raise exception 'TRANSFER_NOT_FOUND'; end if;
  if t.status not in ('draft','approved','preparing') then raise exception 'INVALID_TRANSFER_STATE'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') then
    if not public.is_branch_user() then raise exception 'FORBIDDEN'; end if;
    -- the branch asked may refuse; the branch asking may withdraw
    if not (public.owns_location(t.from_location) or public.owns_location(t.to_location)) then raise exception 'FORBIDDEN'; end if;
  end if;
  update public.transfers set status = 'cancelled' where id = p_transfer;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(t.company_id,auth.uid(),'transfer.refused','transfer',p_transfer::text,
    jsonb_build_object('status',t.status),jsonb_build_object('status','cancelled','reason',coalesce(p_reason,'')));
end $$;
