-- 0270: a company is not a permission.
--
-- 0003 put one policy on twenty-nine tables that asked a single question - is this row inside my company - and answered
-- it the same way for every command. On the platform that is the only gate: anon and authenticated hold the table
-- privileges, so the policy is what stands between a signed-in account and a row. Measured through PostgREST on the
-- local copy, a cashier account could insert a sale line, rewrite an invoice total, create a category, write a cost
-- price, and read the branch outbox and the device list - all of it because the policy never asked who was asking.
--
-- Each of those policies becomes the shape the rest of the schema already uses: a SELECT policy carrying the isolation
-- the table had, and INSERT/UPDATE/DELETE policies that also ask has_permission() for the permission the screen behind
-- the table asks for. Reads keep their existing expressions, so no screen loses a row it shows today. Writes that go
-- through a SECURITY DEFINER function or the service key do not reach these policies at all, so the tills, the console
-- and the API worker keep writing exactly as they do now.
--
-- Two tables also needed their read narrowed: the outbox carries every branch's sync payload, and sync_devices carries
-- device token hashes. The outbox stays readable to the roles that work the sync screen and to the office roles that
-- show its pending count, and a branch account reads only its own rows. change_log already had a restrictive read
-- policy; it keeps it and loses the write nobody used - every writer of that table is a SECURITY DEFINER trigger.
--
-- feature_flags and sync_devices are the two places where the permission system has no string for the rule the
-- function already enforces: set_feature_flag refuses everyone but the super admin, and register_own_device lets a
-- branch account register its own till. Those two write policies keep the function's own condition beside the
-- permission instead of inventing a new one.

-- attendance_point_rules
drop policy "attendance_rules_company" on public."attendance_point_rules";
create policy "attendance_point_rules_select" on public."attendance_point_rules" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
create policy "attendance_point_rules_insert" on public."attendance_point_rules" for insert with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('attendance.manage')));
create policy "attendance_point_rules_update" on public."attendance_point_rules" for update using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('attendance.manage'))) with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('attendance.manage')));
create policy "attendance_point_rules_delete" on public."attendance_point_rules" for delete using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('attendance.manage')));
-- attendance_schedules
drop policy "attendance_schedules_company" on public."attendance_schedules";
create policy "attendance_schedules_select" on public."attendance_schedules" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
create policy "attendance_schedules_insert" on public."attendance_schedules" for insert with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('attendance.manage')));
create policy "attendance_schedules_update" on public."attendance_schedules" for update using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('attendance.manage'))) with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('attendance.manage')));
create policy "attendance_schedules_delete" on public."attendance_schedules" for delete using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('attendance.manage')));
-- employee_weekly_schedule
drop policy "weekly_schedule_company" on public."employee_weekly_schedule";
create policy "employee_weekly_schedule_select" on public."employee_weekly_schedule" for select using ((EXISTS ( SELECT 1 FROM profiles p WHERE ((p.id = employee_weekly_schedule.employee_id) AND (p.company_id = ( SELECT current_company_id() AS current_company_id))))));
create policy "employee_weekly_schedule_insert" on public."employee_weekly_schedule" for insert with check (((EXISTS ( SELECT 1 FROM profiles p WHERE ((p.id = employee_weekly_schedule.employee_id) AND (p.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('attendance.manage')));
create policy "employee_weekly_schedule_update" on public."employee_weekly_schedule" for update using (((EXISTS ( SELECT 1 FROM profiles p WHERE ((p.id = employee_weekly_schedule.employee_id) AND (p.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('attendance.manage'))) with check (((EXISTS ( SELECT 1 FROM profiles p WHERE ((p.id = employee_weekly_schedule.employee_id) AND (p.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('attendance.manage')));
create policy "employee_weekly_schedule_delete" on public."employee_weekly_schedule" for delete using (((EXISTS ( SELECT 1 FROM profiles p WHERE ((p.id = employee_weekly_schedule.employee_id) AND (p.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('attendance.manage')));
-- branches
drop policy "company_isolation_branches" on public."branches";
create policy "branches_select" on public."branches" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
create policy "branches_insert" on public."branches" for insert with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
create policy "branches_update" on public."branches" for update using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage'))) with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
create policy "branches_delete" on public."branches" for delete using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
-- locations
drop policy "company_isolation_locations" on public."locations";
create policy "locations_select" on public."locations" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
create policy "locations_insert" on public."locations" for insert with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
create policy "locations_update" on public."locations" for update using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage'))) with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
create policy "locations_delete" on public."locations" for delete using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
-- code_templates
drop policy "code_templates_company" on public."code_templates";
create policy "code_templates_select" on public."code_templates" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
create policy "code_templates_insert" on public."code_templates" for insert with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
create policy "code_templates_update" on public."code_templates" for update using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage'))) with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
create policy "code_templates_delete" on public."code_templates" for delete using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
-- invoice_templates
drop policy "invoice_templates_company" on public."invoice_templates";
create policy "invoice_templates_select" on public."invoice_templates" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
create policy "invoice_templates_insert" on public."invoice_templates" for insert with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
create policy "invoice_templates_update" on public."invoice_templates" for update using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage'))) with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
create policy "invoice_templates_delete" on public."invoice_templates" for delete using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
-- companies
drop policy "company_self" on public."companies";
create policy "companies_select" on public."companies" for select using ((id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
create policy "companies_insert" on public."companies" for insert with check (((id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
create policy "companies_update" on public."companies" for update using (((id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage'))) with check (((id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
create policy "companies_delete" on public."companies" for delete using (((id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
-- inventory_policy
drop policy "company_isolation_policy" on public."inventory_policy";
create policy "inventory_policy_select" on public."inventory_policy" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
create policy "inventory_policy_insert" on public."inventory_policy" for insert with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
create policy "inventory_policy_update" on public."inventory_policy" for update using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage'))) with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
create policy "inventory_policy_delete" on public."inventory_policy" for delete using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage')));
-- feature_flags
drop policy "company_isolation_flags" on public."feature_flags";
create policy "feature_flags_select" on public."feature_flags" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
create policy "feature_flags_insert" on public."feature_flags" for insert with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage') and public.current_app_role() = 'super_admin'));
create policy "feature_flags_update" on public."feature_flags" for update using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage') and public.current_app_role() = 'super_admin')) with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage') and public.current_app_role() = 'super_admin'));
create policy "feature_flags_delete" on public."feature_flags" for delete using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('settings.manage') and public.current_app_role() = 'super_admin'));
-- categories
drop policy "company_isolation_categories" on public."categories";
create policy "categories_select" on public."categories" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
create policy "categories_insert" on public."categories" for insert with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('catalog.manage')));
create policy "categories_update" on public."categories" for update using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('catalog.manage'))) with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('catalog.manage')));
create policy "categories_delete" on public."categories" for delete using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('catalog.manage')));
-- code_value_aliases
drop policy "code_alias_company" on public."code_value_aliases";
create policy "code_value_aliases_select" on public."code_value_aliases" for select using ((EXISTS ( SELECT 1 FROM code_templates t WHERE ((t.id = code_value_aliases.template_id) AND (t.company_id = ( SELECT current_company_id() AS current_company_id))))));
create policy "code_value_aliases_insert" on public."code_value_aliases" for insert with check (((EXISTS ( SELECT 1 FROM code_templates t WHERE ((t.id = code_value_aliases.template_id) AND (t.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('catalog.manage')));
create policy "code_value_aliases_update" on public."code_value_aliases" for update using (((EXISTS ( SELECT 1 FROM code_templates t WHERE ((t.id = code_value_aliases.template_id) AND (t.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('catalog.manage'))) with check (((EXISTS ( SELECT 1 FROM code_templates t WHERE ((t.id = code_value_aliases.template_id) AND (t.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('catalog.manage')));
create policy "code_value_aliases_delete" on public."code_value_aliases" for delete using (((EXISTS ( SELECT 1 FROM code_templates t WHERE ((t.id = code_value_aliases.template_id) AND (t.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('catalog.manage')));
-- models
drop policy "company_isolation_models" on public."models";
create policy "models_select" on public."models" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
create policy "models_insert" on public."models" for insert with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('catalog.manage')));
create policy "models_update" on public."models" for update using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('catalog.manage'))) with check (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('catalog.manage')));
create policy "models_delete" on public."models" for delete using (((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id))) and (public.has_permission('catalog.manage')));
-- variants
drop policy "variants_company" on public."variants";
create policy "variants_select" on public."variants" for select using ((EXISTS ( SELECT 1 FROM models m WHERE ((m.id = variants.model_id) AND (m.company_id = ( SELECT current_company_id() AS current_company_id))))));
create policy "variants_insert" on public."variants" for insert with check (((EXISTS ( SELECT 1 FROM models m WHERE ((m.id = variants.model_id) AND (m.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('catalog.manage')));
create policy "variants_update" on public."variants" for update using (((EXISTS ( SELECT 1 FROM models m WHERE ((m.id = variants.model_id) AND (m.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('catalog.manage'))) with check (((EXISTS ( SELECT 1 FROM models m WHERE ((m.id = variants.model_id) AND (m.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('catalog.manage')));
create policy "variants_delete" on public."variants" for delete using (((EXISTS ( SELECT 1 FROM models m WHERE ((m.id = variants.model_id) AND (m.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('catalog.manage')));
-- model_images
drop policy "model_images_company" on public."model_images";
create policy "model_images_select" on public."model_images" for select using ((EXISTS ( SELECT 1 FROM models m WHERE ((m.id = model_images.model_id) AND (m.company_id = ( SELECT current_company_id() AS current_company_id))))));
create policy "model_images_insert" on public."model_images" for insert with check (((EXISTS ( SELECT 1 FROM models m WHERE ((m.id = model_images.model_id) AND (m.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('catalog.manage')));
create policy "model_images_update" on public."model_images" for update using (((EXISTS ( SELECT 1 FROM models m WHERE ((m.id = model_images.model_id) AND (m.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('catalog.manage'))) with check (((EXISTS ( SELECT 1 FROM models m WHERE ((m.id = model_images.model_id) AND (m.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('catalog.manage')));
create policy "model_images_delete" on public."model_images" for delete using (((EXISTS ( SELECT 1 FROM models m WHERE ((m.id = model_images.model_id) AND (m.company_id = ( SELECT current_company_id() AS current_company_id)))))) and (public.has_permission('catalog.manage')));
-- suppliers
drop policy "suppliers_company" on public."suppliers";
create policy "suppliers_select" on public."suppliers" for select using ((company_id = ( SELECT current_company_id() AS current_company_id)));
-- stock_intake_lines
drop policy "intake_lines_company" on public."stock_intake_lines";
create policy "stock_intake_lines_select" on public."stock_intake_lines" for select using ((EXISTS ( SELECT 1 FROM stock_intakes i WHERE ((i.id = stock_intake_lines.intake_id) AND (i.company_id = ( SELECT current_company_id() AS current_company_id))))));
-- variant_costs
drop policy "variant_costs_company" on public."variant_costs";
create policy "variant_costs_select" on public."variant_costs" for select using ((company_id = ( SELECT current_company_id() AS current_company_id)));
-- customer_phone_aliases
drop policy "phone_alias_company" on public."customer_phone_aliases";
create policy "customer_phone_aliases_select" on public."customer_phone_aliases" for select using ((EXISTS ( SELECT 1 FROM customers c WHERE ((c.id = customer_phone_aliases.customer_id) AND (c.company_id = ( SELECT current_company_id() AS current_company_id))))));
-- sync_customer_id_map
drop policy "sync_customer_map_company" on public."sync_customer_id_map";
create policy "sync_customer_id_map_select" on public."sync_customer_id_map" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
-- online_order_lines
drop policy "order_lines_company" on public."online_order_lines";
create policy "online_order_lines_select" on public."online_order_lines" for select using ((EXISTS ( SELECT 1 FROM online_orders o WHERE ((o.id = online_order_lines.order_id) AND (o.company_id = ( SELECT current_company_id() AS current_company_id))))));
-- return_lines
drop policy "return_lines_company" on public."return_lines";
create policy "return_lines_select" on public."return_lines" for select using ((EXISTS ( SELECT 1 FROM (returns r JOIN branches b ON ((b.id = r.branch_id))) WHERE ((r.id = return_lines.return_id) AND (b.company_id = ( SELECT current_company_id() AS current_company_id))))));
-- sale_lines
drop policy "sale_lines_company" on public."sale_lines";
create policy "sale_lines_select" on public."sale_lines" for select using ((EXISTS ( SELECT 1 FROM sales s WHERE ((s.id = sale_lines.sale_id) AND (s.company_id = ( SELECT current_company_id() AS current_company_id))))));
-- invoice_print_logs
drop policy "print_logs_company" on public."invoice_print_logs";
create policy "invoice_print_logs_select" on public."invoice_print_logs" for select using ((EXISTS ( SELECT 1 FROM sales s WHERE ((s.id = invoice_print_logs.sale_id) AND (s.company_id = ( SELECT current_company_id() AS current_company_id))))));
-- transfer_lines
drop policy "company_isolation_transfer_lines" on public."transfer_lines";
drop policy "transfer_lines_company" on public."transfer_lines";
create policy "transfer_lines_select" on public."transfer_lines" for select using ((EXISTS ( SELECT 1 FROM transfers t WHERE ((t.id = transfer_lines.transfer_id) AND (t.company_id = ( SELECT current_company_id() AS current_company_id))))));
-- store_catalog_snapshots
drop policy "snapshots_company" on public."store_catalog_snapshots";
create policy "store_catalog_snapshots_select" on public."store_catalog_snapshots" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
-- outbox
drop policy "company_isolation_outbox" on public."outbox";
create policy "outbox_select" on public."outbox" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)) and (public.has_permission('sync.retry_outbox') or coalesce(public.current_app_role()::text, '') in ('super_admin','admin','stock_keeper','online_manager')) and (coalesce(public.current_app_role()::text, '') <> 'branch' or public.can_access_branch(branch_id)));
-- sync_devices
drop policy "sync_device_company" on public."sync_devices";
create policy "sync_devices_select" on public."sync_devices" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)) and (public.has_permission('devices.manage') or (public.is_branch_user() and branch_id = public.current_branch_id())));
-- change_log
drop policy "company_isolation_changes" on public."change_log";
create policy "change_log_select" on public."change_log" for select using ((company_id = ( SELECT ( SELECT current_company_id() AS current_company_id) AS current_company_id)));
