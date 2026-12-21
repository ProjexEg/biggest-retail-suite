-- Rollback for 0299: the five date indexes go away again.
drop index if exists public.sales_company_time_idx;
drop index if exists public.online_orders_company_time_idx;
drop index if exists public.expenses_company_time_idx;
drop index if exists public.returns_company_time_idx;
drop index if exists public.customers_company_time_idx;
