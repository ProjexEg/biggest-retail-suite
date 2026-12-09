-- Close remaining RLS gaps for child/lookup tables.
do $$ declare t text; begin foreach t in array array[
 'model_images','variants','stock_intake_lines','transfer_lines','sale_lines','sale_payments','returns','return_lines','cashbox_movements','expenses','employee_weekly_schedule','invoice_print_logs','eta_receipts','customer_phone_aliases','stock_reservations','branch_offline_quotas','service_usage_daily','store_catalog_snapshots','code_value_aliases','code_templates','cashboxes','attendance_schedules','attendance_point_rules','invoice_templates','cash_shifts','attendance_events','sales','customers','models','categories','locations','branches','profiles','companies','stock_movements','stock_intakes','transfers','permission_grants','settings_versions','feature_flags','online_orders','online_order_lines','outbox','change_log','sync_devices','audit_logs','inventory_policy'
] loop
  if to_regclass('public.'||t) is not null then execute format('alter table public.%I enable row level security',t); end if;
 end loop; end $$;

create policy model_images_company on public.model_images using(model_id in(select id from models where company_id=public.current_company_id()));
create policy variants_company on public.variants using(model_id in(select id from models where company_id=public.current_company_id()));
create policy intake_lines_company on public.stock_intake_lines using(intake_id in(select id from stock_intakes where company_id=public.current_company_id()));
create policy transfer_lines_company on public.transfer_lines using(transfer_id in(select id from transfers where company_id=public.current_company_id()));
create policy sale_lines_company on public.sale_lines using(sale_id in(select id from sales where company_id=public.current_company_id()));
create policy sale_payments_company on public.sale_payments using(sale_id in(select id from sales where company_id=public.current_company_id()));
create policy returns_company on public.returns using(branch_id in(select id from branches where company_id=public.current_company_id()));
create policy return_lines_company on public.return_lines using(return_id in(select r.id from returns r join branches b on b.id=r.branch_id where b.company_id=public.current_company_id()));
create policy weekly_schedule_company on public.employee_weekly_schedule using(employee_id in(select id from profiles where company_id=public.current_company_id()));
create policy print_logs_company on public.invoice_print_logs using(sale_id in(select id from sales where company_id=public.current_company_id()));
create policy phone_alias_company on public.customer_phone_aliases using(customer_id in(select id from customers where company_id=public.current_company_id()));
create policy code_alias_company on public.code_value_aliases using(template_id in(select id from code_templates where company_id=public.current_company_id()));
create policy order_lines_company on public.online_order_lines using(order_id in(select id from online_orders where company_id=public.current_company_id()));
create policy profile_self_or_admin on public.profiles using(id=auth.uid() or company_id=public.current_company_id());
create policy company_self on public.companies using(id=public.current_company_id());
create policy sync_device_company on public.sync_devices using(company_id=public.current_company_id());
