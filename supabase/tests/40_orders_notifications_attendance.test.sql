-- Order payment lifecycle, notifications, overview statistics and the attendance extensions of migration 0027.
-- Depends on fixtures (05). It used to lean on test 30 leaving a pending order behind; every file now runs in its own
-- transaction, so this one builds the order itself - a piece on the online shelf and a customer order for it, through
-- the same function the storefront calls, because the notification and the event trail checked below come from it.
select t.logout();
insert into public.categories(id, company_id, name, slug) values ('c0000000-0000-4000-8000-000000000040','10000000-0000-4000-8000-000000000001','تيشيرتات 40','tshirts-40');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select public.create_model_with_variants('TS-0040','تيشيرت 40',45000,'وصف','c0000000-0000-4000-8000-000000000040','[{"size":"3XL","colorName":"أسود"}]'::jsonb);
select t.logout();
create temp table m40(v1 uuid);
grant select on m40 to public;
insert into m40 select id from public.variants where sku like '0040-01-%';
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select public.post_stock_intake('30000000-0000-4000-8000-000000000001','IN-40', jsonb_build_array(jsonb_build_object('variantId',(select v1 from m40),'quantity',10)), 'test 40');
create temp table tr40(id uuid);
grant select on tr40 to public;
insert into tr40 select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003','TR-40', jsonb_build_array(jsonb_build_object('variantId',(select v1 from m40),'quantity',5)));
select public.approve_stock_transfer((select id from tr40));
select public.dispatch_stock_transfer((select id from tr40));
select public.receive_stock_transfer((select id from tr40), jsonb_build_array(jsonb_build_object('variantId',(select v1 from m40),'quantity',5)));
select t.logout();
update public.inventory_policy set mode = 4, included_locations = array['30000000-0000-4000-8000-000000000003']::uuid[], safety_stock = 0 where company_id = '10000000-0000-4000-8000-000000000001';
create temp table o2(id uuid);
grant select on o2 to public;
insert into o2 select id from public.create_store_order('10000000-0000-4000-8000-000000000001', null, 'عميل ثان', '01000000002', 'عنوان تفصيلي', 'الجيزة', jsonb_build_array(jsonb_build_object('variantId',(select v1 from m40),'quantity',1)), 'idem-key-0000040', 'direct', null::text, null::jsonb);
select t.ok((select count(*) from o2) = 1, 'a pending online order exists for the payment tests');
select t.ok((select payment_status from public.online_orders where id = (select id from o2)) = 'unpaid', 'new orders start unpaid');
select t.ok((select shipping_status from public.online_orders where id = (select id from o2)) = 'not_shipped', 'new orders start not_shipped');

-- Notifications reach the right audience only.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok((select count(*) from public.notifications where kind = 'order.new') = 0, 'cashier does not see admin-audience notifications');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.notifications where kind = 'order.new') >= 1, 'admin sees the new-order notification');
select t.ok(public.unread_notification_count() >= 1, 'unread counter counts notifications');
select t.ok(public.mark_notifications_read() >= 1, 'mark all read');
select t.ok(public.unread_notification_count() = 0, 'unread counter drops to zero');
select t.ok((select count(*) from public.my_notifications(10, 0, true, false)) = 0, 'unread list is empty after reading');
select t.logout();

-- Payment: only authorised roles, only with evidence, never by direct update.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.fails($$select public.set_order_payment_status((select id from o2), 'paid', 'instapay', 'REF-0001')$$, 'FORBIDDEN', 'cashier cannot verify payment');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails($$select public.set_order_payment_status((select id from o2), 'paid')$$, 'PAYMENT_EVIDENCE_REQUIRED', 'paid needs evidence');
select t.fails($$select public.set_order_payment_status((select id from o2), 'refunded', null, 'REF-9999')$$, 'INVALID_PAYMENT_TRANSITION', 'cannot refund an unpaid order');
select public.set_order_payment_status((select id from o2), 'awaiting_verification', 'instapay', null, 'العميل أرسل لقطة تحويل عبر واتساب');
select t.ok((select payment_status from public.online_orders where id = (select id from o2)) = 'awaiting_verification', 'awaiting verification recorded');
select t.ok((select payment_verified_by from public.online_orders where id = (select id from o2)) is null, 'awaiting verification is not a verification');
select public.set_order_payment_status((select id from o2), 'paid', 'instapay', 'REF-12345');
select t.ok((select payment_status from public.online_orders where id = (select id from o2)) = 'paid', 'payment verified by an authorised user');
select t.ok((select payment_verified_by from public.online_orders where id = (select id from o2)) = 'aaaaaaaa-0000-4000-8000-000000000002', 'verifier is recorded');
select t.fails($$update public.online_orders set payment_status = 'unpaid' where id = (select id from o2)$$, 'permission denied', 'browser role has no direct write access to orders');
select t.logout();
-- A paid order cannot be cancelled until it is refunded.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails($$select public.transition_online_order((select id from o2), 'cancelled')$$, 'REFUND_PAYMENT_FIRST', 'paid order cannot be cancelled');
select public.set_order_payment_status((select id from o2), 'refunded', null, 'REFUND-777');
select public.transition_online_order((select id from o2), 'cancelled');
select t.logout();
select t.ok((select status from public.online_orders where id = (select id from o2)) = 'cancelled', 'order cancels after refund');
select t.ok((select count(*) from public.online_order_events where order_id = (select id from o2) and kind = 'payment') = 3, 'every payment change is in the event trail');
select t.ok((select count(*) from public.online_order_events where order_id = (select id from o2) and kind = 'status') = 1, 'status change is in the event trail');

-- Overview statistics are computed in the database and respect the caller's branch.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(jsonb_array_length(public.admin_overview_stats(current_date - 30, current_date)->'series') = 31, 'overview series covers every day of the range');
select t.fails($$select public.admin_overview_stats(current_date - 500, current_date)$$, 'RANGE_TOO_LARGE', 'overview range is capped');
select t.fails($$select public.admin_overview_stats(current_date, current_date - 1)$$, 'INVALID_RANGE', 'overview range validated');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok((public.admin_overview_stats(current_date - 7, current_date)->'range'->>'branch') = '20000000-0000-4000-8000-000000000001', 'cashier statistics are forced to their own branch');
select t.logout();

-- Attendance: scoped + dated rules.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select public.save_attendance_rule_scoped('absence', 'red', -9, true, 'employee', 'aaaaaaaa-0000-4000-8000-000000000004');
select t.ok((select points from public.attendance_rule_for('10000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000004', 'absence', current_date)) = -9, 'employee-scoped rule wins');
select t.ok(coalesce((select points from public.attendance_rule_for('10000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000006', 'absence', current_date)), 0) <> -9, 'employee-scoped rule does not leak to others');
select public.save_attendance_rule_scoped('absence', 'red', -1, true, 'company', null, current_date + 10, null);
select t.ok(coalesce((select points from public.attendance_rule_for('10000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000006', 'absence', current_date)), 0) <> -1, 'a future-dated rule does not apply yet');
select t.fails($$select public.save_attendance_rule_scoped('absence', 'red', -1, true, 'branch', '99999999-0000-4000-8000-000000000009')$$, 'INVALID_SCOPE_TARGET', 'scope target must belong to the company');
select t.fails($$select public.save_attendance_rule_scoped('absence', 'red', -1, true, 'company', null, current_date + 5, current_date)$$, 'INVALID_EFFECTIVE_RANGE', 'effective range validated');
select t.logout();

-- Attendance: holidays, approved leave and automatic absences for scheduled days without a clock-in.
create temp table d2 as select (date_trunc('month', now() at time zone 'Africa/Cairo') - interval '1 month')::date + 1 as base;
grant select on d2 to public;
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select public.save_attendance_holiday((select base from d2), 'عطلة اختبار');
select t.fails($$select public.save_attendance_holiday((select base from d2), 'مكرر')$$, 'HOLIDAY_ALREADY_EXISTS', 'one company holiday per date');
create temp table lv(id uuid);
grant select on lv to public;
insert into lv select public.request_attendance_leave('aaaaaaaa-0000-4000-8000-000000000004', 'leave', (select base from d2) + 1, (select base from d2) + 1, null, null, 'إجازة مرضية');
select t.fails($$select public.request_attendance_leave('aaaaaaaa-0000-4000-8000-000000000004', 'leave', (select base from d2) + 1, (select base from d2) + 1, null, null, 'تكرار')$$, 'LEAVE_OVERLAP', 'overlapping leave rejected');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.fails($$select public.decide_attendance_leave((select id from lv), true, 'موافق')$$, 'FORBIDDEN', 'cashier cannot decide leave');
select t.logout();
-- 0215 took attendance.leave_decide away from the branch role: the branch asks, the office decides.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.fails($$select public.decide_attendance_leave((select id from lv), false, null)$$, 'FORBIDDEN', 'a branch account cannot decide leave (0215)');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails($$select public.decide_attendance_leave((select id from lv), false, null)$$, 'REASON_REQUIRED', 'rejection needs a reason');
select public.decide_attendance_leave((select id from lv), true, 'موافق');
select t.fails($$select public.decide_attendance_leave((select id from lv), true, 'مرة ثانية')$$, 'ALREADY_DECIDED', 'a leave is decided once');
select t.logout();
-- The absence run needs somebody on a weekly schedule. This file used to inherit the schedule test 20 leaves behind; it
-- sets its own now, on the same employee the attendance assertions above use.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
create temp table shift40(id uuid);
grant select on shift40 to public;
insert into shift40 select public.save_shift_template(null, null, 'وردية 40', '09:00', '17:00', 10, 10, true);
select public.set_employee_schedule('aaaaaaaa-0000-4000-8000-000000000004',
  (select jsonb_agg(jsonb_build_object('weekday', w, 'schedule_id', (select id from shift40), 'off_day', false)) from generate_series(0,6) w));
-- The run only judges days that come after the employee was last seen: a day is an absence when a clock-in exists on or
-- before it and none on it. One clock-in the day before the window is what turns the four days inside it into absences
-- - the holiday, the approved leave, and two unexcused - instead of a person who never turned up at all. It sits
-- outside the window so that no day inside it is skipped for having a clock-in of its own.
select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000004', 'clock_in', ((select base from d2) - 1 + time '09:05') at time zone 'Africa/Cairo', 'admin-web', 'تسجيل يدوي من الإدارة');
select t.ok(public.generate_attendance_absences((select base from d2), (select base from d2) + 3, '20000000-0000-4000-8000-000000000001') >= 3, 'absences generated for the scheduled employee');
select t.ok((select kind from public.attendance_absences where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004' and absence_date = (select base from d2)) = 'holiday', 'holiday date becomes a holiday record');
select t.ok((select kind from public.attendance_absences where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004' and absence_date = (select base from d2) + 1) = 'excused_leave', 'approved leave date becomes excused');
select t.ok((select kind from public.attendance_absences where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004' and absence_date = (select base from d2) + 2) = 'unexcused', 'other day becomes an unexcused absence');
select t.ok((select points from public.attendance_absences where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004' and absence_date = (select base from d2) + 2) = -9, 'unexcused absence uses the scoped rule points');
select t.ok(public.generate_attendance_absences((select base from d2), (select base from d2) + 2, '20000000-0000-4000-8000-000000000001') = 0, 'generating twice creates no duplicates');
select t.fails($$select public.generate_attendance_absences(current_date - 1, current_date)$$, 'INVALID_RANGE', 'today cannot be generated yet');
select t.logout();

-- Attendance: disputes and explicit recalculation.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000004', 'clock_out', ((select base from d2) + time '17:00') at time zone 'Africa/Cairo', 'admin-web', 'إغلاق جلسة مفتوحة');
select public.record_attendance('aaaaaaaa-0000-4000-8000-000000000004', 'clock_in', now() - interval '1 hour', 'admin-web', 'تسجيل يدوي للاختبار');
select t.logout();
create temp table disputed_event_fixture(id uuid);
grant select on disputed_event_fixture to public;
insert into disputed_event_fixture select id from public.attendance_events where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004' and event_type = 'clock_in' order by occurred_at desc limit 1;
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
create temp table dp(id uuid);
grant select on dp to public;
insert into dp select public.dispute_attendance((select id from disputed_event_fixture), 'كنت في مهمة خارجية بتكليف من المدير');
select t.fails($$select public.dispute_attendance((select id from disputed_event_fixture), 'اعتراض مكرر على نفس السجل')$$, 'DISPUTE_ALREADY_PENDING', 'one pending dispute per event');
select t.fails($$select public.decide_attendance_dispute((select id from dp), true, 2, 'قبول ذاتي')$$, 'FORBIDDEN', 'employee cannot decide own dispute');
select t.logout();
-- 0215 took attendance.dispute_decide away from the branch role as well: the office decides the dispute.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.fails($$select public.decide_attendance_dispute((select id from dp), true, null, 'تمت المراجعة')$$, 'FORBIDDEN', 'a branch account cannot decide a dispute (0215)');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails($$select public.decide_attendance_dispute((select id from dp), true, null, 'تمت المراجعة')$$, 'POINTS_DELTA_REQUIRED', 'accepting needs a points delta');
select public.decide_attendance_dispute((select id from dp), true, 2, 'تمت المراجعة وثبتت المهمة');
select t.logout();
select t.ok((select count(*) from public.attendance_events where corrects_event_id = (select id from disputed_event_fixture)) = 1, 'accepted dispute adds an append-only correction');
select t.ok((select status from public.attendance_disputes where id = (select id from dp)) = 'accepted', 'dispute marked accepted');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails($$select public.recalculate_attendance_period(current_date - 10, current_date - 1, 'x')$$, 'REASON_REQUIRED', 'recalculation needs a reason');
select t.ok((public.recalculate_attendance_period((select base from d2), (select base from d2) + 3, 'مراجعة بعد تعديل القواعد') ->> 'checked')::int >= 0, 'recalculation runs and reports');
select t.logout();

-- Reports are aggregated in the database and respect the caller's role.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.admin_attendance_report(current_date - 90, current_date)) >= 1, 'attendance report returns employees');
select t.ok((select count(*) from public.admin_expense_report(current_date - 90, current_date)) >= 0, 'expense report runs');
select t.fails($$select * from public.admin_attendance_report(current_date, current_date - 1)$$, 'INVALID_RANGE', 'report range validated');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.fails($$select * from public.admin_expense_report(current_date - 7, current_date)$$, 'FORBIDDEN', 'a branch account cannot read the expense report');
select t.ok((select count(*) from public.admin_attendance_report(current_date - 90, current_date)) <= 1, 'cashier only sees their own attendance');
select t.logout();

-- Sync resilience: failed branch events are listed for admins only.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.fails($$select * from public.admin_failed_outbox()$$, 'FORBIDDEN', 'cashier cannot list failed branch events');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.admin_failed_outbox()) >= 0, 'admin can list failed branch events');
select t.fails($$select public.retry_quarantined_outbox('99999999-0000-4000-8000-000000000009')$$, 'EVENT_NOT_FOUND', 'retry validates the event');
select t.logout();

-- Cash shifts: administrative close and review (permission matrix + separation of duties).
-- Use distinct Cairo calendar days regardless of the time the test runner starts.
select t.logout();
create temp table sh(open_id uuid, closed_id uuid);
grant select on sh to public;
insert into sh(open_id, closed_id) values (gen_random_uuid(), gen_random_uuid());
insert into public.cash_shifts(id, branch_id, device_id, cashier_id, opened_at, opening_cash_minor)
  values ((select open_id from sh), '20000000-0000-4000-8000-000000000001', 'TEST-POS-OPEN', 'aaaaaaaa-0000-4000-8000-000000000004', (date_trunc('day', now() at time zone 'Africa/Cairo') - interval '2 days' + interval '9 hours') at time zone 'Africa/Cairo', 100000);
insert into public.cash_shifts(id, branch_id, device_id, cashier_id, opened_at, closed_at, opening_cash_minor, expected_cash_minor, actual_cash_minor, variance_minor)
  values ((select closed_id from sh), '20000000-0000-4000-8000-000000000001', 'TEST-POS-CLOSED', 'aaaaaaaa-0000-4000-8000-000000000004', (date_trunc('day', now() at time zone 'Africa/Cairo') - interval '3 days' + interval '9 hours') at time zone 'Africa/Cairo',
    (date_trunc('day', now() at time zone 'Africa/Cairo') - interval '3 days' + interval '17 hours') at time zone 'Africa/Cairo', 100000, 250000, 249500, -500);
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.fails($$select public.force_close_cash_shift((select open_id from sh), 100000, 'محاولة من الكاشير')$$, 'FORBIDDEN', 'cashier cannot force-close a shift');
select t.fails($$select public.review_cash_shift((select closed_id from sh), 'مراجعة ذاتية')$$, 'CANNOT_REVIEW_OWN_SHIFT', 'a branch account cannot review its own shift');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails($$select public.force_close_cash_shift((select open_id from sh), 100000, 'x')$$, 'REASON_REQUIRED', 'force close needs a reason');
select t.fails($$select public.force_close_cash_shift((select open_id from sh), -5, 'سبب كافٍ للاختبار')$$, 'INVALID_AMOUNT', 'force close validates the amount');
create temp table fc(res jsonb);
grant select on fc to public;
insert into fc select public.force_close_cash_shift((select open_id from sh), 100000, 'الكاشير نسي إغلاق الوردية');
select t.ok(((select res from fc)->>'variance_minor')::bigint = ((select res from fc)->>'actual_cash_minor')::bigint - ((select res from fc)->>'expected_cash_minor')::bigint, 'force close computes variance = actual - expected');
select t.ok((select force_closed from public.cash_shifts where id = (select open_id from sh)), 'shift is marked as administratively closed');
select t.fails($$select public.force_close_cash_shift((select open_id from sh), 100000, 'إغلاق مرة ثانية')$$, 'SHIFT_ALREADY_CLOSED', 'a shift is closed once');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.fails($$select public.review_cash_shift((select closed_id from sh), null)$$, 'REASON_REQUIRED', 'a shift with variance needs a review note');
select public.review_cash_shift((select closed_id from sh), 'الفرق ناتج عن باقي فكة وتمت تسويته');
select t.fails($$select public.review_cash_shift((select closed_id from sh), 'مراجعة ثانية')$$, 'ALREADY_REVIEWED', 'a shift is reviewed once');
select t.logout();

-- Permission keys exist for every new sensitive action and sync conflict RPCs are admin-only.
select t.ok((select count(distinct permission) from public.role_permissions where permission in ('attendance.leave_decide','attendance.dispute_decide','attendance.generate_absences','attendance.recalculate','shifts.review','shifts.force_close','sync.retry_outbox','sync.resolve_conflicts','orders.manage','orders.verify_payment','customers.merge')) = 11, 'all 11 new permission keys are seeded in the matrix');
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.fails($$select * from public.admin_sync_conflicts()$$, 'FORBIDDEN', 'cashier cannot list sync conflicts');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.admin_sync_conflicts()) >= 0, 'admin can list sync conflicts');
select t.fails($$select public.resolve_sync_conflict('99999999-0000-4000-8000-000000000009', 'تم التصحيح')$$, 'CONFLICT_NOT_FOUND', 'resolve validates the conflict');
select t.logout();
