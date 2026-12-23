-- 0271: a return is one document — the branch's hours, the branch's own invoice, the paid share, and the same
-- answer for the same request.
--
-- What happened, in plain words: 0235 rewrote post_sale_return from a base older than 0152, and in doing so it
-- dropped four guards that had been added on top of that base:
--   * 0156's branch working hours (OUTSIDE_BRANCH_HOURS) — a return could be rung outside the window the admin set;
--   * 0082/0156's branch ownership (FORBIDDEN_BRANCH) — a branch account could return another branch's invoice;
--   * 0078/0080's per-line refund and idempotency — 0235 refunded `sum(unit_price_minor)` of the variant times the
--     quantity, so a variant on two lines refunded more than was paid, and a repeated request with the same document
--     number was refused instead of answered with the return that already exists.
-- It also lost the return-window check inside the function (0190 still catches it with a trigger on public.returns,
-- but a database that has the sales_returns family writes there and the trigger never fires).
--
-- This migration is the union, not a choice: 0156's guards and refund arithmetic, plus what 0235 got right —
-- the sold-and-not-yet-returned check (RETURN_EXCEEDS_SOLD), the refund booked into the branch cashbox, the
-- console's own branch location, and support for both return table families on a database that has them.
--
-- Money rules, stated plainly:
--   * the refund is the share the customer actually paid for the returned units: the invoice's own line prices,
--     scaled by paid_minor / gross, taken from the front of the invoice lines, and capped by the money still paid;
--   * a refund with no active cashbox is refused (CASHBOX_NOT_CONFIGURED) rather than posted with the money
--     unrecorded — the same rule 0114 applies to a refund that arrives from the till;
--   * the same document number twice answers with the same return (a retry, a reload, a double click), and a number
--     that belongs to another return is refused with RETURN_DOCUMENT_NO_EXISTS.
--
-- The error codes stay the ones the live body answers with (SALE_NOT_FOUND, SALE_IS_VOID, SHIFT_REQUIRED,
-- RETURN_EXCEEDS_SOLD, VARIANT_NOT_ON_SALE, INVALID_QUANTITY), so nothing that reads them has to change.
--
-- Safe to run more than once: one create or replace, no table is altered, and the sales_returns family is only
-- touched when the database has it.

create or replace function public.post_sale_return(p_sale uuid, p_document_no text default null, p_reason text default null, p_lines jsonb default null)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  s public.sales%rowtype;
  c uuid := public.current_company_id();
  rid uuid;
  ln record;
  ln_sale record;
  sold int;
  returned int;
  refund bigint := 0;
  location_id uuid;
  v_doc text;
  v_box uuid;
  v_gross bigint;
  v_ratio numeric;
  v_taken int;
  v_avail int;
  v_use int;
  v_skip int;
  v_line_refund numeric;
  v_refund_line bigint;
  v_existing uuid;
  v_refunded bigint;
  v_paid_left bigint;
  v_has_sales_returns boolean := to_regclass('public.sales_returns') is not null
                             and to_regclass('public.sales_return_lines') is not null;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  -- The permission gate comes before the sale is read: otherwise a caller with no right to return anything could
  -- tell a real sale id from a fake one by the error he gets, and would lock a row he cannot touch.
  if not public.has_permission('sales.return') then raise exception 'FORBIDDEN'; end if;
  select * into s from public.sales where id = p_sale and company_id = c for update;
  if not found then raise exception 'SALE_NOT_FOUND'; end if;
  -- A voided invoice is not revenue and its goods are already back on the shelf.
  if s.status = 'void' then raise exception 'SALE_IS_VOID'; end if;
  -- The company's return window, which sits on the settings screen.
  if s.occurred_at < now() - make_interval(days => greatest(0, public.setting_number('returns.window_days', 14)::int)) then
    raise exception 'RETURN_WINDOW_EXPIRED';
  end if;
  -- A branch account returns its own branch's invoices; the office returns any. The role is read through coalesce
  -- because a signed-in account with no active profile has a null role, and `null not in (...)` is null, not true:
  -- without this the guard would let exactly the account it must stop through (0222's rule, test 74 checks it).
  if s.branch_id is distinct from (select branch_id from public.profiles where id = auth.uid())
     and coalesce(public.current_app_role()::text,'') not in ('super_admin','admin') then
    raise exception 'FORBIDDEN_BRANCH';
  end if;
  -- A refund takes money out of a drawer. The guard is the branch's own working window when the admin set one; a
  -- branch with no window keeps the older rule and needs an open shift, so nothing opens silently for a branch
  -- nobody configured. The clock is Cairo's, not the server's.
  if s.paid_minor > 0 then
    if exists (select 1 from public.branches b
                where b.id = s.branch_id and b.shift_start_time is not null and b.shift_end_time is not null) then
      if not exists (
        select 1 from public.branches b
        where b.id = s.branch_id
          and (case when b.shift_start_time <= b.shift_end_time
                    then (now() at time zone 'Africa/Cairo')::time between b.shift_start_time and b.shift_end_time
                    else ((now() at time zone 'Africa/Cairo')::time >= b.shift_start_time
                       or (now() at time zone 'Africa/Cairo')::time <= b.shift_end_time)
               end)
      ) then
        raise exception 'OUTSIDE_BRANCH_HOURS';
      end if;
    elsif not exists (select 1 from public.cash_shifts cs
                       where cs.branch_id = s.branch_id and cs.closed_at is null) then
      raise exception 'SHIFT_REQUIRED';
    end if;
  end if;
  -- The same request sent twice must not post a second return: the number the caller minted identifies the request.
  if nullif(btrim(coalesce(p_document_no,'')),'') is not null then
    select r.id into v_existing from public.returns r
     where r.branch_id = s.branch_id and r.document_no = upper(btrim(p_document_no));
    if v_existing is not null then
      if exists (select 1 from public.returns r where r.id = v_existing and r.original_sale_id = p_sale) then
        return v_existing;
      end if;
      raise exception 'RETURN_DOCUMENT_NO_EXISTS';
    end if;
    if v_has_sales_returns then
      execute 'select sr.id from public.sales_returns sr where sr.branch_id = $1 and sr.document_no = $2'
        into v_existing using s.branch_id, upper(btrim(p_document_no));
      if v_existing is not null then
        execute 'select count(*) from public.sales_returns sr where sr.id = $1 and sr.sale_id = $2'
          into v_use using v_existing, p_sale;
        if v_use > 0 then return v_existing; end if;
        raise exception 'RETURN_DOCUMENT_NO_EXISTS';
      end if;
    end if;
  end if;
  v_doc := coalesce(nullif(upper(btrim(coalesce(p_document_no,''))),''), public.next_document_no('RETURN'));
  location_id := public.console_branch_location(s.branch_id);
  if location_id is null then raise exception 'BRANCH_LOCATION_MISSING'; end if;
  if v_has_sales_returns then
    execute 'insert into public.sales_returns(company_id, sale_id, branch_id, document_no, reason, created_by)
             values ($1,$2,$3,$4,$5,$6) returning id'
      into rid using c, s.id, s.branch_id, v_doc, coalesce(p_reason,''), auth.uid();
  else
    insert into public.returns(original_sale_id, branch_id, document_no, reason)
    values (s.id, s.branch_id, v_doc, coalesce(p_reason,''))
    returning id into rid;
  end if;
  -- Money already paid back on this sale, and what is left of the money the customer actually handed over.
  select coalesce(sum(rl.refund_minor),0) into v_refunded
    from public.return_lines rl join public.returns r on r.id = rl.return_id
   where r.original_sale_id = p_sale;
  v_paid_left := greatest(s.paid_minor - v_refunded, 0);
  select coalesce(sum(l.quantity * l.unit_price_minor),0) into v_gross
    from public.sale_lines l where l.sale_id = p_sale;
  -- Never more than the line's own value: a sale that collected more than its lines (a tip, a rounding) must not
  -- turn that extra into a refund for goods coming back.
  v_ratio := case when v_gross > 0 then least(1::numeric, s.paid_minor::numeric / v_gross) else 1 end;
  for ln in select (x->>'variantId')::uuid variant_id, (x->>'quantity')::int quantity
              from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) x loop
    if ln.variant_id is null or ln.quantity is null or ln.quantity < 1 then
      raise exception 'INVALID_QUANTITY';
    end if;
    select coalesce(sum(quantity),0) into sold
      from public.sale_lines where sale_id = p_sale and variant_id = ln.variant_id;
    if sold = 0 then raise exception 'VARIANT_NOT_ON_SALE'; end if;
    -- Units already returned, from whichever return table family this database has.
    select coalesce(sum(rq.quantity),0) into returned
      from public.returned_qty_for_sale(p_sale) rq where rq.variant_id = ln.variant_id;
    if returned + ln.quantity > sold then raise exception 'RETURN_EXCEEDS_SOLD'; end if;
    -- Units are taken from the sale's own lines in order, so a variant sold twice on one invoice at two prices
    -- refunds each unit at the price of the line it came from. `returned` units are already consumed from the front.
    v_taken := 0;
    v_line_refund := 0::numeric;
    v_skip := returned;
    for ln_sale in select l.id, l.quantity, l.unit_price_minor from public.sale_lines l
                   where l.sale_id = p_sale and l.variant_id = ln.variant_id order by l.id loop
      exit when v_taken >= ln.quantity;
      v_avail := greatest(ln_sale.quantity - least(v_skip, ln_sale.quantity), 0);
      v_skip := greatest(v_skip - ln_sale.quantity, 0);
      v_use := least(v_avail, ln.quantity - v_taken);
      if v_use > 0 then
        v_line_refund := v_line_refund + (v_use::numeric * ln_sale.unit_price_minor);
        v_taken := v_taken + v_use;
      end if;
    end loop;
    if v_taken < ln.quantity then raise exception 'RETURN_EXCEEDS_SOLD'; end if;
    -- Never more than what is left of the collected money on this sale.
    v_refund_line := least(round(v_line_refund * v_ratio)::bigint, v_paid_left);
    v_paid_left := v_paid_left - v_refund_line;
    refund := refund + v_refund_line;
    if v_has_sales_returns then
      execute 'insert into public.sales_return_lines(return_id, variant_id, quantity) values ($1,$2,$3)'
        using rid, ln.variant_id, ln.quantity;
    else
      insert into public.return_lines(return_id, variant_id, quantity, refund_minor)
      values (rid, ln.variant_id, ln.quantity, v_refund_line);
    end if;
    insert into public.stock_movements(company_id, location_id, variant_id, kind, quantity_delta,
        reference_type, reference_id, reason)
    values (c, location_id, ln.variant_id, 'return_in', ln.quantity,
            case when v_has_sales_returns then 'sales_return' else 'return' end, rid, p_reason);
  end loop;
  -- The money left the till with the customer, so the cashbox has to show it. A refund with no active cashbox is
  -- refused rather than posted with the money unrecorded.
  if refund > 0 then
    select cb.id into v_box from public.cashboxes cb
     where cb.company_id = c and cb.branch_id = s.branch_id and cb.active
     order by cb.name limit 1;
    if v_box is null then raise exception 'CASHBOX_NOT_CONFIGURED'; end if;
    insert into public.cashbox_movements(cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason)
    values (v_box, 'refund', refund,
            case when v_has_sales_returns then 'sales_return' else 'return' end,
            rid, auth.uid(), 'استرداد مرتجع ' || v_doc);
  end if;
  insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, after_data)
  values (c, auth.uid(), s.branch_id, 'sale.returned', 'return', rid::text,
          jsonb_build_object('saleId', p_sale, 'refundMinor', refund, 'reason', p_reason));
  return rid;
end $function$;

-- ---- the drawer is the branch's, not the device's ----
--
-- 0147 made a branch's day one shift: opened once, closed once, and the row carries the device that opened it. Both
-- closes still summed cash sales with `device_id = the shift's device` while summing every cashbox movement of the
-- branch. On a branch with a second till, the money that till took was in the drawer and not in the expected figure,
-- so the close reported a variance equal to it — a false difference the office would chase and could not explain.
--
-- The cash side now matches the movement side: the whole branch's cash sales inside the shift's window, whichever
-- device rang them. Nothing else in either function changes.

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
   where s.branch_id=sh.branch_id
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
   where sa.branch_id = s.branch_id and sa.occurred_at >= s.opened_at and sp.method = 'cash';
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

-- ---- two settings the migrations removed are no longer written back ----
--
-- 0125 took attendance.auto_payroll_deduction off the settings screen (it toggles payroll this system does not have)
-- and 0129 took store.reservation_minutes off (the real control is inventory_policy.hold_mode/hold_minutes, and a
-- second switch for one thing is worse than none). Both deletions were undone for every company seeded afterwards:
-- seed_company_governance still listed both keys, so a new company — or a re-run of the demo seed — got two switches
-- that change nothing back on the screen. Nothing in the console, the till or the API reads either key.
--
-- The seeder stops writing them and the rows that came back are removed. The other nine definitions are untouched.

delete from public.setting_definitions
 where key in ('attendance.auto_payroll_deduction', 'store.reservation_minutes');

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
    (p_company, 'pos.max_discount_percent', 'الحد الأقصى لخصم الكاشير %', 'number', 0, 100, '10'),
    (p_company, 'pos.offline_max_quantity', 'الحد الأقصى للكمية المباعة دون اتصال لكل صنف', 'number', 0, 1000, '5'),
    (p_company, 'returns.window_days', 'مدة الاسترجاع بالأيام', 'number', 0, 365, '14'),
    (p_company, 'returns.max_reprints', 'عدد مرات إعادة طباعة الفاتورة', 'number', 0, 20, '3'),
    (p_company, 'stock.low_threshold', 'حد التنبيه للمخزون المنخفض', 'number', 0, 1000, '3'),
    (p_company, 'customers.cashier_sees_full_phone', 'إظهار رقم العميل كاملًا للكاشير', 'boolean', null, null, 'false')
  on conflict do nothing;

  insert into public.feature_flags(company_id, key, enabled, config) values
    (p_company, 'pos', true, '{}'), (p_company, 'inventory', true, '{}'), (p_company, 'transfers', true, '{}'),
    (p_company, 'attendance', true, '{}'), (p_company, 'online_store', true, '{}'), (p_company, 'coupons', false, '{}'),
    (p_company, 'loyalty', false, '{}'), (p_company, 'gift_cards', false, '{}'), (p_company, 'credit_sales', false, '{}'),
    (p_company, 'eta_connector', false, '{}'), (p_company, 'stock_policy', true, '{}')
  on conflict do nothing;
end $function$;

-- ---- a held return answers about the invoice it was asked about ----
--
-- post_unmatched_return treated a document number that already existed as "this request, again" without asking which
-- invoice it belonged to. A cashier who reused a number for a second invoice got the first return back and was told it
-- worked: the return he meant was never written, and nothing on the screen disagreed. The number is now checked
-- against the invoice, and a number that belongs to another invoice is refused with RETURN_DOCUMENT_NO_EXISTS — the
-- same answer post_sale_return gives for a sale.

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
  -- A document number identifies one request, and the answer has to be about the same invoice: handing back a return
  -- that belongs to a different invoice would tell the caller "posted" for a return nobody wrote. post_sale_return
  -- checks the sale the same way; this checks the invoice number.
  select id into v_existing from public.returns where branch_id = p_branch and document_no = v_doc;
  if v_existing is not null then
    if exists (select 1 from public.returns r where r.id = v_existing and r.original_invoice_no = v_invoice) then
      return v_existing;
    end if;
    raise exception 'RETURN_DOCUMENT_NO_EXISTS';
  end if;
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

-- ---- a held return can be written at all ----
--
-- 0190 moved the return window into a trigger on public.returns, and the trigger reads the sale to find the date. A
-- held return (0120) has no sale — that is the point of it — so the trigger raised RETURN_SALE_NOT_FOUND on every
-- insert. post_unmatched_return, link_unmatched_returns, expire_held_returns and the dashboard counters built on them
-- were all unreachable: the counter could take a return on paper and the cloud could never record it. No test posted a
-- held return, so nothing noticed.
--
-- The window still applies to every return that has a sale; a held one is judged when it is written, and matched to its
-- sale later by link_unmatched_returns.

CREATE OR REPLACE FUNCTION public.returns_respect_the_window()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_at timestamptz; v_company uuid;
begin
  -- A held return (0120) has no sale yet: it is written against the invoice number on the paper and matched later by
  -- link_unmatched_returns. There is no date to judge, so the window cannot be applied here — and refusing the insert
  -- outright made the whole held-return path unreachable: every attempt raised RETURN_SALE_NOT_FOUND, so the return
  -- the counter had already taken could never be recorded on the cloud.
  if new.original_sale_id is null then return new; end if;
  select s.occurred_at, s.company_id into v_at, v_company from public.sales s where s.id = new.original_sale_id;
  if v_at is null then raise exception 'RETURN_SALE_NOT_FOUND'; end if;
  if v_at < coalesce(new.created_at, now()) - make_interval(days => public.return_window_days(v_company)) then
    raise exception 'RETURN_WINDOW_EXPIRED';
  end if;
  return new;
end $function$;

revoke all on function public.returns_respect_the_window() from public, anon, authenticated;

revoke all on function public.post_sale_return(uuid,text,text,jsonb) from public, anon;
grant execute on function public.post_sale_return(uuid,text,text,jsonb) to authenticated;

-- ---- a void's refund goes to a drawer that is open ----

-- void_sale_core picked the drawer by name with no active filter, so a void's cash refund landed in whichever
-- cashbox sorted first - including one the shop had stopped using. Measured on the full schema: a branch with an
-- active «الخزينة الرئيسية» and a stopped «A - درج قديم متوقف», a 5,000 cash invoice, void_sale_core -> the refund
-- was written to the stopped drawer, the live drawer read 5,000 high and a closed drawer showed the refund, with no
-- error anywhere. Every other refund path (returns, 0114/0228) already requires an active drawer and refuses with
-- CASHBOX_NOT_CONFIGURED when the branch has none.

create or replace function public.void_sale_core(p_company uuid, p_branch uuid, p_sale uuid, p_reason text, p_actor uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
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
     where cbx.branch_id = s.branch_id and cbx.company_id = p_company and cbx.active
     order by cbx.name limit 1;
    if cb is null then raise exception 'CASHBOX_NOT_CONFIGURED'; end if;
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

-- ---- online money lands in a drawer that is open ----

-- The destination is chosen once in online_payment_settings and a drawer is retired later. The movement was written
-- to whatever box the setting named, active or not, so an online order's money could land in a stopped drawer while
-- the live one read low by the order.

create or replace function public.record_online_payment_movement(p_order uuid, p_kind text)
returns void language plpgsql security definer set search_path to 'public' as $$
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
  -- The destination is chosen once, and a drawer is retired later. Money must not land in a drawer the shop has
  -- stopped using: the live drawer would read low by the order and a closed one would show the collection.
  if not exists (select 1 from public.cashboxes cb where cb.id = cfg.cashbox_id and cb.company_id = o.company_id and cb.active) then
    raise exception 'CASHBOX_NOT_ACTIVE';
  end if;
  -- One movement per order per kind, so a repeated payment update cannot double the money.
  if exists(select 1 from public.cashbox_movements where reference_type = 'online_order' and reference_id = p_order and kind = p_kind) then return; end if;
  insert into public.cashbox_movements(cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason)
  values(cfg.cashbox_id, p_kind, o.total_minor, 'online_order', p_order, auth.uid(),
    case p_kind when 'income' then 'تحصيل طلب أونلاين ' else 'استرداد طلب أونلاين ' end || coalesce(o.order_no, ''));
end $$;

-- And the screen that chooses the destination refuses a stopped drawer while turning it on.

create or replace function public.set_online_payment_destination(p_cashbox uuid, p_enabled boolean, p_note text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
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
  -- Turning the destination on with a drawer that has been stopped would point the money at a closed box, so the
  -- screen refuses it and names the reason. Turning it off with the old box still named is fine.
  if p_enabled and p_cashbox is not null
     and not exists(select 1 from public.cashboxes where id = p_cashbox and company_id = company and active) then
    raise exception 'CASHBOX_NOT_ACTIVE';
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
end $$;

-- ---- a diagnostic is a reader too ----

-- stock_balances_diff (0101) and stock_rollup_diff are security definer and were granted to authenticated with no
-- company filter, so any signed-in user read every company's locations, variants and on-hand. Measured: a signed-in
-- admin of one company called stock_balances_diff with a single difference written for another company, and the one
-- row it returned was that other company's. Nothing in apps/, supabase/tests/ or scripts/ calls either function, so
-- the grant is withdrawn as well: the filter keeps the query honest if the grant ever comes back, and the grant
-- keeps a person from reaching it at all.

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
   where (s.location_id is null or b.location_id is null
      or s.on_hand is distinct from b.on_hand
      or s.reserved is distinct from b.reserved
      or s.available_quantity is distinct from b.available_quantity)
     -- A diagnostic is still a reader: a signed-in person sees their own company's differences, and only the
     -- server key (no account) sees every company.
     and (auth.uid() is null or coalesce(s.company_id, b.company_id) = public.current_company_id())
$function$;

CREATE OR REPLACE FUNCTION public.stock_rollup_diff()
 RETURNS TABLE(location_id uuid, variant_id uuid, rollup_on_hand bigint, view_on_hand bigint, kind text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(r.location_id, b.location_id), coalesce(r.variant_id, b.variant_id), r.on_hand, b.on_hand,
         case when r.location_id is null then 'missing_from_rollup' when b.location_id is null then 'extra_in_rollup' else 'different' end
    from public.stock_rollup r
    full join (select company_id, location_id, variant_id, sum(quantity_delta) as on_hand
                 from public.stock_movements group by company_id, location_id, variant_id) b
      on b.location_id = r.location_id and b.variant_id = r.variant_id
   where (r.location_id is null or b.location_id is null or r.on_hand is distinct from b.on_hand)
     and (auth.uid() is null or coalesce(r.company_id, b.company_id) = public.current_company_id())
$function$;

revoke all on function public.stock_balances_diff() from public, anon, authenticated;
revoke all on function public.stock_rollup_diff() from public, anon, authenticated;
grant execute on function public.stock_balances_diff() to service_role;
grant execute on function public.stock_rollup_diff() to service_role;

-- ---- a maintenance job is not a screen ----

-- expire_permission_grants sweeps every company's approved grants that have passed their date. It is security definer
-- and was granted to authenticated, so any signed-in person could fire a company-wide write. Nothing in the tree calls
-- it except a test that runs as the database owner, so the grant goes to the server key only.

revoke all on function public.expire_permission_grants() from public, anon, authenticated;
grant execute on function public.expire_permission_grants() to service_role;
