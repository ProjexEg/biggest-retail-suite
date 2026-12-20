-- Rollback for 0234 (eta_receipts and service_usage_daily).
--
-- 0234 dropped two tables that nothing read and that held no rows, and its comment named a definitions file and a
-- rollback that were never written. Both are here now, built from the migration that created them (0002_operations.sql:
-- the table, its row-level security, and the policy that scoped it), so the promise in 0234 is true.
--
-- Nothing else has to be restored: no view, function or foreign key referenced either table (that is why 0234 dropped
-- them), and no other migration altered them.

begin;

create table if not exists public.eta_receipts(id uuid primary key default gen_random_uuid(),sale_id uuid not null references sales,eta_uuid text,submission_status text not null default 'pending',qr_payload text,submitted_at timestamptz,response jsonb,created_at timestamptz not null default now());
alter table public.eta_receipts enable row level security;
drop policy if exists eta_receipts_company on public.eta_receipts;
create policy eta_receipts_company on public.eta_receipts using(sale_id in(select id from sales where company_id=public.current_company_id()));

create table if not exists public.service_usage_daily(id uuid primary key default gen_random_uuid(),company_id uuid not null references companies,service text not null,usage_date date not null,requests bigint not null default 0,storage_bytes bigint not null default 0,egress_bytes bigint not null default 0,unique(company_id,service,usage_date));
alter table public.service_usage_daily enable row level security;
drop policy if exists usage_company on public.service_usage_daily;
create policy usage_company on public.service_usage_daily using(company_id=public.current_company_id());

commit;
