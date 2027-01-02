-- 0317 rollback: put the eight policies back exactly as they were before the stock keeper was closed out of the till.
-- Generated from the snapshot taken 2026-12-31 04:05 UTC, before the migration was applied.

drop policy if exists company_isolation_sales on public.sales;
create policy company_isolation_sales on public.sales for select to public using (((company_id = ( SELECT current_company_id() AS current_company_id)) AND ((current_app_role() = ANY (ARRAY['super_admin'::app_role, 'admin'::app_role, 'accountant'::app_role])) OR (branch_id = ( SELECT current_branch_id() AS current_branch_id)))));
drop policy if exists company_isolation_shifts on public.cash_shifts;
create policy company_isolation_shifts on public.cash_shifts for select to public using (((branch_id IN ( SELECT b.id
   FROM branches b
  WHERE (b.company_id = ( SELECT current_company_id() AS current_company_id)))) AND ((current_app_role() = ANY (ARRAY['super_admin'::app_role, 'admin'::app_role, 'accountant'::app_role])) OR (branch_id = ( SELECT p.branch_id
   FROM profiles p
  WHERE (p.id = ( SELECT auth.uid() AS uid)))))));
drop policy if exists returns_company on public.returns;
create policy returns_company on public.returns for all to public using (((branch_id IN ( SELECT branches.id
   FROM branches
  WHERE (branches.company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)))) AND ((( SELECT ( SELECT ( SELECT current_app_role() AS current_app_role) AS current_app_role) AS current_app_role) = ANY (ARRAY['super_admin'::app_role, 'admin'::app_role, 'accountant'::app_role])) OR (branch_id = ( SELECT profiles.branch_id
   FROM profiles
  WHERE (profiles.id = ( SELECT auth.uid() AS uid)))))));
drop policy if exists sale_payments_read on public.sale_payments;
create policy sale_payments_read on public.sale_payments for select to public using (((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.id = sale_payments.sale_id) AND (s.company_id = ( SELECT current_company_id() AS current_company_id)) AND ((COALESCE((( SELECT current_app_role() AS current_app_role))::text, ''::text) <> ALL (ARRAY['branch'::text, 'branch_manager'::text, 'cashier'::text, 'stock_keeper'::text])) OR (s.branch_id = ( SELECT current_branch_id() AS current_branch_id)))))) AND (COALESCE((( SELECT current_app_role() AS current_app_role))::text, ''::text) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'branch'::text, 'branch_manager'::text, 'accountant'::text, 'cashier'::text, 'stock_keeper'::text]))));
drop policy if exists sale_lines_select on public.sale_lines;
create policy sale_lines_select on public.sale_lines for select to public using ((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.id = sale_lines.sale_id) AND (s.company_id = ( SELECT current_company_id() AS current_company_id))))));
drop policy if exists invoice_print_logs_select on public.invoice_print_logs;
create policy invoice_print_logs_select on public.invoice_print_logs for select to public using ((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.id = invoice_print_logs.sale_id) AND (s.company_id = ( SELECT current_company_id() AS current_company_id))))));
drop policy if exists company_isolation_orders on public.online_orders;
create policy company_isolation_orders on public.online_orders for select to public using (((company_id = ( SELECT current_company_id() AS current_company_id)) AND (current_app_role() = ANY (ARRAY['super_admin'::app_role, 'admin'::app_role, 'accountant'::app_role, 'online_manager'::app_role, 'stock_keeper'::app_role]))));
drop policy if exists online_order_events_company_read on public.online_order_events;
create policy online_order_events_company_read on public.online_order_events for select to public using (((company_id = ( SELECT current_company_id() AS current_company_id)) AND (current_app_role() <> 'branch'::app_role)));
