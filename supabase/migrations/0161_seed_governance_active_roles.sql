-- The legacy enum label stays for compatibility, but migration 0146 prohibits storing it.
-- Keep existing governance defaults and grants while making the seeder safe to call again.
CREATE OR REPLACE FUNCTION public.seed_company_governance(p_company uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.app_role; perm text; rec record;
begin
  for rec in select * from (values
    ('catalog.manage','super_admin,admin,stock_keeper'),
    ('stock.intake','super_admin,admin,stock_keeper'),
    ('stock.adjust','super_admin,admin,stock_keeper'),
    ('stock.transfer','super_admin,admin,stock_keeper,branch'),
    ('sales.view','super_admin,admin,branch,accountant'),
    ('sales.return','super_admin,admin,branch,cashier'),
    ('customers.manage','super_admin,admin,branch,cashier'),
    ('customers.export','super_admin'),
    ('attendance.manage','super_admin,admin,branch'),
    -- 0252 gives a branch these three on a database that already exists; the seeder has to give a company created
    -- later the same keys, or the two paths disagree.
    ('attendance.leave_decide','super_admin,admin,branch'),
    ('attendance.dispute_decide','super_admin,admin,branch'),
    ('attendance.generate_absences','super_admin,admin,branch'),
    ('attendance.view_all','super_admin,admin,accountant'),
    ('finance.manage','super_admin,admin,accountant'),
    ('reports.view','super_admin,admin,branch,accountant'),
    ('staff.manage','super_admin,admin'),
    ('settings.manage','super_admin,admin'),
    ('storefront.manage','super_admin,admin'),
    ('devices.manage','super_admin,admin'),
    ('orders.manage','super_admin,admin,branch'),
    ('audit.view','super_admin,admin,accountant')
  ) as t(permission, roles)
  loop
    foreach r in array enum_range(null::public.app_role) loop
      continue when r::text in ('branch_manager','cashier','accountant');
      insert into public.role_permissions(company_id, role, permission, allowed)
      values (p_company, r, rec.permission, r::text = any(string_to_array(rec.roles, ',')))
      on conflict do nothing;
    end loop;
  end loop;

  insert into public.sensitive_actions(company_id, action_key, level, description) values
    (p_company, 'inventory.policy_change', 'grant_required', 'تغيير وضع مخزون المتجر الإلكتروني'),
    (p_company, 'code.template.structure', 'grant_required', 'تغيير بنية قالب الأكواد بعد وجود أكواد مستخدمة'),
    (p_company, 'roles.manage', 'super_admin', 'تعديل مصفوفة الأدوار والصلاحيات'),
    (p_company, 'staff.admin_manage', 'super_admin', 'إضافة مدير نظام أو تغيير صلاحياته'),
    (p_company, 'device.register', 'grant_required', 'تسجيل جهاز فرع جديد'),
    (p_company, 'attendance.edit_closed_month', 'grant_required', 'تعديل الحضور بعد إغلاق الشهر'),
    (p_company, 'invoice.template_change', 'grant_required', 'تغيير قالب الفاتورة والحقول الضريبية'),
    (p_company, 'price.change_large', 'grant_required', 'تغيير سعر أو خصم فوق الحد المسموح'),
    (p_company, 'record.delete', 'super_admin', 'حذف أي سجل أو تعديل فاتورة مرحّلة'),
    (p_company, 'backup.restore', 'super_admin', 'استعادة نسخة احتياطية'),
    (p_company, 'settings.attendance.accumulation', 'grant_required', 'تغيير طريقة تجميع نقاط الحضور'),
    (p_company, 'settings.pos.max_discount_percent', 'grant_required', 'تغيير الحد الأقصى لخصم الكاشير'),
    (p_company, 'settings.returns.window_days', 'grant_required', 'تغيير مدة الاسترجاع')
  on conflict do nothing;

  insert into public.setting_definitions(company_id, key, label, value_type, min_value, max_value, default_value) values
    (p_company, 'attendance.accumulation', 'تجميع نقاط الحضور (monthly أو cumulative)', 'text', null, null, '"monthly"'),
    (p_company, 'attendance.warning_threshold', 'حد النقاط الذي يظهر عنده تنبيه', 'number', -100, 0, '-4'),
    (p_company, 'attendance.report_threshold', 'حد النقاط الذي يُرفع عنده تقرير للإدارة', 'number', -100, 0, '-8'),
    (p_company, 'attendance.auto_payroll_deduction', 'خصم تلقائي من الراتب (غير مفعل افتراضيًا)', 'boolean', null, null, 'false'),
    (p_company, 'pos.max_discount_percent', 'الحد الأقصى لخصم الكاشير %', 'number', 0, 100, '10'),
    (p_company, 'pos.offline_max_quantity', 'الحد الأقصى للكمية المباعة دون اتصال لكل صنف', 'number', 0, 1000, '5'),
    (p_company, 'returns.window_days', 'مدة الاسترجاع بالأيام', 'number', 0, 365, '14'),
    (p_company, 'returns.max_reprints', 'عدد مرات إعادة طباعة الفاتورة', 'number', 0, 20, '3'),
    (p_company, 'stock.low_threshold', 'حد التنبيه للمخزون المنخفض', 'number', 0, 1000, '3'),
    (p_company, 'store.reservation_minutes', 'مدة حجز طلب المتجر بالدقائق', 'number', 5, 10080, '120'),
    (p_company, 'customers.cashier_sees_full_phone', 'إظهار رقم العميل كاملًا للكاشير', 'boolean', null, null, 'false')
  on conflict do nothing;

  insert into public.feature_flags(company_id, key, enabled, config) values
    (p_company, 'pos', true, '{}'), (p_company, 'inventory', true, '{}'), (p_company, 'transfers', true, '{}'),
    (p_company, 'attendance', true, '{}'), (p_company, 'online_store', true, '{}'), (p_company, 'coupons', false, '{}'),
    (p_company, 'loyalty', false, '{}'), (p_company, 'gift_cards', false, '{}'), (p_company, 'credit_sales', false, '{}'),
    (p_company, 'eta_connector', false, '{}'), (p_company, 'stock_policy', true, '{}')
  on conflict do nothing;
end $function$;
