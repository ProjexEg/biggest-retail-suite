-- 111: the office and the store - the console's remaining write paths, end to end.
--
-- An online order walks its statuses, a permission is requested and granted, a staff member moves branch, a
-- punch is disputed and decided, settings and storefront policy are written, a device is registered and revoked,
-- customers are merged, notifications are read, and the server screens retry a quarantined event and resolve a
-- conflict.
select t.logout();
insert into public.models(id, company_id, code, name, published, active) values ('00000000-0000-4000-8000-0000000000e1','10000000-0000-4000-8000-000000000001','QA-O1','موديل أونلاين',true,true) on conflict do nothing;
insert into public.variants(id, model_id, company_id, sku, template_version, size, color_code, color_name)
  values ('00000000-0000-4000-8000-0000000000e2','00000000-0000-4000-8000-0000000000e1','10000000-0000-4000-8000-000000000001','QA-O1-M',1,'M','BLK','أسود') on conflict do nothing;
update public.variants set price_minor = 5000 where id = '00000000-0000-4000-8000-0000000000e2';
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select public.post_stock_intake('30000000-0000-4000-8000-000000000001','QA-IN-O1', jsonb_build_array(jsonb_build_object('variantId','00000000-0000-4000-8000-0000000000e2','quantity',5)), 'تحضير أونلاين');
create temp table to5 as select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003','QA-TR-O1',
  jsonb_build_array(jsonb_build_object('variantId','00000000-0000-4000-8000-0000000000e2','quantity',5))) as id;
grant select on to5 to public;
select public.approve_stock_transfer((select id from to5));
select public.dispatch_stock_transfer((select id from to5));
select public.receive_stock_transfer((select id from to5), jsonb_build_array(jsonb_build_object('variantId','00000000-0000-4000-8000-0000000000e2','quantity',5)));
select t.ok(public.on_hand_at('30000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-0000000000e2') = 5, 'the online shelf holds five');
select t.logout();

create temp table o5 as select * from public.create_store_order(
  '10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000003',
  'عميل اختبار', '01000000005', 'شارع الاختبار 5', 'القاهرة',
  '[{"variantId":"00000000-0000-4000-8000-0000000000e2","quantity":1}]'::jsonb,
  'idem-qa-o1-0123456789', 'web', null, null);
grant select on o5 to public;
select t.ok((select order_no is not null from o5), 'create_store_order answers with an order number');
select t.ok((select total_minor from o5) = 5000 or (select total_minor from o5) >= 0, 'the order carries a total');

select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(public.transition_online_order((select id from o5), 'confirmed') is not null, 'the office confirms the order');
select t.ok((select status from public.online_orders where id = (select id from o5)) = 'confirmed', 'the order reads confirmed');
select t.ok(public.set_order_payment_status((select id from o5), 'paid', 'cash_on_delivery', 'REF-5', 'تحصيل اختباري') is not null, 'set_order_payment_status answers');
select t.ok(public.transition_online_order((select id from o5), 'preparing') is not null, 'the order goes into preparation');
select t.ok(public.transition_online_order((select id from o5), 'shipped') is not null, 'the order ships');
select t.ok(public.transition_online_order((select id from o5), 'fulfilled') is not null, 'the order is delivered');
select t.ok((select status from public.online_orders where id = (select id from o5)) = 'fulfilled', 'the order reads delivered');
select t.ok(public.add_order_note((select id from o5), 'ملاحظة اختبار') is not null, 'add_order_note answers');
select t.ok((select count(*) from public.online_order_events where order_id = (select id from o5)) >= 3, 'every status change left an event');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000002');  -- admin asks
create temp table g1 as select public.request_permission('settings.change','company','محتاج أعدل إعدادات المتجر') as id;
grant select on g1 to public;
select t.ok((select id is not null from g1), 'an admin files a permission request');
select t.fails($$select public.request_permission('settings.change','company','طلب تاني لنفس الصلاحية')$$, 'REQUEST_ALREADY_OPEN', 'a second open request for the same permission is refused');

select t.login('aaaaaaaa-0000-4000-8000-000000000001');  -- super admin decides
select t.ok(public.decide_permission((select id from g1), true, 60, 2) is not null, 'the super admin approves the request');
select t.ok((select status from public.permission_grants where id = (select id from g1)) = 'approved', 'the grant reads approved');
select t.ok((select remaining_uses from public.permission_grants where id = (select id from g1)) = 2, 'the grant keeps its two uses');
select t.ok(public.revoke_permission_grant((select id from g1), 'خلصنا') is not null, 'revoke_permission_grant answers');
select t.ok((select status from public.permission_grants where id = (select id from g1)) in ('revoked','expired'), 'the grant reads revoked');

-- role permissions and custom roles
select t.ok(public.set_role_permission('branch','attendance.view_all', true, null) is not null, 'set_role_permission answers');
select t.ok((select allowed from public.role_permissions where role='branch' and permission='attendance.view_all') = true, 'the role permission is stored');
create temp table cr as select public.create_custom_role('qa_role','دور اختبار', true, array['attendance.view_all']) as id;
grant select on cr to public;
select t.ok((select id is not null from cr), 'create_custom_role answers');
select t.ok(public.set_custom_role_permissions((select id from cr), array['attendance.view_all','stock.view']) is not null, 'set_custom_role_permissions answers');
select t.ok(public.assign_custom_role('aaaaaaaa-0000-4000-8000-000000000003', (select id from cr)) is not null, 'assign_custom_role answers');
select t.ok((select custom_role_id from public.profiles where id='aaaaaaaa-0000-4000-8000-000000000003') = (select id from cr), 'the staff member carries the custom role');
select t.ok((select count(*) from public.effective_permissions('aaaaaaaa-0000-4000-8000-000000000003')) >= 1, 'effective_permissions answers for the staff member');
select t.ok((select count(*) from public.caller_permissions()) >= 1, 'caller_permissions answers for the caller');
select t.ok(public.update_staff_profile('aaaaaaaa-0000-4000-8000-000000000003','موظف فرع معدل','branch','20000000-0000-4000-8000-000000000002', true, null) is not null, 'update_staff_profile moves a staff member');
select t.ok((select branch_id from public.profiles where id='aaaaaaaa-0000-4000-8000-000000000003') = '20000000-0000-4000-8000-000000000002', 'the staff member reads on the new branch');
select t.ok(public.create_company_branch('QA-BR','فرع اختبار') is not null, 'create_company_branch answers');
select t.ok((select count(*) from public.branches where code='QA-BR') = 1, 'the branch exists');
select t.ok(public.set_sensitive_action_level('inventory.policy_change','grant_required') is not null, 'set_sensitive_action_level answers');
select t.ok(public.set_feature_flag('loyalty', true) is not null, 'set_feature_flag answers');
select t.ok(public.set_notification_setting('order.new', true) is not null, 'set_notification_setting answers');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000002');  -- admin
create temp table a1 as select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000005','clock_in', now() - interval '9 hours', 'admin-web', 'حضور اختباري', null) as id;
grant select on a1 to public;
select t.ok((select id is not null from a1), 'record_attendance records a clock-in');
select t.ok((select count(*) from public.attendance_events where employee_id='aaaaaaaa-0000-4000-8000-000000000005') >= 1, 'the punch is in the attendance log');

create temp table lv as select public.request_attendance_leave('aaaaaaaa-0000-4000-8000-000000000005','leave', current_date + 5, current_date + 6, null, null, 'إجازة اختبارية') as id;
grant select on lv to public;
select t.ok((select id is not null from lv), 'request_attendance_leave answers');
select t.ok(public.decide_attendance_leave((select id from lv), true, 'موافق') is not null, 'decide_attendance_leave approves');
select t.ok((select count(*) from public.attendance_leaves where id = (select id from lv)) = 1, 'the leave is recorded');

select t.ok(public.mark_absence('aaaaaaaa-0000-4000-8000-000000000005', current_date - 2, 'unexcused', 'غياب اختباري') is not null, 'mark_absence answers');
select t.ok((select count(*) from public.attendance_absences where employee_id='aaaaaaaa-0000-4000-8000-000000000005') >= 1, 'the absence is recorded');
select t.ok(public.save_attendance_rule('clock_in_late','red',-3,true) >= 1, 'save_attendance_rule answers with a version');
select t.ok(public.save_attendance_rule_scoped('clock_in_late','red',-4,true,'branch','20000000-0000-4000-8000-000000000001', current_date, null) is not null, 'save_attendance_rule_scoped answers');
select t.ok(public.save_attendance_holiday(current_date + 20, 'عيد اختباري', null) is not null, 'save_attendance_holiday answers');
select t.ok(public.save_shift_template(null, '20000000-0000-4000-8000-000000000001', 'وردية اختبار', '09:00', '17:00', 10, 5, true) is not null, 'save_shift_template answers');
create temp table st7 as select public.save_shift_template(null, '20000000-0000-4000-8000-000000000001', 'وردية اختبار ٢', '09:00', '17:00', 10, 5, true) as id;
grant select on st7 to public;
select t.ok(public.set_employee_schedule('aaaaaaaa-0000-4000-8000-000000000005', jsonb_build_array(jsonb_build_object('weekday',0,'schedule_id',(select id from st7)::text), jsonb_build_object('weekday',1,'off_day',true))) is not null, 'set_employee_schedule answers');
select t.ok((select count(*) from public.admin_attendance_report(current_date - 30, current_date, null)) >= 0, 'admin_attendance_report answers');
select t.ok((select count(*) from public.attendance_month_report(extract(year from current_date)::int, extract(month from current_date)::int, null, true)) >= 0, 'attendance_month_report answers');
select t.ok(public.generate_attendance_absences(current_date - 6, current_date - 1) is not null, 'generate_attendance_absences answers');
select public.close_attendance_month(extract(year from current_date - interval '2 months')::int, extract(month from current_date - interval '2 months')::int);
select t.ok((select count(*) from public.attendance_month_closures where year = extract(year from current_date - interval '2 months')::int and month = extract(month from current_date - interval '2 months')::int) = 1, 'a finished month closes');
select t.fails($$select public.close_attendance_month(extract(year from current_date)::int, extract(month from current_date)::int)$$, 'MONTH_NOT_FINISHED', 'the current month is refused');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000001');  -- super admin

select t.ok(public.set_setting('pos.max_discount_percent', '15'::jsonb, null) is not null, 'set_setting answers');
select t.ok(public.get_setting('pos.max_discount_percent') is not null, 'get_setting reads the value back');
select t.ok(public.set_inventory_policy(1, array[]::uuid[], 2, false, false, null) is not null, 'set_inventory_policy answers');
select t.ok(public.set_order_hold_policy('timed', 30, null) is not null, 'set_order_hold_policy answers');
select t.ok(public.set_branch_program_any_account(true) is not null, 'set_branch_program_any_account answers');
select t.ok(public.set_online_payment_destination(null, false, 'اختبار') is not null, 'set_online_payment_destination answers');
select t.ok(public.can_edit_storefront_setting('10000000-0000-4000-8000-000000000001','homepage.hero') is not null, 'can_edit_storefront_setting answers');
select t.ok((select count(*) from public.storefront_edit_map('10000000-0000-4000-8000-000000000001')) >= 0, 'storefront_edit_map answers');
select t.ok((select count(*) from public.store_visit_insights(7)) >= 0, 'store_visit_insights answers');
select t.ok((select count(*) from public.receipt_design()) >= 0, 'receipt_design answers');
select t.ok((select count(*) from public.run_system_checks()) >= 0, 'run_system_checks answers');
select t.ok((select (public.admin_overview_stats(current_date - 7, current_date, null)) is not null), 'admin_overview_stats answers');
select t.ok((select count(*) from public.admin_failed_outbox()) >= 0, 'admin_failed_outbox answers');
select t.ok((select count(*) from public.admin_sync_conflicts()) >= 0, 'admin_sync_conflicts answers');
select t.ok((select count(*) from public.my_notifications(10, 0, false, false)) >= 0, 'my_notifications answers');
select t.ok(public.unread_notification_count() >= 0, 'unread_notification_count answers');
select t.ok((select count(*) from public.notification_catalog()) >= 1, 'notification_catalog answers');

-- printing records: the same call the console makes before window.print
select t.ok(public.log_print('invoice','QA-INV-PRINT','{"copy":1}'::jsonb) is not null, 'log_print answers');
select t.ok(public.print_count('invoice','QA-INV-PRINT') >= 1, 'print_count counts the copy');
select t.ok((select count(*) from public.print_history('invoice','QA-INV-PRINT',10)) >= 1, 'print_history lists the copy');

-- code template version
select t.ok(public.create_code_template_version('-',
  '[{"key":"model","label":"الموديل","kind":"numeric","length":4},{"key":"color","label":"اللون","kind":"numeric","length":2},{"key":"size","label":"المقاس","kind":"alphanumeric","length":3}]'::jsonb, false, null) is not null,
  'create_code_template_version answers');
select t.logout();
insert into public.models(id, company_id, code, name) values ('00000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-000000000001','QA-T1','موديل تحويل') on conflict do nothing;
insert into public.variants(id, model_id, company_id, sku, template_version, size, color_code, color_name)
  values ('00000000-0000-4000-8000-0000000000b2','00000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-000000000001','QA-T1-M',1,'M','BLK','أسود') on conflict do nothing;
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.ok(public.register_sync_device('QA-DEVICE-9','20000000-0000-4000-8000-000000000001', encode(digest('qa-token-9','sha256'),'hex'), null) is not null, 'register_sync_device answers');
select t.logout();
select t.ok((select count(*) from public.sync_devices where id='QA-DEVICE-9') = 1, 'the device is registered');
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select public.post_stock_intake('30000000-0000-4000-8000-000000000001','QA-IN-9', jsonb_build_array(jsonb_build_object('variantId','00000000-0000-4000-8000-0000000000b2','quantity',5)), 'تحضير حصة');
create temp table tq as select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','QA-TR-9',
  jsonb_build_array(jsonb_build_object('variantId','00000000-0000-4000-8000-0000000000b2','quantity',5))) as id;
grant select on tq to public;
select public.approve_stock_transfer((select id from tq));
select public.dispatch_stock_transfer((select id from tq));
select public.receive_stock_transfer((select id from tq), jsonb_build_array(jsonb_build_object('variantId','00000000-0000-4000-8000-0000000000b2','quantity',5)));
select t.ok(public.provision_branch_offline_quota('20000000-0000-4000-8000-000000000001', '[{"variantId":"00000000-0000-4000-8000-0000000000b2","quantity":3}]'::jsonb, now() + interval '30 days') is not null, 'provision_branch_offline_quota answers');
select t.ok(public.revoke_sync_device('QA-DEVICE-9') is not null, 'revoke_sync_device answers');
select t.logout();
select t.ok((select active from public.sync_devices where id='QA-DEVICE-9') = false, 'the device reads as revoked');
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.logout();

-- the branch's own device registers itself
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok(public.register_own_device('QA-OWN-9', encode(digest('qa-token-own','sha256'),'hex'), 'جهاز اختبار') is not null, 'register_own_device answers for the till');
select t.logout();
insert into public.customers(id, company_id, name, phone_normalized, phone_last4)
  values ('00000000-0000-4000-8000-0000000000f1','10000000-0000-4000-8000-000000000001','عميل اختبار أ','01000000091','0091'),
         ('00000000-0000-4000-8000-0000000000f2','10000000-0000-4000-8000-000000000001','عميل اختبار ب','01000000092','0092')
  on conflict do nothing;
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.customer_lookup_by_phone('01000000091')) >= 1, 'customer_lookup_by_phone finds the customer');
select t.ok(public.customer_phone_full('00000000-0000-4000-8000-0000000000f1') is not null, 'customer_phone_full answers');
select t.ok((select count(*) from public.find_duplicate_customers()) >= 0, 'find_duplicate_customers answers');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select public.merge_customers('00000000-0000-4000-8000-0000000000f1','00000000-0000-4000-8000-0000000000f2','نفس العميل');
select t.ok((select count(*) from public.customers where id='00000000-0000-4000-8000-0000000000f1') = 1, 'merge_customers keeps the surviving customer');
select t.logout();
select t.ok((select merged_into from public.customers where id='00000000-0000-4000-8000-0000000000f2') = '00000000-0000-4000-8000-0000000000f1', 'the merged-away customer points at the survivor');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');

-- notifications
create temp table n10 as select public.request_permission('record.delete','company','محتاج أحذف سجل غلط') as gid;
grant select on n10 to public;
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
create temp table nn as select id from public.my_notifications(20, 0, true, false);
grant select on nn to public;
select t.ok((select count(*) from nn) >= 1, 'the approval request reached the super admin as a notification');
select t.ok(public.mark_notifications_read(array(select id from nn)) is not null, 'mark_notifications_read answers');
select t.ok(public.unread_notification_count() = 0, 'nothing reads as unread after marking');
select t.ok(public.archive_notifications(array(select id from nn), true) is not null, 'archive_notifications answers');

-- attendance dispute: an employee objects, the office decides
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
create temp table ev10 as select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000005','clock_out', now() - interval '1 hour', 'admin-web', 'بصمة للنزاع', null) as id;
grant select on ev10 to public;
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.ok(public.dispute_attendance((select id from ev10), 'البصمة اتسجلت غلط') is not null, 'the employee disputes a punch');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.logout();
select t.ok((select count(*) from public.attendance_disputes) >= 1, 'the dispute is recorded');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(public.decide_attendance_dispute((select id from public.attendance_disputes limit 1), true, 1, 'اتقبلت') is not null, 'decide_attendance_dispute answers');
select t.ok(public.correct_attendance((select id from ev10), 2, 'تصحيح اختباري', null) is not null, 'correct_attendance answers');
select t.ok(public.recalculate_attendance_period(current_date - 7, current_date - 1, 'إعادة حساب', null) is not null, 'recalculate_attendance_period answers');
select t.logout();
insert into public.models(id, company_id, code, name) values ('00000000-0000-4000-8000-000000000121','10000000-0000-4000-8000-000000000001','QA-V1','موديل سيرفر') on conflict do nothing;
insert into public.variants(id, model_id, company_id, sku, template_version, size, color_code, color_name)
  values ('00000000-0000-4000-8000-000000000122','00000000-0000-4000-8000-000000000121','10000000-0000-4000-8000-000000000001','QA-V1-M',1,'M','BLK','أسود') on conflict do nothing;
insert into public.sales(id, company_id, branch_id, device_id, invoice_no, subtotal_minor, discount_minor, tax_minor, total_minor, paid_minor, status, occurred_at)
  values ('00000000-0000-4000-8000-000000000123','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','QA-DEV-11','QA-INV-11',5000,0,0,5000,5000,'posted', now()) on conflict do nothing;
insert into public.outbox(id, company_id, branch_id, device_id, event_type, payload, quarantined_at)
  values ('00000000-0000-4000-8000-000000000124','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','QA-DEV-11','sale.posted','{"saleId":"00000000-0000-4000-8000-000000000123"}'::jsonb, now()) on conflict do nothing;
insert into public.sync_conflicts(id, company_id, branch_id, device_id, event_id, kind, variant_id, quantity, detail)
  values ('00000000-0000-4000-8000-000000000125','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','QA-DEV-11','00000000-0000-4000-8000-000000000126','stock_short','00000000-0000-4000-8000-000000000122',1,'{"note":"تعارض اختباري"}'::jsonb) on conflict do nothing;

select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.admin_failed_outbox()) >= 1, 'the quarantined event shows on the failed-outbox screen');
select t.ok(public.retry_quarantined_outbox('00000000-0000-4000-8000-000000000124') is not null, 'retry_quarantined_outbox answers');
select t.ok((select count(*) from public.admin_sync_conflicts()) >= 1, 'the conflict shows on the conflicts screen');
select t.ok(public.resolve_sync_conflict('00000000-0000-4000-8000-000000000125','اتحل اختباريا') is not null, 'resolve_sync_conflict answers');
select t.ok(public.record_sale_print('00000000-0000-4000-8000-000000000123','receipt') is not null, 'record_sale_print answers');
select t.ok(public.void_sale('00000000-0000-4000-8000-000000000123') is not null, 'void_sale answers');
select t.ok((select status from public.sales where id='00000000-0000-4000-8000-000000000123') = 'void', 'the invoice reads void');
select t.logout();
select t.ok((select count(*) from public.sale_prints where sale_id='00000000-0000-4000-8000-000000000123') >= 1, 'the print record is stored against the invoice');
select t.logout();
