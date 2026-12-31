-- 0311 - every foreign key has an index behind it.
--
-- 98 of the schema's foreign keys had no index whose leading columns are the key's columns, so the database walked the
-- child table to answer "what belongs to this row": the plan for a delete of a parent row, and for every RLS check that
-- filters a child by its parent, was a sequential scan. The list is generated from the catalogue, not typed, so it
-- carries exactly the keys that were missing on the day it was written; `if not exists` makes a second run a no-op and
-- keeps any index added in between.
--
-- Rehearsed on the live database inside a transaction and rolled back: 98 indexes created, nothing kept.

create index if not exists fk_attendance_absences_branch_id_idx on public.attendance_absences (branch_id);
create index if not exists fk_attendance_absences_created_by_idx on public.attendance_absences (created_by);
create index if not exists fk_attendance_disputes_branch_id_idx on public.attendance_disputes (branch_id);
create index if not exists fk_attendance_disputes_company_id_idx on public.attendance_disputes (company_id);
create index if not exists fk_attendance_disputes_decided_by_idx on public.attendance_disputes (decided_by);
create index if not exists fk_attendance_disputes_employee_id_idx on public.attendance_disputes (employee_id);
create index if not exists fk_attendance_events_branch_id_idx on public.attendance_events (branch_id);
create index if not exists fk_attendance_events_corrects_event_id_idx on public.attendance_events (corrects_event_id);
create index if not exists fk_attendance_holidays_branch_id_idx on public.attendance_holidays (branch_id);
create index if not exists fk_attendance_holidays_created_by_idx on public.attendance_holidays (created_by);
create index if not exists fk_attendance_leaves_branch_id_idx on public.attendance_leaves (branch_id);
create index if not exists fk_attendance_leaves_decided_by_idx on public.attendance_leaves (decided_by);
create index if not exists fk_attendance_leaves_requested_by_idx on public.attendance_leaves (requested_by);
create index if not exists fk_attendance_month_closures_closed_by_idx on public.attendance_month_closures (closed_by);
create index if not exists fk_attendance_schedules_branch_id_idx on public.attendance_schedules (branch_id);
create index if not exists fk_attendance_schedules_company_id_idx on public.attendance_schedules (company_id);
create index if not exists fk_audit_logs_actor_id_idx on public.audit_logs (actor_id);
create index if not exists fk_audit_logs_branch_id_idx on public.audit_logs (branch_id);
create index if not exists fk_branch_offline_quotas_variant_id_idx on public.branch_offline_quotas (variant_id);
create index if not exists fk_branch_program_settings_updated_by_idx on public.branch_program_settings (updated_by);
create index if not exists fk_cash_shifts_closed_by_idx on public.cash_shifts (closed_by);
create index if not exists fk_cash_shifts_force_closed_by_idx on public.cash_shifts (force_closed_by);
create index if not exists fk_cash_shifts_reviewed_by_idx on public.cash_shifts (reviewed_by);
create index if not exists fk_cashbox_movements_created_by_idx on public.cashbox_movements (created_by);
create index if not exists fk_cashboxes_branch_id_idx on public.cashboxes (branch_id);
create index if not exists fk_cashboxes_company_id_idx on public.cashboxes (company_id);
create index if not exists fk_code_templates_created_by_idx on public.code_templates (created_by);
create index if not exists fk_collection_ratings_company_id_idx on public.collection_ratings (company_id);
create index if not exists fk_customer_phone_aliases_customer_id_idx on public.customer_phone_aliases (customer_id);
create index if not exists fk_customers_merged_into_idx on public.customers (merged_into);
create index if not exists fk_employee_weekly_schedule_schedule_id_idx on public.employee_weekly_schedule (schedule_id);
create index if not exists fk_expenses_cashbox_id_idx on public.expenses (cashbox_id);
create index if not exists fk_expenses_created_by_idx on public.expenses (created_by);
create index if not exists fk_expenses_voided_by_idx on public.expenses (voided_by);
create index if not exists fk_invoice_print_logs_sale_id_idx on public.invoice_print_logs (sale_id);
create index if not exists fk_invoice_print_logs_template_id_idx on public.invoice_print_logs (template_id);
create index if not exists fk_invoice_templates_branch_id_idx on public.invoice_templates (branch_id);
create index if not exists fk_invoice_templates_company_id_idx on public.invoice_templates (company_id);
create index if not exists fk_invoice_templates_created_by_idx on public.invoice_templates (created_by);
create index if not exists fk_label_templates_updated_by_idx on public.label_templates (updated_by);
create index if not exists fk_locations_branch_id_idx on public.locations (branch_id);
create index if not exists fk_locations_company_id_idx on public.locations (company_id);
create index if not exists fk_models_category_id_idx on public.models (category_id);
create index if not exists fk_notification_settings_updated_by_idx on public.notification_settings (updated_by);
create index if not exists fk_notifications_branch_id_idx on public.notifications (branch_id);
create index if not exists fk_notifications_recipient_user_id_idx on public.notifications (recipient_user_id);
create index if not exists fk_online_order_events_actor_id_idx on public.online_order_events (actor_id);
create index if not exists fk_online_order_events_company_id_idx on public.online_order_events (company_id);
create index if not exists fk_online_orders_branch_id_idx on public.online_orders (branch_id);
create index if not exists fk_online_orders_payment_verified_by_idx on public.online_orders (payment_verified_by);
create index if not exists fk_online_payment_settings_cashbox_id_idx on public.online_payment_settings (cashbox_id);
create index if not exists fk_permission_grants_approved_by_idx on public.permission_grants (approved_by);
create index if not exists fk_permission_grants_requested_by_idx on public.permission_grants (requested_by);
create index if not exists fk_permission_grants_revoked_by_idx on public.permission_grants (revoked_by);
create index if not exists fk_print_log_printed_by_idx on public.print_log (printed_by);
create index if not exists fk_product_sources_company_id_idx on public.product_sources (company_id);
create index if not exists fk_product_sources_rights_confirmed_by_idx on public.product_sources (rights_confirmed_by);
create index if not exists fk_profiles_branch_id_idx on public.profiles (branch_id);
create index if not exists fk_profiles_custom_role_id_idx on public.profiles (custom_role_id);
create index if not exists fk_purchase_receipts_company_id_idx on public.purchase_receipts (company_id);
create index if not exists fk_purchase_receipts_supplier_id_idx on public.purchase_receipts (supplier_id);
create index if not exists fk_role_permissions_updated_by_idx on public.role_permissions (updated_by);
create index if not exists fk_roles_created_by_idx on public.roles (created_by);
create index if not exists fk_sale_prints_company_id_idx on public.sale_prints (company_id);
create index if not exists fk_sensitive_actions_updated_by_idx on public.sensitive_actions (updated_by);
create index if not exists fk_server_signin_tickets_company_id_idx on public.server_signin_tickets (company_id);
create index if not exists fk_server_signin_tickets_issued_by_idx on public.server_signin_tickets (issued_by);
create index if not exists fk_server_signin_tickets_user_id_idx on public.server_signin_tickets (user_id);
create index if not exists fk_settings_versions_created_by_idx on public.settings_versions (created_by);
create index if not exists fk_stock_adjustments_created_by_idx on public.stock_adjustments (created_by);
create index if not exists fk_stock_adjustments_location_id_idx on public.stock_adjustments (location_id);
create index if not exists fk_stock_count_lines_variant_id_idx on public.stock_count_lines (variant_id);
create index if not exists fk_stock_counts_company_id_idx on public.stock_counts (company_id);
create index if not exists fk_stock_intakes_created_by_idx on public.stock_intakes (created_by);
create index if not exists fk_stock_intakes_location_id_idx on public.stock_intakes (location_id);
create index if not exists fk_stock_movements_variant_id_idx on public.stock_movements (variant_id);
create index if not exists fk_stock_reservations_variant_id_idx on public.stock_reservations (variant_id);
create index if not exists fk_stock_rollup_company_id_idx on public.stock_rollup (company_id);
create index if not exists fk_stock_rollup_variant_id_idx on public.stock_rollup (variant_id);
create index if not exists fk_storefront_edit_grants_granted_by_idx on public.storefront_edit_grants (granted_by);
create index if not exists fk_storefront_edit_grants_profile_id_idx on public.storefront_edit_grants (profile_id);
create index if not exists fk_storefront_settings_created_by_idx on public.storefront_settings (created_by);
create index if not exists fk_storefront_settings_updated_by_idx on public.storefront_settings (updated_by);
create index if not exists fk_supplier_returns_company_id_idx on public.supplier_returns (company_id);
create index if not exists fk_supplier_returns_variant_id_idx on public.supplier_returns (variant_id);
create index if not exists fk_sync_conflicts_branch_id_idx on public.sync_conflicts (branch_id);
create index if not exists fk_sync_conflicts_resolved_by_idx on public.sync_conflicts (resolved_by);
create index if not exists fk_sync_conflicts_variant_id_idx on public.sync_conflicts (variant_id);
create index if not exists fk_sync_customer_id_map_branch_id_idx on public.sync_customer_id_map (branch_id);
create index if not exists fk_sync_customer_id_map_canonical_customer_id_idx on public.sync_customer_id_map (canonical_customer_id);
create index if not exists fk_sync_devices_branch_id_idx on public.sync_devices (branch_id);
create index if not exists fk_sync_devices_company_id_idx on public.sync_devices (company_id);
create index if not exists fk_transfers_approved_by_idx on public.transfers (approved_by);
create index if not exists fk_transfers_created_by_idx on public.transfers (created_by);
create index if not exists fk_transfers_from_location_idx on public.transfers (from_location);
create index if not exists fk_transfers_to_location_idx on public.transfers (to_location);
create index if not exists fk_variant_costs_company_id_idx on public.variant_costs (company_id);
create index if not exists fk_variant_costs_variant_id_idx on public.variant_costs (variant_id);
