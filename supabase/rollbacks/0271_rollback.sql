-- Rollback for 0271: put back the post_sale_return body the database had before it (0235's).
--
-- Rolling back re-opens what 0271 closed: a return outside the branch's hours, a return against another branch's
-- invoice, a refund larger than the paid share when a variant sits on two lines, and a refused retry. Only use it
-- to get the console working again if 0271 itself is the problem, and write the replacement straight after.
-- The return, corrected: it refuses more than was sold and not yet returned, puts the stock on the
-- branch's console location, and books the money back to the cashbox. The console calls this RPC.
create or replace function public.post_sale_return(p_sale uuid, p_document_no text default null, p_reason text default null, p_lines jsonb default null)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  s public.sales;
  c uuid := public.current_company_id();
  doc text := nullif(btrim(coalesce(p_document_no, '')), '');
  ret_id uuid;
  line jsonb;
  line_variant uuid;
  line_qty integer;
  sold_qty integer;
  already_qty integer;
  unit_minor bigint;
  ratio numeric := 1;
  line_refund bigint;
  total_refund bigint := 0;
  loc uuid;
  cb uuid;
  has_sales_returns boolean := to_regclass('public.sales_returns') is not null
                           and to_regclass('public.sales_return_lines') is not null;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if not public.has_permission('sales.return') then raise exception 'FORBIDDEN'; end if;

  select * into s from public.sales where id = p_sale and company_id = c for update;
  if not found then raise exception 'SALE_NOT_FOUND'; end if;
  if s.status = 'void' then raise exception 'SALE_IS_VOID'; end if;
  if not exists (select 1 from public.cash_shifts where branch_id = s.branch_id and closed_at is null) then
    raise exception 'SHIFT_REQUIRED';
  end if;
  if s.subtotal_minor > 0 then
    ratio := s.paid_minor::numeric / s.subtotal_minor::numeric;
  end if;

  for line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    line_variant := (line ->> 'variantId')::uuid;
    line_qty := coalesce((line ->> 'quantity')::integer, 0);
    if line_qty <= 0 then raise exception 'INVALID_QUANTITY'; end if;

    select coalesce(sum(sl.quantity), 0) into sold_qty
      from public.sale_lines sl where sl.sale_id = s.id and sl.variant_id = line_variant;
    if sold_qty = 0 then raise exception 'VARIANT_NOT_ON_SALE'; end if;

    select coalesce(sum(rq.quantity), 0) into already_qty
      from public.returned_qty_for_sale(s.id) rq where rq.variant_id = line_variant;

    if already_qty + line_qty > sold_qty then
      raise exception 'RETURN_EXCEEDS_SOLD';
    end if;
  end loop;

  if doc is null then
    doc := 'RET-' || to_char(now(), 'YYMMDD-HH24MISS');
  end if;

  if has_sales_returns then
    execute 'insert into public.sales_returns(company_id, sale_id, branch_id, document_no, reason, created_by)
             values ($1,$2,$3,$4,$5,$6) returning id'
      into ret_id using c, s.id, s.branch_id, doc, p_reason, auth.uid();
  else
    insert into public.returns(original_sale_id, branch_id, document_no, reason)
    values (s.id, s.branch_id, doc, coalesce(p_reason, ''))
    returning id into ret_id;
  end if;

  loc := public.console_branch_location(s.branch_id);
  if loc is null then
    select l.id into loc from public.locations l where l.branch_id = s.branch_id order by l.id limit 1;
  end if;

  for line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    line_variant := (line ->> 'variantId')::uuid;
    line_qty := (line ->> 'quantity')::integer;

    select coalesce(sum(sl.unit_price_minor), 0) into unit_minor
      from public.sale_lines sl where sl.sale_id = s.id and sl.variant_id = line_variant;
    line_refund := round(unit_minor * ratio) * line_qty;
    total_refund := total_refund + line_refund;

    if has_sales_returns then
      execute 'insert into public.sales_return_lines(return_id, variant_id, quantity) values ($1,$2,$3)'
        using ret_id, line_variant, line_qty;
    else
      insert into public.return_lines(return_id, variant_id, quantity, refund_minor)
      values (ret_id, line_variant, line_qty, line_refund);
    end if;

    if loc is not null then
      insert into public.stock_movements(company_id, location_id, variant_id, kind, quantity_delta,
          reference_type, reference_id, reason)
      values (c, loc, line_variant, 'return_in', line_qty, 'sales_return', ret_id,
              coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'return'));
    end if;
  end loop;

  if total_refund > 0 then
    select cbx.id into cb from public.cashboxes cbx
     where cbx.branch_id = s.branch_id and cbx.company_id = c
     order by cbx.name limit 1;
    if cb is not null then
      insert into public.cashbox_movements(cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason, created_at)
      values (cb, 'refund', total_refund, 'sales_return', ret_id, auth.uid(),
              coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'return refund'), now());
    end if;
  end if;

  return ret_id;
end $function$;

revoke all on function public.post_sale_return(uuid,text,text,jsonb) from public, anon;
grant execute on function public.post_sale_return(uuid,text,text,jsonb) to authenticated;

-- ---- and put the two closes back on the device filter ----

CREATE OR REPLACE FUNCTION public.close_cash_shift(p_shift uuid, p_actual_cash_minor bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare sh public.cash_shifts%rowtype; expected bigint; variance bigint; closed_at_ts timestamptz := now();
  cash_sales bigint; cash_out bigint; cash_in bigint;
begin
  select cs.* into sh from public.cash_shifts cs join public.branches b on b.id=cs.branch_id
   where cs.id=p_shift and b.company_id=public.current_company_id() for update;
  if not found or (sh.cashier_id<>auth.uid() and coalesce(public.current_app_role()::text,'') not in ('super_admin','admin','branch')) then raise exception 'FORBIDDEN'; end if;
  if sh.closed_at is not null then raise exception 'SHIFT_ALREADY_CLOSED'; end if;
  select coalesce(sum(sp.amount_minor),0) into cash_sales
    from public.sale_payments sp
    join public.sales s on s.id=sp.sale_id
   where s.branch_id=sh.branch_id and s.device_id=sh.device_id
     and s.occurred_at >= sh.opened_at and s.occurred_at <= closed_at_ts and sp.method='cash';
  -- money that left the drawer during the shift: refunds and expenses recorded on the branch's cashboxes
  select coalesce(sum(m.amount_minor),0) into cash_out
    from public.cashbox_movements m
    join public.cashboxes cb on cb.id=m.cashbox_id
   where cb.branch_id=sh.branch_id and m.kind in ('refund','expense','transfer_out')
     and m.created_at >= sh.opened_at and m.created_at <= closed_at_ts;
  -- Money that came INTO the drawer during the shift: a top-up from the safe, or cash income booked on the branch.
  select coalesce(sum(m.amount_minor),0) into cash_in
    from public.cashbox_movements m
    join public.cashboxes cb on cb.id=m.cashbox_id
   where cb.branch_id=sh.branch_id and m.kind in ('income','transfer_in')
     and m.created_at >= sh.opened_at and m.created_at <= closed_at_ts;
  expected := sh.opening_cash_minor + cash_sales + cash_in - cash_out;
  variance := p_actual_cash_minor - expected;
  update public.cash_shifts
     set closed_at=closed_at_ts, actual_cash_minor=p_actual_cash_minor,
         expected_cash_minor=expected, variance_minor=variance
   where id=p_shift;
  return variance;
end $function$;

CREATE OR REPLACE FUNCTION public.force_close_cash_shift(p_shift uuid, p_actual_cash_minor bigint, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.cash_shifts%rowtype; cash_in bigint; refunds bigint; expected bigint; variance bigint;
begin
  if public.current_app_role() is null or not public.has_permission('shifts.force_close') then raise exception 'FORBIDDEN'; end if;
  if p_actual_cash_minor is null or p_actual_cash_minor < 0 then raise exception 'INVALID_AMOUNT'; end if;
  if coalesce(length(trim(p_reason)), 0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  select cs.* into s from public.cash_shifts cs join public.branches b on b.id = cs.branch_id where cs.id = p_shift and b.company_id = public.current_company_id() for update of cs;
  if not found then raise exception 'SHIFT_NOT_FOUND'; end if;
  if s.closed_at is not null then raise exception 'SHIFT_ALREADY_CLOSED'; end if;
  select coalesce(sum(sp.amount_minor), 0) into cash_in from public.sale_payments sp join public.sales sa on sa.id = sp.sale_id
   where sa.branch_id = s.branch_id and sa.device_id = s.device_id and sa.occurred_at >= s.opened_at and sp.method = 'cash';
  select coalesce(sum(rl.refund_minor), 0) into refunds from public.returns rt join public.return_lines rl on rl.return_id = rt.id
   where rt.branch_id = s.branch_id and rt.created_at >= s.opened_at;
  expected := s.opening_cash_minor + cash_in - refunds;
  variance := p_actual_cash_minor - expected;
  update public.cash_shifts set closed_at = now(), expected_cash_minor = expected, actual_cash_minor = p_actual_cash_minor, variance_minor = variance, force_closed = true, force_closed_by = auth.uid() where id = p_shift;
  perform public.write_audit('cash_shift.force_closed', 'cash_shift', p_shift::text, jsonb_build_object('closed_at', null), jsonb_build_object('expected_cash_minor', expected, 'actual_cash_minor', p_actual_cash_minor, 'variance_minor', variance, 'reason', trim(p_reason)), s.branch_id);
  perform public.emit_notification(public.current_company_id(), 'shift.force_closed', case when variance <> 0 then 'warning' else 'info' end, 'إغلاق إداري لوردية', 'فرق الخزينة: ' || (variance / 100.0)::numeric(12,2) || ' ج.م — ' || left(trim(p_reason), 100),
    array['admin','accountant'], s.branch_id, null, 'cash_shift', p_shift::text, 'shifts', 'shift-force:' || p_shift::text);
  return jsonb_build_object('expected_cash_minor', expected, 'actual_cash_minor', p_actual_cash_minor, 'variance_minor', variance);
end $function$;

revoke all on function public.close_cash_shift(uuid,bigint) from public, anon;
grant execute on function public.close_cash_shift(uuid,bigint) to authenticated;
revoke all on function public.force_close_cash_shift(uuid,bigint,text) from public, anon;
grant execute on function public.force_close_cash_shift(uuid,bigint,text) to authenticated;

-- ---- and put the two dead settings back in the seeder ----
--
-- Rolling back restores the seeder exactly as the database has it today, including the two setting definitions 0125 and
-- 0129 removed. The rows the migration deleted are not re-created here: run seed_company_governance for a company to
-- get them back, which is what a rollback of this file is asking for.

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
      continue when r::text = 'branch_manager';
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

-- ---- and put the held-return path back as it is today ----

CREATE OR REPLACE FUNCTION public.post_unmatched_return(p_branch uuid, p_invoice_no text, p_document_no text, p_reason text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c uuid := public.current_company_id();
  v_invoice text := nullif(upper(btrim(coalesce(p_invoice_no,''))),'');
  v_doc text := coalesce(nullif(upper(btrim(coalesce(p_document_no,''))),''), public.next_document_no('RETURN'));
  loc uuid; rid uuid; ln jsonb; v_variant uuid; v_qty int; v_existing uuid;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if coalesce(public.current_app_role()::text,'') not in ('super_admin','admin','branch','cashier') then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = c and active) then
    raise exception 'INVALID_BRANCH';
  end if;
  if coalesce(public.current_app_role()::text,'') = 'branch' and not public.can_access_branch(p_branch) then
    raise exception 'FORBIDDEN_BRANCH';
  end if;
  if v_invoice is null then raise exception 'INVOICE_NO_REQUIRED'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'INVALID_LINES';
  end if;
  select id into v_existing from public.returns where branch_id = p_branch and document_no = v_doc;
  if v_existing is not null then return v_existing; end if;
  -- If the sale is here after all, this is an ordinary return and the caller should use the matched path.
  select id into v_existing from public.sales where company_id = c and branch_id = p_branch and invoice_no = v_invoice;
  if v_existing is not null then
    raise exception 'SALE_IS_PRESENT';
  end if;
  loc := public.console_branch_location(p_branch);
  if loc is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
  insert into public.returns (original_sale_id, original_invoice_no, branch_id, document_no, reason)
  values (null, v_invoice, p_branch, v_doc, coalesce(nullif(btrim(coalesce(p_reason,'')),''), 'مرتجع بانتظار الفاتورة ' || v_invoice))
  returning id into rid;
  for ln in select * from jsonb_array_elements(p_lines) loop
    v_variant := nullif(ln->>'variantId','')::uuid;
    v_qty := (ln->>'quantity')::int;
    if v_variant is null or v_qty is null or v_qty < 1 then raise exception 'INVALID_LINES'; end if;
    insert into public.return_lines (return_id, variant_id, quantity, refund_minor)
    values (rid, v_variant, v_qty, coalesce((ln->>'refundMinor')::bigint, 0));
    insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
        reference_type, reference_id, created_at, reason)
    values (c, loc, v_variant, 'return_in', v_qty, 'return', rid, now(), 'مرتجع بانتظار الفاتورة ' || v_invoice);
  end loop;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, p_branch, auth.uid(), 'return.unmatched', 'return', rid::text,
    jsonb_build_object('invoiceNo', v_invoice, 'documentNo', v_doc, 'lines', p_lines));
  return rid;
end $function$;

-- ---- and put the window trigger back as it is today ----

CREATE OR REPLACE FUNCTION public.returns_respect_the_window()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_at timestamptz; v_company uuid;
begin
  select s.occurred_at, s.company_id into v_at, v_company from public.sales s where s.id = new.original_sale_id;
  if v_at is null then raise exception 'RETURN_SALE_NOT_FOUND'; end if;
  if v_at < coalesce(new.created_at, now()) - make_interval(days => public.return_window_days(v_company)) then
    raise exception 'RETURN_WINDOW_EXPIRED';
  end if;
  return new;
end $function$;

revoke all on function public.returns_respect_the_window() from public, anon, authenticated;

-- ---- and void_sale_core back as it is today ----

CREATE OR REPLACE FUNCTION public.void_sale_core(p_company uuid, p_branch uuid, p_sale uuid, p_reason text, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.sales%rowtype;
  loc uuid;
  cash_minor bigint := 0;
  refunded_minor bigint := 0;
  net_cash bigint := 0;
  cb uuid;
  v_reason text;
begin
  select * into s from public.sales where id = p_sale and company_id = p_company for update;
  if not found then raise exception 'SALE_NOT_FOUND'; end if;
  if p_branch is not null and s.branch_id <> p_branch then raise exception 'SALE_NOT_IN_BRANCH'; end if;
  if s.status = 'void' then
    return jsonb_build_object('applied', false, 'reason', 'already_void', 'sale', s.id, 'invoiceNo', s.invoice_no);
  end if;

  v_reason := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'إلغاء فاتورة ' || s.invoice_no);
  update public.sales set status = 'void' where id = s.id;

  loc := public.console_branch_location(s.branch_id);
  if loc is null then
    select l.id into loc from public.locations l where l.branch_id = s.branch_id order by l.id limit 1;
  end if;

  if loc is not null then
    insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
        reference_type, reference_id, device_id, created_at, reason)
    select p_company, loc, net.variant_id, 'sale_void', net.quantity, 'sale', s.id, s.device_id, now(), v_reason
      from (
        select sl.variant_id,
               sum(sl.quantity) - coalesce(sum(rq.quantity), 0) as quantity
          from public.sale_lines sl
          left join public.returned_qty_for_sale(s.id) rq on rq.variant_id = sl.variant_id
         where sl.sale_id = s.id and sl.variant_id is not null
         group by sl.variant_id
      ) net
     where net.quantity > 0;
  end if;

  select coalesce(sum(amount_minor), 0) into cash_minor
    from public.sale_payments where sale_id = s.id and method = 'cash';

  -- A return books its refund against the return document (reference_type 'return' or 'sales_return'), never
  -- against the sale, so looking only at reference_type = 'sale' saw zero and the void refunded the whole
  -- invoice on top of what the customer had already been handed back.
  select coalesce(sum(m.amount_minor), 0) into refunded_minor
    from public.cashbox_movements m
   where m.kind = 'refund'
     and ((m.reference_type = 'sale' and m.reference_id = s.id)
       or (m.reference_type in ('return', 'sales_return')
           and m.reference_id in (select r.id from public.returns r where r.original_sale_id = s.id)));

  net_cash := greatest(cash_minor - refunded_minor, 0);

  if net_cash > 0 then
    select cbx.id into cb from public.cashboxes cbx
     where cbx.branch_id = s.branch_id and cbx.company_id = p_company
     order by cbx.name limit 1;
    if cb is not null then
      insert into public.cashbox_movements (cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason, created_at)
      values (cb, 'refund', net_cash, 'sale', s.id, p_actor, v_reason, now());
    end if;
  end if;

  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (p_company, s.branch_id, p_actor, 'sale.voided', 'sale', s.id::text,
    jsonb_build_object('invoiceNo', s.invoice_no, 'totalMinor', s.total_minor,
                       'cashPaidMinor', cash_minor, 'cashAlreadyRefundedMinor', refunded_minor,
                       'cashRefundMinor', net_cash, 'reason', v_reason, 'stockLocation', loc));

  return jsonb_build_object('applied', true, 'sale', s.id, 'invoiceNo', s.invoice_no,
                            'cashPaidMinor', cash_minor, 'cashAlreadyRefundedMinor', refunded_minor,
                            'cashRefundMinor', net_cash, 'stockLocation', loc);
end $function$;


-- ---- and record_online_payment_movement back as it is today ----

CREATE OR REPLACE FUNCTION public.record_online_payment_movement(p_order uuid, p_kind text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.online_orders%rowtype; cfg public.online_payment_settings%rowtype;
begin
  if p_kind not in ('income','refund') then raise exception 'INVALID_ONLINE_PAYMENT_KIND'; end if;
  select * into o from public.online_orders where id = p_order;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  -- A signed-in account acts for one company and needs the payment permission. The server key has no account and is
  -- gated by the key itself, exactly as set_order_payment_status treats it.
  if auth.uid() is not null then
    if o.company_id is distinct from public.current_company_id() then raise exception 'ORDER_NOT_FOUND'; end if;
    if coalesce(public.current_app_role()::text, '') = '' or not public.has_permission('orders.verify_payment') then
      raise exception 'FORBIDDEN';
    end if;
  end if;
  select * into cfg from public.online_payment_settings where company_id = o.company_id;
  -- No destination chosen yet: record nothing rather than invent a cashbox.
  if not found or not cfg.enabled or cfg.cashbox_id is null then return; end if;
  -- One movement per order per kind, so a repeated payment update cannot double the money.
  if exists(select 1 from public.cashbox_movements where reference_type = 'online_order' and reference_id = p_order and kind = p_kind) then return; end if;
  insert into public.cashbox_movements(cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason)
  values(cfg.cashbox_id, p_kind, o.total_minor, 'online_order', p_order, auth.uid(),
    case p_kind when 'income' then 'تحصيل طلب أونلاين ' else 'استرداد طلب أونلاين ' end || coalesce(o.order_no, ''));
end $function$;


-- ---- and set_online_payment_destination back as it is today ----

CREATE OR REPLACE FUNCTION public.set_online_payment_destination(p_cashbox uuid, p_enabled boolean, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare company uuid; before_row public.online_payment_settings%rowtype;
begin
  company := public.current_company_id();
  if company is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin') or not public.has_permission('settings.manage') then
    raise exception 'FORBIDDEN';
  end if;
  -- A destination that is on must name a cashbox this company owns; an empty destination is a real choice.
  if p_enabled and p_cashbox is null then raise exception 'CASHBOX_REQUIRED'; end if;
  if p_cashbox is not null and not exists(select 1 from public.cashboxes where id = p_cashbox and company_id = company) then
    raise exception 'CASHBOX_NOT_FOUND';
  end if;
  select * into before_row from public.online_payment_settings where company_id = company;
  insert into public.online_payment_settings(company_id, cashbox_id, enabled, note)
  values (company, p_cashbox, coalesce(p_enabled, false), nullif(trim(coalesce(p_note, '')), ''))
  on conflict (company_id) do update set
    cashbox_id = excluded.cashbox_id,
    enabled = excluded.enabled,
    note = excluded.note,
    updated_at = now();
  perform public.write_audit('online_payment.destination_changed', 'online_payment_settings', company::text,
    case when before_row.company_id is null then null else to_jsonb(before_row) end,
    jsonb_build_object('cashbox_id', p_cashbox, 'enabled', p_enabled, 'note', p_note));
end $function$;

-- ---- and the two diagnostics back as they are today, with their grant ----

CREATE OR REPLACE FUNCTION public.stock_balances_diff()
 RETURNS TABLE(location_id uuid, variant_id uuid, rollup_on_hand bigint, view_on_hand bigint, rollup_available bigint, view_available bigint, kind text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(s.location_id, b.location_id), coalesce(s.variant_id, b.variant_id),
         s.on_hand, b.on_hand, s.available_quantity, b.available_quantity,
         case when s.location_id is null then 'missing_from_rollup' when b.location_id is null then 'extra_in_rollup' else 'different' end
    from public.stock_balances s
    full join public.inventory_balances b
      on b.location_id = s.location_id and b.variant_id = s.variant_id
   where s.location_id is null or b.location_id is null
      or s.on_hand is distinct from b.on_hand
      or s.reserved is distinct from b.reserved
      or s.available_quantity is distinct from b.available_quantity
$function$;

revoke all on function public.stock_balances_diff() from public, anon;
grant execute on function public.stock_balances_diff() to authenticated;

CREATE OR REPLACE FUNCTION public.stock_rollup_diff()
 RETURNS TABLE(location_id uuid, variant_id uuid, rollup_on_hand bigint, view_on_hand bigint, kind text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(r.location_id, b.location_id), coalesce(r.variant_id, b.variant_id), r.on_hand, b.on_hand,
         case when r.location_id is null then 'missing_from_rollup' when b.location_id is null then 'extra_in_rollup' else 'different' end
    from public.stock_rollup r
    full join (select location_id, variant_id, sum(quantity_delta) as on_hand
                 from public.stock_movements group by location_id, variant_id) b
      on b.location_id = r.location_id and b.variant_id = r.variant_id
   where r.location_id is null or b.location_id is null or r.on_hand is distinct from b.on_hand
$function$;

revoke all on function public.stock_rollup_diff() from public, anon;
grant execute on function public.stock_rollup_diff() to authenticated;
-- ---- and the maintenance job open to a signed-in person again ----

revoke all on function public.expire_permission_grants() from public, anon;
grant execute on function public.expire_permission_grants() to authenticated;
