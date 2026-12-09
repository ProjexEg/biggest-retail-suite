-- Additional operational entities from the product specification.
create table public.code_templates(id uuid primary key default gen_random_uuid(),company_id uuid not null references companies,version int not null,separator text not null default '-',parts jsonb not null,check_digit boolean not null default false,active boolean not null default false,created_by uuid references profiles,created_at timestamptz not null default now(),unique(company_id,version));
create unique index one_active_code_template_per_company on public.code_templates(company_id) where active=true;
create table public.code_value_aliases(id uuid primary key default gen_random_uuid(),template_id uuid not null references code_templates,value_key text not null,value_code text not null,label text not null,color_hex text,active boolean not null default true,used boolean not null default false,unique(template_id,value_key,value_code));
create table public.cashboxes(id uuid primary key default gen_random_uuid(),company_id uuid not null references companies,branch_id uuid references branches,name text not null,active boolean not null default true);
create table public.cashbox_movements(id uuid primary key default gen_random_uuid(),cashbox_id uuid not null references cashboxes,kind text not null check(kind in ('opening','sale','expense','income','refund','transfer_in','transfer_out','closing_adjustment')),amount_minor bigint not null,reference_type text,reference_id uuid,created_by uuid references profiles,reason text,created_at timestamptz not null default now());
create table public.expenses(id uuid primary key default gen_random_uuid(),company_id uuid not null references companies,branch_id uuid references branches,cashbox_id uuid references cashboxes,category text not null,amount_minor bigint not null check(amount_minor>0),description text,document_key text,created_by uuid references profiles,created_at timestamptz not null default now());
create table public.attendance_schedules(id uuid primary key default gen_random_uuid(),company_id uuid not null references companies,branch_id uuid references branches,name text not null,start_time time not null,end_time time not null,grace_minutes int not null default 5,early_leave_grace_minutes int not null default 0,active boolean not null default true);
create table public.employee_weekly_schedule(id uuid primary key default gen_random_uuid(),employee_id uuid not null references profiles,schedule_id uuid not null references attendance_schedules,weekday int not null check(weekday between 0 and 6),off_day boolean not null default false,unique(employee_id,weekday));
create table public.attendance_point_rules(id uuid primary key default gen_random_uuid(),company_id uuid not null references companies,rule_key text not null,color text not null,points numeric(8,2) not null,active boolean not null default true,version int not null default 1,unique(company_id,rule_key,version));
create table public.invoice_templates(id uuid primary key default gen_random_uuid(),company_id uuid not null references companies,branch_id uuid references branches,name text not null,paper_width_mm int not null check(paper_width_mm in (58,80)),layout jsonb not null,version int not null,active boolean not null default false,created_by uuid references profiles,created_at timestamptz not null default now());
create table public.invoice_print_logs(id uuid primary key default gen_random_uuid(),sale_id uuid references sales,template_id uuid references invoice_templates,device_id text not null,copy_number int not null default 1,printed_at timestamptz not null default now(),status text not null default 'queued');
create table public.eta_receipts(id uuid primary key default gen_random_uuid(),sale_id uuid not null references sales,eta_uuid text,submission_status text not null default 'pending',qr_payload text,submitted_at timestamptz,response jsonb,created_at timestamptz not null default now());
create table public.customer_phone_aliases(id uuid primary key default gen_random_uuid(),customer_id uuid not null references customers,phone_normalized text not null,created_at timestamptz not null default now(),unique(phone_normalized));
create table public.stock_reservations(id uuid primary key default gen_random_uuid(),company_id uuid not null references companies,order_id uuid not null references online_orders,location_id uuid not null references locations,variant_id uuid not null references variants,quantity int not null check(quantity>0),status text not null default 'active',expires_at timestamptz not null,created_at timestamptz not null default now());
create index stock_reservations_active on public.stock_reservations(location_id,variant_id,expires_at) where status='active';
create table public.branch_offline_quotas(id uuid primary key default gen_random_uuid(),branch_id uuid not null references branches,variant_id uuid not null references variants,allocated int not null check(allocated>=0),consumed int not null default 0 check(consumed>=0),valid_until timestamptz not null,version int not null default 1,unique(branch_id,variant_id));
create table public.service_usage_daily(id uuid primary key default gen_random_uuid(),company_id uuid not null references companies,service text not null,usage_date date not null,requests bigint not null default 0,storage_bytes bigint not null default 0,egress_bytes bigint not null default 0,unique(company_id,service,usage_date));
create table public.backup_runs(id uuid primary key default gen_random_uuid(),started_at timestamptz not null,finished_at timestamptz,status text not null,backup_path text,bytes bigint,error text,verified_restore_at timestamptz);
create table public.store_catalog_snapshots(id uuid primary key default gen_random_uuid(),company_id uuid not null references companies,version bigint not null,object_key text not null,created_at timestamptz not null default now(),unique(company_id,version));

alter table public.code_templates enable row level security;
alter table public.cashboxes enable row level security;
alter table public.cashbox_movements enable row level security;
alter table public.expenses enable row level security;
alter table public.attendance_schedules enable row level security;
alter table public.employee_weekly_schedule enable row level security;
alter table public.attendance_point_rules enable row level security;
alter table public.invoice_templates enable row level security;
alter table public.eta_receipts enable row level security;
alter table public.stock_reservations enable row level security;
alter table public.branch_offline_quotas enable row level security;
alter table public.service_usage_daily enable row level security;
alter table public.store_catalog_snapshots enable row level security;

create policy code_templates_company on public.code_templates using(company_id=public.current_company_id());
create policy cashboxes_company on public.cashboxes using(company_id=public.current_company_id());
create policy cashbox_movements_company on public.cashbox_movements using(cashbox_id in(select id from cashboxes where company_id=public.current_company_id()));
create policy expenses_company on public.expenses using(company_id=public.current_company_id());
create policy attendance_schedules_company on public.attendance_schedules using(company_id=public.current_company_id());
create policy attendance_rules_company on public.attendance_point_rules using(company_id=public.current_company_id());
create policy invoice_templates_company on public.invoice_templates using(company_id=public.current_company_id());
create policy eta_receipts_company on public.eta_receipts using(sale_id in(select id from sales where company_id=public.current_company_id()));
create policy reservations_company on public.stock_reservations using(company_id=public.current_company_id());
create policy offline_quotas_company on public.branch_offline_quotas using(branch_id in(select id from branches where company_id=public.current_company_id()));
create policy usage_company on public.service_usage_daily using(company_id=public.current_company_id());
create policy snapshots_company on public.store_catalog_snapshots using(company_id=public.current_company_id());

-- Atomically reserve stock for online checkout. Caller must authenticate and pass an allowed company scope.
create or replace function public.reserve_online_stock(p_company uuid,p_order uuid,p_location uuid,p_variant uuid,p_quantity int,p_ttl_minutes int default 20)
returns uuid language plpgsql security definer set search_path=public as $$
declare available_qty int; reservation_id uuid; on_hand_qty int; reserved_qty int;
begin
 if p_quantity<=0 or p_quantity>20 then raise exception 'INVALID_QUANTITY'; end if;
 select coalesce(sum(quantity_delta),0) into on_hand_qty from stock_movements where company_id=p_company and location_id=p_location and variant_id=p_variant;
 select coalesce(sum(quantity),0) into reserved_qty from stock_reservations where company_id=p_company and location_id=p_location and variant_id=p_variant and status='active' and expires_at>now();
 select greatest(0,on_hand_qty-reserved_qty-coalesce((select safety_stock from inventory_policy where company_id=p_company),0)) into available_qty;
 if available_qty<p_quantity then raise exception 'INSUFFICIENT_STOCK'; end if;
 insert into stock_reservations(company_id,order_id,location_id,variant_id,quantity,expires_at) values(p_company,p_order,p_location,p_variant,p_quantity,now()+make_interval(mins=>p_ttl_minutes)) returning id into reservation_id;
 return reservation_id;
end $$;
