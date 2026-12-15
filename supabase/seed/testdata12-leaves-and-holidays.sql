do $$
declare
  c uuid := '10000000-0000-4000-8000-000000000001';
  cairo_branch uuid;
  tanta_branch uuid;
  emp1 uuid := 'd1000000-0000-4000-8000-000000000004';
  emp2 uuid := 'd1000000-0000-4000-8000-000000000005';
  emp3 uuid := 'd1000000-0000-4000-8000-000000000006';
  leave1 uuid; event1 uuid;
begin
  select branch_id into cairo_branch from profiles where id = emp1;
  select branch_id into tanta_branch from profiles where id = emp3;

  insert into attendance_leaves(company_id, branch_id, employee_id, kind, date_from, date_to, status, reason)
    values (c, cairo_branch, emp1, 'leave', current_date + 5, current_date + 7, 'pending',
            'TESTDATA-12 طلب إجازة سنوية — بيانات تجريبية')
    returning id into leave1;
  insert into attendance_leaves(company_id, branch_id, employee_id, kind, date_from, date_to, status, reason, decided_at, decision_reason)
    values (c, cairo_branch, emp2, 'leave', current_date - 10, current_date - 8, 'approved',
            'TESTDATA-12 إجازة مرضية — بيانات تجريبية', now() - interval '11 days', 'TESTDATA-12 موافقة تجريبية');
  insert into attendance_leaves(company_id, branch_id, employee_id, kind, date_from, date_to, start_time, end_time, status, reason, decided_at, decision_reason)
    values (c, tanta_branch, emp3, 'permission', current_date + 1, current_date + 1, '10:00', '12:00', 'rejected',
            'TESTDATA-12 إذن خروج ساعتين — بيانات تجريبية', now() - interval '1 day', 'TESTDATA-12 رفض تجريبي: ازدحام الوردية');

  -- An objection (dispute) about one recorded attendance event, not about the leave itself.
  select id into event1 from attendance_events where employee_id = emp1 order by occurred_at desc limit 1;
  if event1 is not null then
    insert into attendance_disputes(company_id, branch_id, event_id, employee_id, reason, status)
      values (c, cairo_branch, event1, emp1, 'TESTDATA-12 اعتراض على تسجيل الحضور — بيانات تجريبية', 'pending');
  end if;

  insert into attendance_holidays(company_id, branch_id, holiday_date, name)
    values (c, null, date '2026-01-07', 'عيد الميلاد المجيد — TESTDATA-12'),
           (c, null, date '2026-01-25', 'عيد الشرطة وثورة 25 يناير — TESTDATA-12');
end $$;
