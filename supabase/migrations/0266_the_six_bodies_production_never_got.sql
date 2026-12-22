-- 0266: the six functions where production is older than the tree.
--
-- Found by a literal diff of every function in schema public on production against the clean build of 0001..0265:
-- 235 of 242 matched exactly, seven did not, and one of those (replica_ack) differed only in a comment.
--
--   1. request_permission      live was 0021's body: the caller chose its own scope, so a branch account could ask for
--                              a company-wide grant. 0170 derives the scope from the role instead. Done first.
--   2. next_document_no        live was 0109's body: PURCHASE and SUP kept separate counters, so one word minted a
--                              number the other had already printed, and the skip loop could not see a delivery that
--                              already carried the number. 0236 keys the counter by prefix and looks at
--                              purchase_receipts and supplier_returns too.
--   3. apply_stock_received    live was the first cut of 0250. A receipt written before the shelf existed has no
--   4. console_post_delivery   location_id, so a resend died on the unique index instead of answering "duplicate".
--                              Both take 0250's body here.
--   5. seed_company_governance live's seeder predates 0161 and gives a company created on production no
--                              attendance.leave_decide, attendance.dispute_decide or attendance.generate_absences.
--   6. refuse_stock_transfer   live was 0213's body: a draft could be declined by the branch that asked for it. 0214
--                              keeps a draft with the side that wrote it and checks the role before the status.
--
-- Bodies are the tree's, verbatim, so a later literal diff answers zero. Privileges are not touched here: CREATE OR
-- REPLACE keeps the ACL it finds, which matters because 0246 deliberately revoked execute from authenticated on
-- next_document_no and seed_company_governance, so the old files' own grant/revoke lines are left out.
--
-- Proves its own result: each function must carry the marker its migration introduced.

create or replace function public.request_permission(p_permission text, p_scope text, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare gid uuid; derived_scope text;
begin
  if public.current_company_id() is null or coalesce(length(trim(p_reason)),0) < 8 then raise exception 'INVALID_PERMISSION_REQUEST'; end if;
  if public.current_app_role() is null or public.current_app_role() = 'cashier' then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.sensitive_actions where company_id = public.current_company_id() and action_key = p_permission)
     and p_permission <> 'settings.change' then
    raise exception 'UNKNOWN_SENSITIVE_ACTION';
  end if;
  derived_scope := case when public.current_app_role() = 'branch' then 'branch' else 'company' end;
  if exists (select 1 from public.permission_grants where company_id = public.current_company_id() and requested_by = auth.uid()
             and permission = p_permission and status in ('pending','approved') and (expires_at is null or expires_at > now())) then
    raise exception 'REQUEST_ALREADY_OPEN';
  end if;
  insert into public.permission_grants(company_id, permission, scope, requested_by, status, remaining_uses, reason)
  values (public.current_company_id(), p_permission, derived_scope, auth.uid(), 'pending', 1, trim(p_reason)) returning id into gid;
  perform public.write_audit('permission.requested', 'permission_grant', gid::text, null, jsonb_build_object('permission', p_permission, 'scope', derived_scope, 'reason', trim(p_reason)));
  return gid;
end $$;

create or replace function public.next_document_no(p_kind text)
returns text language plpgsql security definer set search_path=public as $$
declare
  c uuid := public.current_company_id();
  k text := upper(trim(coalesce(p_kind,'')));
  v_prefix text;
  v_value bigint;
  v_doc text;
begin
  if c is null then raise exception 'NO_COMPANY'; end if;
  -- The prefix is what makes a number unique, so the counter is keyed by the prefix and not by the word.
  if k = 'PURCHASE' then k := 'SUP'; end if;
  v_prefix := case k
    when 'INTAKE' then 'IN'
    when 'TRANSFER' then 'TR'
    when 'ADJUSTMENT' then 'ADJ'
    when 'RETURN' then 'RT'
    when 'SUP' then 'SUP'
    else null end;
  if v_prefix is null then raise exception 'INVALID_DOCUMENT_KIND'; end if;

  insert into public.document_counters(company_id, kind, next_value)
  values (c, k, 2)
  on conflict (company_id, kind) do update
    set next_value = public.document_counters.next_value + 1, updated_at = now()
  returning next_value - 1 into v_value;

  v_doc := v_prefix || '-' || lpad(v_value::text, 5, '0');
  while exists (select 1 from public.stock_intakes where company_id = c and document_no = v_doc)
     or exists (select 1 from public.transfers where company_id = c and document_no = v_doc)
     or exists (select 1 from public.stock_adjustments where company_id = c and document_no = v_doc)
     or exists (select 1 from public.returns r join public.branches b on b.id = r.branch_id
                where b.company_id = c and r.document_no = v_doc)
     or exists (select 1 from public.purchase_receipts where company_id = c and document_no = v_doc)
     or exists (select 1 from public.supplier_returns where company_id = c and document_no = v_doc)
  loop
    update public.document_counters set next_value = next_value + 1, updated_at = now()
      where company_id = c and kind = k returning next_value - 1 into v_value;
    v_doc := v_prefix || '-' || lpad(v_value::text, 5, '0');
  end loop;
  return v_doc;
end $$;

create or replace function public.apply_stock_received(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_receipt uuid := nullif(p_payload->>'receiptId','')::uuid;
  v_doc text := btrim(coalesce(p_payload->>'documentNo',''));
  v_supplier_name text := nullif(btrim(coalesce(p_payload->>'supplier','')),'');
  v_place uuid := nullif(p_payload->>'locationId','')::uuid;
  v_supplier uuid; v_id uuid; v_total bigint := 0; line jsonb;
  v_variant uuid; v_qty int; v_unit bigint; v_on_hand int; v_cost_before bigint; v_cost_after bigint;
begin
  if v_receipt is null then raise exception 'INVALID_RECEIPT_ID'; end if;
  if v_doc = '' then raise exception 'INVALID_DOCUMENT_NUMBER'; end if;
  if jsonb_typeof(p_payload->'lines') <> 'array' or jsonb_array_length(p_payload->'lines') < 1 then raise exception 'INVALID_LINES'; end if;
  -- A receipt written before this migration has no location_id: for a branch receipt that means "the branch's own
  -- shelf", so the same key still answers "already recorded" instead of dying on the unique index.
  if exists (select 1 from public.purchase_receipts
              where receipt_id = v_receipt
                and branch_id is not distinct from p_branch
                and (location_id is not distinct from v_place or (location_id is null and p_branch is not null))) then
    return jsonb_build_object('applied', false, 'reason', 'duplicate');
  end if;
  if v_supplier_name is not null then
    insert into public.suppliers (company_id, name) values (p_company, v_supplier_name)
    on conflict (company_id, name) do update set updated_at = now()
    returning id into v_supplier;
  end if;
  insert into public.purchase_receipts (company_id, branch_id, location_id, receipt_id, document_no, supplier_id, supplier_name,
      occurred_at, cashier_name, cashier_id, device_id)
  values (p_company, p_branch, v_place, v_receipt, v_doc, v_supplier, v_supplier_name,
      coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), p_payload->>'cashierName',
      nullif(p_payload->>'cashierId','')::uuid, p_device)
  returning id into v_id;
  for line in select * from jsonb_array_elements(p_payload->'lines') loop
    v_variant := nullif(line->>'variantId','')::uuid;
    v_qty := (line->>'quantity')::int;
    v_unit := (line->>'unitCostMinor')::bigint;
    if v_qty is null or v_qty < 1 or v_qty > 100000 then raise exception 'INVALID_QUANTITY'; end if;
    if v_unit is null or v_unit < 0 then raise exception 'INVALID_UNIT_COST'; end if;
    if not exists (select 1 from public.variants v join public.models m on m.id = v.model_id
                    where v.id = v_variant and m.company_id = p_company) then raise exception 'INVALID_VARIANT'; end if;
    v_on_hand := public.on_hand_at(p_location, v_variant);
    if p_branch is not null then
      select cost_minor into v_cost_before from public.variant_costs where branch_id = p_branch and variant_id = v_variant;
    end if;
    v_cost_after := public.weighted_cost_after(v_on_hand, v_cost_before, v_qty, v_unit);
    insert into public.purchase_receipt_lines (receipt_id, variant_id, sku, quantity, unit_cost_minor,
        cost_before_minor, cost_after_minor, till_cost_after_minor, on_hand_before, on_hand_after)
    values (v_id, v_variant, line->>'sku', v_qty, v_unit, v_cost_before, v_cost_after,
        nullif(line->>'costAfter','')::bigint, v_on_hand, v_on_hand + v_qty);
    insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
        reference_type, reference_id, device_id, created_at, reason)
    values (p_company, p_location, v_variant, 'purchase', v_qty, 'purchase_receipt', v_id, p_device,
        coalesce(nullif(p_payload->>'occurredAt','')::timestamptz, now()), 'توريد ' || v_doc);
    if p_branch is not null then
      insert into public.variant_costs (company_id, branch_id, variant_id, cost_minor)
      values (p_company, p_branch, v_variant, v_cost_after)
      on conflict (branch_id, variant_id) do update set cost_minor = excluded.cost_minor, updated_at = now();
    end if;
    v_total := v_total + v_qty::bigint * v_unit;
  end loop;
  update public.purchase_receipts set total_cost_minor = v_total where id = v_id;
  insert into public.audit_logs (company_id, branch_id, action, entity, entity_id, after_data)
  values (p_company, p_branch, 'stock.received', 'purchase_receipt', v_id::text,
    jsonb_build_object('documentNo', v_doc, 'supplier', v_supplier_name, 'totalCostMinor', v_total,
                       'cashierName', p_payload->>'cashierName'));
  return jsonb_build_object('applied', true, 'receipt', v_id, 'totalCostMinor', v_total);
end $$;

create or replace function public.console_post_delivery(
  p_branch uuid, p_document_no text, p_supplier text, p_occurred_at timestamptz, p_lines jsonb,
  p_reason text default null, p_client_key uuid default null, p_location uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  c uuid := public.current_company_id();
  loc uuid; v_branch uuid; doc text; res jsonb; rid uuid; v_key uuid := coalesce(p_client_key, gen_random_uuid());
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper') or not public.has_permission('stock.intake') then
    raise exception 'FORBIDDEN';
  end if;
  if p_location is not null then
    select l.id, l.branch_id into loc, v_branch
      from public.locations l
     where l.id = p_location and l.company_id = c and l.active;
    if loc is null then raise exception 'INVALID_LOCATION'; end if;
  else
    v_branch := p_branch;
    if not exists (select 1 from public.branches where id = v_branch and company_id = c and active) then raise exception 'INVALID_BRANCH'; end if;
    loc := public.console_branch_location(v_branch);
    if loc is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 then raise exception 'INVALID_LINES'; end if;
  -- The same key twice is the same document: answer with the one that exists instead of writing a second.
  -- Older receipts carry no location_id; for a branch receipt that is the branch's shelf, so a resend of a document
  -- booked before this migration is recognised as the same document rather than failing on the unique index.
  if exists (select 1 from public.purchase_receipts
              where receipt_id = v_key and branch_id is not distinct from v_branch
                and (location_id is not distinct from loc or (location_id is null and v_branch is not null))) then
    select id, document_no into rid, doc from public.purchase_receipts
     where receipt_id = v_key and branch_id is not distinct from v_branch
       and (location_id is not distinct from loc or (location_id is null and v_branch is not null));
    return jsonb_build_object('applied', false, 'reason', 'duplicate', 'receipt', rid, 'documentNo', doc);
  end if;
  doc := coalesce(nullif(btrim(coalesce(p_document_no,'')),''), public.next_document_no('SUP'));
  -- A document number already used in this branch (or on this shelf) is a refusal a person can read, not a unique-index message.
  if exists (select 1 from public.purchase_receipts
              where document_no = doc and branch_id is not distinct from v_branch
                and (location_id is not distinct from loc or (location_id is null and v_branch is not null))) then
    raise exception 'DUPLICATE_DOCUMENT_NUMBER';
  end if;
  res := public.apply_stock_received(c, v_branch, loc, null, jsonb_build_object(
    'receiptId', v_key, 'documentNo', doc, 'supplier', p_supplier, 'locationId', loc,
    'lines', p_lines, 'occurredAt', coalesce(p_occurred_at, now()), 'cashierName', null, 'cashierId', null));
  rid := (res->>'receipt')::uuid;
  update public.purchase_receipts set source = 'console' where id = rid;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, v_branch, auth.uid(), 'stock.received.console', 'purchase_receipt', rid::text,
    jsonb_build_object('documentNo', doc, 'supplier', p_supplier, 'lines', p_lines, 'reason', p_reason, 'clientKey', v_key, 'location', loc));
  return res || jsonb_build_object('documentNo', doc);
end $$;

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

create or replace function public.refuse_stock_transfer(p_transfer uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare t public.transfers%rowtype;
begin
  select * into t from public.transfers where id = p_transfer and company_id = public.current_company_id() for update;
  if not found then raise exception 'TRANSFER_NOT_FOUND'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper','branch','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if t.status not in ('draft','approved','preparing') then raise exception 'INVALID_TRANSFER_STATE'; end if;
  -- Nobody outside the transfer may cancel it: the branch asked may decline, the sender may withdraw.
  if not (public.on_my_stock_side(t.from_location) or public.on_my_stock_side(t.to_location)) then raise exception 'FORBIDDEN'; end if;
  if t.status = 'draft' and not public.on_my_stock_side(t.from_location) then raise exception 'ONLY_THE_SENDER_CAN_DECLINE_A_DRAFT'; end if;
  update public.transfers set status = 'cancelled' where id = p_transfer;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(t.company_id,auth.uid(),'transfer.refused','transfer',p_transfer::text,
    jsonb_build_object('status',t.status),jsonb_build_object('status','cancelled','reason',coalesce(p_reason,'')));
end $$;

do $$
declare bad text[];
begin
  select coalesce(array_agg(p.proname order by p.proname), '{}') into bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and (
     (p.proname = 'request_permission' and position('derived_scope' in p.prosrc) = 0)
     or (p.proname = 'next_document_no' and position('purchase_receipts' in p.prosrc) = 0)
     or (p.proname = 'apply_stock_received' and position('location_id is null and p_branch is not null' in p.prosrc) = 0)
     or (p.proname = 'console_post_delivery' and position('location_id is null and v_branch is not null' in p.prosrc) = 0)
     or (p.proname = 'seed_company_governance' and position('attendance.leave_decide' in p.prosrc) = 0)
     or (p.proname = 'refuse_stock_transfer' and position('ONLY_THE_SENDER_CAN_DECLINE_A_DRAFT' in p.prosrc) = 0)
   );
  if cardinality(bad) > 0 then raise exception 'FUNCTION_BODY_STILL_OLD: %', array_to_string(bad, ', '); end if;
end $$;
