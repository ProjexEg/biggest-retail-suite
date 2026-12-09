-- Structured stock adjustments and an explicit transfer approval checkpoint.

create table if not exists public.stock_adjustments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  document_no text not null,
  location_id uuid not null references public.locations(id),
  status text not null default 'posted' check (status in ('posted','voided')),
  reason text not null,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(company_id, document_no)
);

create table if not exists public.stock_adjustment_lines (
  id uuid primary key default gen_random_uuid(),
  adjustment_id uuid not null references public.stock_adjustments(id) on delete cascade,
  variant_id uuid not null references public.variants(id),
  quantity_delta integer not null check(quantity_delta <> 0),
  unique(adjustment_id, variant_id)
);

create index if not exists stock_adjustments_company_created_idx
  on public.stock_adjustments(company_id, created_at desc);
create index if not exists stock_adjustment_lines_variant_idx
  on public.stock_adjustment_lines(variant_id, adjustment_id);

alter table public.stock_adjustments enable row level security;
alter table public.stock_adjustment_lines enable row level security;

drop policy if exists stock_adjustments_company_select on public.stock_adjustments;
create policy stock_adjustments_company_select on public.stock_adjustments
  for select to authenticated using(company_id = public.current_company_id());
drop policy if exists stock_adjustment_lines_company_select on public.stock_adjustment_lines;
create policy stock_adjustment_lines_company_select on public.stock_adjustment_lines
  for select to authenticated using(exists(
    select 1 from public.stock_adjustments a
    where a.id = adjustment_id and a.company_id = public.current_company_id()
  ));
grant select on public.stock_adjustments, public.stock_adjustment_lines to authenticated;

create or replace function public.post_stock_adjustment(
  p_location uuid,
  p_document_no text,
  p_reason text,
  p_lines jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.current_company_id();
  uid uuid := auth.uid();
  role_name public.app_role := public.current_app_role();
  adjustment_id uuid;
  ln record;
  current_qty bigint;
  reserved_qty bigint;
  branch_scope uuid;
  normalized_doc text := upper(trim(coalesce(p_document_no,'')));
begin
  if c is null or role_name not in ('super_admin','admin','stock_keeper') then raise exception 'FORBIDDEN'; end if;
  if length(normalized_doc) < 3 or length(normalized_doc) > 64 then raise exception 'INVALID_DOCUMENT_NUMBER'; end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'ADJUSTMENT_REASON_REQUIRED'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 or jsonb_array_length(p_lines) > 500 then raise exception 'INVALID_LINES'; end if;
  select branch_id into branch_scope from public.locations where id = p_location and company_id = c and active = true;
  if not found then raise exception 'INVALID_LOCATION'; end if;

  insert into public.stock_adjustments(company_id,document_no,location_id,reason,created_by)
  values(c, normalized_doc, p_location, trim(p_reason), uid)
  returning id into adjustment_id;

  for ln in
    select (item->>'variantId')::uuid as variant_id, sum((item->>'quantityDelta')::integer)::integer as quantity_delta
    from jsonb_array_elements(p_lines) item
    group by (item->>'variantId')::uuid
  loop
    if ln.quantity_delta = 0 or abs(ln.quantity_delta::bigint) > 100000 then raise exception 'INVALID_ADJUSTMENT_QUANTITY'; end if;
    if not exists(
      select 1 from public.variants v join public.models m on m.id = v.model_id
      where v.id = ln.variant_id and m.company_id = c and v.active = true and m.active = true
    ) then raise exception 'INVALID_VARIANT'; end if;

    perform pg_advisory_xact_lock(hashtextextended(p_location::text || ln.variant_id::text, 57));
    select coalesce(sum(quantity_delta),0) into current_qty
      from public.stock_movements where company_id = c and location_id = p_location and variant_id = ln.variant_id;
    select coalesce(sum(quantity),0) into reserved_qty
      from public.stock_reservations where company_id = c and location_id = p_location and variant_id = ln.variant_id
        and status = 'active' and expires_at > now();
    if current_qty + ln.quantity_delta < reserved_qty then raise exception 'ADJUSTMENT_BELOW_RESERVED_STOCK'; end if;

    insert into public.stock_adjustment_lines(adjustment_id,variant_id,quantity_delta)
    values(adjustment_id, ln.variant_id, ln.quantity_delta);
    insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
    values(c,p_location,ln.variant_id,case when ln.quantity_delta > 0 then 'adjustment_in' else 'adjustment_out' end,
      ln.quantity_delta,'stock_adjustment',adjustment_id,trim(p_reason));
  end loop;

  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
  values(c,uid,branch_scope,'stock.adjustment.posted','stock_adjustment',adjustment_id::text,
    jsonb_build_object('documentNo',normalized_doc,'locationId',p_location,'reason',trim(p_reason),'lines',p_lines));
  return adjustment_id;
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
  if not found or role_name not in ('super_admin','admin','stock_keeper') then raise exception 'FORBIDDEN'; end if;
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
  if not found or public.current_app_role() not in ('super_admin','admin','stock_keeper') then raise exception 'FORBIDDEN'; end if;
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

revoke all on function public.post_stock_adjustment(uuid,text,text,jsonb) from public, anon;
revoke all on function public.approve_stock_transfer(uuid) from public, anon;
revoke all on function public.dispatch_stock_transfer(uuid) from public, anon;
grant execute on function public.post_stock_adjustment(uuid,text,text,jsonb) to authenticated;
grant execute on function public.approve_stock_transfer(uuid) to authenticated;
grant execute on function public.dispatch_stock_transfer(uuid) to authenticated;

create or replace function public.create_company_branch(p_code text,p_name text)
returns uuid language plpgsql security definer set search_path=public as $$
declare c uuid:=public.current_company_id(); uid uuid:=auth.uid(); new_branch uuid; clean_code text:=upper(regexp_replace(trim(coalesce(p_code,'')),'[^A-Z0-9_-]','','g')); clean_name text:=trim(coalesce(p_name,''));
begin
  if c is null or public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  if length(clean_code)<2 or length(clean_code)>20 or length(clean_name)<2 or length(clean_name)>100 then raise exception 'INVALID_BRANCH_DETAILS'; end if;
  insert into public.branches(company_id,code,name,active) values(c,clean_code,clean_name,true) returning id into new_branch;
  insert into public.locations(company_id,branch_id,name,kind,active) values(c,new_branch,'مخزن - '||clean_name,'branch',true);
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
  values(c,uid,new_branch,'branch.created','branch',new_branch::text,jsonb_build_object('code',clean_code,'name',clean_name));
  return new_branch;
end $$;
revoke all on function public.create_company_branch(text,text) from public,anon;
grant execute on function public.create_company_branch(text,text) to authenticated;

create or replace function public.create_code_template_version(
  p_separator text,
  p_parts jsonb,
  p_check_digit boolean default false,
  p_grant uuid default null
) returns uuid
language plpgsql security definer set search_path=public as $$
declare
  c uuid:=public.current_company_id();
  uid uuid:=auth.uid();
  current_template public.code_templates%rowtype;
  next_version integer;
  new_template uuid;
  part jsonb;
  part_key text;
begin
  if c is null or public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  if p_separator is null or length(p_separator)>3 then raise exception 'INVALID_SEPARATOR'; end if;
  if jsonb_typeof(p_parts)<>'array' or jsonb_array_length(p_parts)<2 or jsonb_array_length(p_parts)>8 then raise exception 'INVALID_CODE_PARTS'; end if;
  for part in select * from jsonb_array_elements(p_parts) loop
    part_key:=coalesce(part->>'key','');
    if length(part_key)<1 or length(part_key)>30 or length(coalesce(part->>'label',''))<1 then raise exception 'INVALID_CODE_PART'; end if;
    if coalesce(part->>'kind','') not in ('numeric','alpha','alphanumeric') then raise exception 'INVALID_CODE_PART_KIND'; end if;
    if part_key='model' and part->>'kind'='alpha' then raise exception 'MODEL_CODE_PART_MUST_ALLOW_DIGITS'; end if;
    if coalesce((part->>'length')::integer,0)<1 or (part->>'length')::integer>12 then raise exception 'INVALID_CODE_PART_LENGTH'; end if;
  end loop;
  if exists(
    select 1
    from jsonb_array_elements(p_parts) with ordinality as a(value, ord)
    join jsonb_array_elements(p_parts) with ordinality as b(value, ord)
      on a.ord < b.ord and a.value->>'key'=b.value->>'key'
  ) then raise exception 'DUPLICATE_CODE_PART_KEY'; end if;

  select * into current_template from public.code_templates
    where company_id=c and active=true order by version desc limit 1 for update;
  if found and exists(select 1 from public.variants v join public.models m on m.id=v.model_id where m.company_id=c)
     and (current_template.separator is distinct from p_separator or current_template.parts is distinct from p_parts or current_template.check_digit is distinct from p_check_digit) then
    if p_grant is null or not public.consume_permission(p_grant,'code.template.structure','company') then
      raise exception 'SUPER_ADMIN_GRANT_REQUIRED';
    end if;
  end if;

  select coalesce(max(version),0)+1 into next_version from public.code_templates where company_id=c;
  update public.code_templates set active=false where company_id=c and active=true;
  insert into public.code_templates(company_id,version,separator,parts,check_digit,active,created_by)
  values(c,next_version,p_separator,p_parts,p_check_digit,true,uid) returning id into new_template;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(c,uid,'code_template.version_created','code_template',new_template::text,
    case when current_template.id is null then null else jsonb_build_object('id',current_template.id,'version',current_template.version,'separator',current_template.separator,'parts',current_template.parts,'checkDigit',current_template.check_digit) end,
    jsonb_build_object('version',next_version,'separator',p_separator,'parts',p_parts,'checkDigit',p_check_digit));
  return new_template;
end $$;
revoke all on function public.create_code_template_version(text,jsonb,boolean,uuid) from public,anon;
grant execute on function public.create_code_template_version(text,jsonb,boolean,uuid) to authenticated;
