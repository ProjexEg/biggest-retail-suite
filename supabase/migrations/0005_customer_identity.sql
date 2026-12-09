create table public.sync_customer_id_map(
 company_id uuid not null references companies,
 local_customer_id uuid not null,
 canonical_customer_id uuid not null references customers,
 branch_id uuid not null references branches,
 created_at timestamptz not null default now(),
 primary key(company_id,local_customer_id)
);
alter table public.sync_customer_id_map enable row level security;
create policy sync_customer_map_company on public.sync_customer_id_map using(company_id=public.current_company_id());

create or replace function public.process_branch_outbox(p_branch uuid,p_device text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare ev record; payload jsonb; line jsonb; company uuid; branch_location uuid; sale_uuid uuid; processed_count int:=0; skipped_count int:=0; quota_row uuid; canonical_customer uuid;
begin
 select company_id into company from branches where id=p_branch;
 if company is null then raise exception 'UNKNOWN_BRANCH'; end if;
 select id into branch_location from locations where branch_id=p_branch and kind='branch' and active=true limit 1;
 for ev in select * from outbox where branch_id=p_branch and device_id=p_device and processed_at is null order by created_at for update loop
  payload:=ev.payload;
  if ev.event_type='customer.upsert' then
   insert into customers(id,company_id,phone_normalized,name,phone_last4,updated_at)
   values((payload->>'id')::uuid,company,payload->>'phoneNormalized',payload->>'name',right(payload->>'phoneNormalized',4),coalesce((payload->>'updatedAt')::timestamptz,now()))
   on conflict(company_id,phone_normalized) do update set name=case when excluded.updated_at>=customers.updated_at then excluded.name else customers.name end,updated_at=greatest(customers.updated_at,excluded.updated_at)
   returning id into canonical_customer;
   insert into sync_customer_id_map(company_id,local_customer_id,canonical_customer_id,branch_id)
   values(company,(payload->>'id')::uuid,canonical_customer,p_branch)
   on conflict(company_id,local_customer_id) do update set canonical_customer_id=excluded.canonical_customer_id;
  elsif ev.event_type='sale.posted' then
   sale_uuid:=(payload->>'saleId')::uuid;
   if exists(select 1 from sales where id=sale_uuid) then
    skipped_count:=skipped_count+1;
   else
    if branch_location is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
    canonical_customer:=null;
    if nullif(payload->>'customerId','') is not null then
      select canonical_customer_id into canonical_customer from sync_customer_id_map where company_id=company and local_customer_id=(payload->>'customerId')::uuid;
      if canonical_customer is null and exists(select 1 from customers where id=(payload->>'customerId')::uuid and company_id=company) then canonical_customer:=(payload->>'customerId')::uuid; end if;
    end if;
    insert into sales(id,company_id,branch_id,device_id,invoice_no,customer_id,subtotal_minor,discount_minor,tax_minor,total_minor,paid_minor,training,status,occurred_at)
    values(sale_uuid,company,p_branch,p_device,payload->>'invoiceNo',canonical_customer,(payload->>'totalMinor')::bigint,0,0,(payload->>'totalMinor')::bigint,coalesce((payload->>'paidMinor')::bigint,(payload->>'totalMinor')::bigint),coalesce((payload->>'training')::boolean,false),'posted',(payload->>'occurredAt')::timestamptz);
    for line in select * from jsonb_array_elements(payload->'lines') loop
     insert into sale_lines(sale_id,variant_id,quantity,unit_price_minor) values(sale_uuid,(line->>'variantId')::uuid,(line->>'quantity')::int,(line->>'unitPriceMinor')::bigint);
     select id into quota_row from branch_offline_quotas where branch_id=p_branch and variant_id=(line->>'variantId')::uuid and valid_until>now() for update;
     if quota_row is null then raise exception 'OFFLINE_QUOTA_NOT_CONFIGURED'; end if;
     update branch_offline_quotas set consumed=consumed+(line->>'quantity')::int where id=quota_row and consumed+(line->>'quantity')::int<=allocated;
     if not found then raise exception 'OFFLINE_QUOTA_EXCEEDED'; end if;
     insert into stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,device_id,created_at)
     values(company,branch_location,(line->>'variantId')::uuid,'sale',-((line->>'quantity')::int),'sale',sale_uuid,p_device,(payload->>'occurredAt')::timestamptz);
    end loop;
   end if;
  else
   raise exception 'UNSUPPORTED_BRANCH_EVENT:%',ev.event_type;
  end if;
  update outbox set processed_at=now() where id=ev.id;
  processed_count:=processed_count+1;
 end loop;
 return jsonb_build_object('processed',processed_count,'alreadyApplied',skipped_count);
end $$;
