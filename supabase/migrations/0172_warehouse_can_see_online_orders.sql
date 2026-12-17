-- The warehouse packs and hands over online orders, so it has to read them. Without this the orders screen was empty
-- for a stock keeper even though the company had orders: the row policy listed only the admin-side roles.
drop policy if exists company_isolation_orders on public.online_orders;
create policy company_isolation_orders on public.online_orders for all
using (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin','accountant','online_manager','stock_keeper'))
with check (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin','accountant','online_manager','stock_keeper'));
