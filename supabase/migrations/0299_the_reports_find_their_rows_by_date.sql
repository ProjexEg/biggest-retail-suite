-- 0299: the reports find their rows by date instead of reading the table.
--
-- Every figure on the overview and on the reports screen is a range over a date column: sales by occurred_at, online
-- orders and expenses by created_at, new customers by created_at. None of those columns carried an index on the company
-- - `sales` had none at all, `online_orders` had (company_id, payment_status), `expenses` and `customers` nothing - so
-- each of the fifteen aggregates in admin_overview_stats read its whole table and threw away the rows outside the range.
-- 0291 indexed the child tables' parent columns; this is the other half: the date the reports ask about.
--
-- Partial on `merged_into is null` for customers, the same shape as customers_active_idx, because a merged customer is
-- not a new customer.

create index if not exists sales_company_time_idx on public.sales(company_id, occurred_at desc);
create index if not exists online_orders_company_time_idx on public.online_orders(company_id, created_at desc);
create index if not exists expenses_company_time_idx on public.expenses(company_id, created_at desc);
create index if not exists returns_company_time_idx on public.returns(branch_id, created_at desc);
create index if not exists customers_company_time_idx on public.customers(company_id, created_at desc) where merged_into is null;
