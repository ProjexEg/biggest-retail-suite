-- 110: a day at the counter and on the shelf - the console's own write paths, end to end.
--
-- The screens are thin: each button calls one function, and the rules live there. This file walks the day the way the
-- console does it - a model is created, stock enters at the warehouse, a transfer is approved, dispatched and
-- received, the till opens its drawer, an invoice is posted, a piece comes back, the drawer closes short and is
-- reviewed, and an expense is voided - and reads the shelf and the books after each step.
select t.logout();
insert into public.code_value_aliases(template_id, value_key, value_code, label, active, used)
  select id, 'color', '01', 'أسود', true, false from public.code_templates
   where company_id='10000000-0000-4000-8000-000000000001' and active
   on conflict (template_id, value_key, value_code) do nothing;

select t.login('aaaaaaaa-0000-4000-8000-000000000001');  -- super admin

create temp table m1 as select public.create_model_with_variants('QA-M1', 'موديل اختبار ١', 12000, 'وصف اختباري', null,
  '[{"sku":"QA-M1-BLK-M","size":"M","colorCode":"01","colorName":"أسود","templateVersion":1},
    {"sku":"QA-M1-BLK-L","size":"L","colorCode":"01","colorName":"أسود","templateVersion":1}]'::jsonb) as res;
grant select on m1 to public;
select t.ok((select (res->>'modelId')::uuid is not null from m1), 'create_model_with_variants returns the new model id');

create temp table mv as select (res->>'modelId')::uuid as model_id from m1;
grant select on mv to public;
create temp table v1 as select id from public.variants where model_id = (select model_id from mv) and size = 'M';
grant select on v1 to public;
select t.ok((select count(*) from v1) = 1, 'the model came with its first variant');
select t.ok((select count(*) from public.variants where model_id = (select model_id from mv)) = 2, 'both variants were created');

select t.ok(public.set_variant_price((select id from v1), 13500) is not null, 'set_variant_price answers');
select t.ok((select price_minor from public.variants where id = (select id from v1)) = 13500, 'the variant price is stored');
select t.ok(public.set_size_prices((select model_id from mv), array['M','L'], 14000) >= 1, 'set_size_prices touches the sizes');
select t.ok(public.set_model_discount((select model_id from mv), 10) is not null, 'set_model_discount answers');
select t.ok((select count(*) from public.search_model_ids('موديل اختبار')) >= 1, 'search_model_ids finds the model by its Arabic name');

select t.ok(public.post_stock_intake('30000000-0000-4000-8000-000000000001', 'QA-IN-1',
  jsonb_build_array(jsonb_build_object('variantId', (select id from v1), 'quantity', 10)), 'استلام اختباري') is not null,
  'post_stock_intake answers at the main warehouse');
select t.ok(public.on_hand_at('30000000-0000-4000-8000-000000000001', (select id from v1)) = 10, 'the warehouse reads ten after the intake');
select t.ok(public.post_stock_adjustment('30000000-0000-4000-8000-000000000001', 'QA-ADJ-1', 'جرد اختباري',
  jsonb_build_array(jsonb_build_object('variantId', (select id from v1), 'quantityDelta', -2))) is not null, 'post_stock_adjustment answers');
select t.ok(public.on_hand_at('30000000-0000-4000-8000-000000000001', (select id from v1)) = 8, 'the warehouse reads eight after the adjustment');
select t.ok(public.console_post_count('20000000-0000-4000-8000-000000000001', 'جرد كامل',
  jsonb_build_array(jsonb_build_object('variantId', (select id from v1), 'counted', 7)), '11111111-1111-4111-8111-111111111111') is not null,
  'console_post_count answers');
select t.ok((select count(*) from public.branch_availability((select id from v1))) >= 1, 'branch_availability answers for the variant');
select t.logout();

insert into public.locations(id, company_id, branch_id, name, kind, active)
  values ('30000000-0000-4000-8000-0000000000aa', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'مخزن الفرع الثاني', 'branch', true)
  on conflict (id) do nothing;
insert into public.models(id, company_id, code, name) values ('00000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-000000000001','QA-T1','موديل تحويل') on conflict do nothing;
insert into public.variants(id, model_id, company_id, sku, template_version, size, color_code, color_name)
  values ('00000000-0000-4000-8000-0000000000b2','00000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-000000000001','QA-T1-M',1,'M','BLK','أسود') on conflict do nothing;

select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select public.post_stock_intake('30000000-0000-4000-8000-000000000001','QA-IN-T1', jsonb_build_array(jsonb_build_object('variantId','00000000-0000-4000-8000-0000000000b2','quantity',10)), 'تحضير تحويل');
select t.ok(public.on_hand_at('30000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-0000000000b2') = 10, 'the warehouse holds ten');

create temp table tr1 as select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-0000000000aa','QA-TR-1',
  jsonb_build_array(jsonb_build_object('variantId','00000000-0000-4000-8000-0000000000b2','quantity',4))) as id;
grant select on tr1 to public;
select t.ok((select id is not null from tr1), 'create_stock_transfer answers with an id');
select t.ok(public.approve_stock_transfer((select id from tr1)) is not null, 'approve_stock_transfer answers');
select t.ok(public.dispatch_stock_transfer((select id from tr1)) is not null, 'dispatch_stock_transfer answers');
select t.ok(public.on_hand_at('30000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-0000000000b2') = 6, 'the warehouse loses four on dispatch');
select t.ok(public.receive_stock_transfer((select id from tr1), jsonb_build_array(jsonb_build_object('variantId','00000000-0000-4000-8000-0000000000b2','quantity',4))) is not null, 'receive_stock_transfer answers');
select t.ok(public.on_hand_at('30000000-0000-4000-8000-0000000000aa','00000000-0000-4000-8000-0000000000b2') = 4, 'the receiving branch gains four');

create temp table tr2 as select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-0000000000aa','QA-TR-2',
  jsonb_build_array(jsonb_build_object('variantId','00000000-0000-4000-8000-0000000000b2','quantity',2))) as id;
grant select on tr2 to public;
select t.ok(public.refuse_stock_transfer((select id from tr2), 'مش محتاجينه') is not null, 'refuse_stock_transfer answers');
select t.ok(public.on_hand_at('30000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-0000000000b2') = 6, 'a refused transfer leaves the warehouse untouched');
select t.logout();

insert into public.models(id, company_id, code, name) values ('00000000-0000-4000-8000-0000000000d1','10000000-0000-4000-8000-000000000001','QA-S1','موديل بيع') on conflict do nothing;
insert into public.variants(id, model_id, company_id, sku, template_version, size, color_code, color_name)
  values ('00000000-0000-4000-8000-0000000000d2','00000000-0000-4000-8000-0000000000d1','10000000-0000-4000-8000-000000000001','QA-S1-M',1,'M','BLK','أسود') on conflict do nothing;
insert into public.sales(id, company_id, branch_id, device_id, invoice_no, subtotal_minor, discount_minor, tax_minor, total_minor, paid_minor, status, occurred_at)
  values ('00000000-0000-4000-8000-0000000000d3','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','QA-DEV-4','QA-INV-4',10000,0,0,10000,10000,'posted', now()) on conflict do nothing;
insert into public.sale_lines(sale_id, variant_id, quantity, unit_price_minor, discount_minor)
  values ('00000000-0000-4000-8000-0000000000d3','00000000-0000-4000-8000-0000000000d2',2,5000,0) on conflict do nothing;
-- The customer paid in cash: the drawer expects this ten thousand, less the five the return hands back.
insert into public.sale_payments(sale_id, method, amount_minor)
  values ('00000000-0000-4000-8000-0000000000d3','cash',10000) on conflict do nothing;
insert into public.stock_movements(company_id, location_id, variant_id, kind, quantity_delta, reference_type, reference_id, reason)
  values ('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-0000000000d2','sale',-2,'sale','00000000-0000-4000-8000-0000000000d3','بيع اختباري') on conflict do nothing;

select t.login('aaaaaaaa-0000-4000-8000-000000000004');
create temp table sh4 as select public.console_open_cash_shift('20000000-0000-4000-8000-000000000001', 0, 'aaaaaaaa-0000-4000-8000-000000000004', 'QA-DEV-4') as id;
grant select on sh4 to public;
select t.ok((select id is not null from sh4), 'the till opens a drawer before it returns anything');

select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.sales where id='00000000-0000-4000-8000-0000000000d3') = 1, 'the admin reads the posted invoice');
select t.ok((select total_minor from public.sales where id='00000000-0000-4000-8000-0000000000d3') = 10000, 'the invoice keeps its total');
select t.ok((select count(*) from public.admin_product_sales(current_date - 30, current_date, null)) >= 0, 'admin_product_sales answers');

create temp table r4 as select public.post_sale_return('00000000-0000-4000-8000-0000000000d3','QA-RET-4','مقاس مش مناسب',
  '[{"variantId":"00000000-0000-4000-8000-0000000000d2","quantity":1}]'::jsonb) as id;
grant select on r4 to public;
select t.ok((select id is not null from r4), 'post_sale_return answers');
select t.ok((select count(*) from public.returns where id = (select id from r4)) = 1, 'the return is recorded');
select t.ok((select count(*) from public.return_lines where return_id = (select id from r4)) = 1, 'the return carries its line');
select t.ok((select count(*) from public.stock_movements where reference_type='return' and reference_id = (select id from r4)) >= 1, 'the return moved the shelf itself');
select t.ok((select count(*) from public.stock_movements where reference_type='return' and reference_id = (select id from r4) and quantity_delta = 1) = 1, 'the returned piece walked back onto the shelf by one');
select t.ok(public.void_sale('00000000-0000-4000-8000-0000000000d3') is not null, 'void_sale answers on a posted invoice');
select t.ok((select status from public.sales where id='00000000-0000-4000-8000-0000000000d3') <> 'posted', 'a voided invoice leaves the posted state');
select t.logout();

insert into public.locations(id, company_id, branch_id, name, kind, active)
  values ('30000000-0000-4000-8000-0000000000ff','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','المخزن الرئيسي','main_warehouse',true)
  on conflict (id) do nothing;
insert into public.models(id, company_id, code, name) values ('00000000-0000-4000-8000-0000000000c1','10000000-0000-4000-8000-000000000001','QA-C1','موديل كاش') on conflict do nothing;
insert into public.variants(id, model_id, company_id, sku, template_version, size, color_code, color_name)
  values ('00000000-0000-4000-8000-0000000000c2','00000000-0000-4000-8000-0000000000c1','10000000-0000-4000-8000-000000000001','QA-C1-M',1,'M','BLK','أسود') on conflict do nothing;

select t.login('aaaaaaaa-0000-4000-8000-000000000004');  -- till at branch 1
-- The drawer this file closes is the one the till opened earlier in the day: a branch has one shift a day.
create temp table sh1 as select id from public.cash_shifts where branch_id='20000000-0000-4000-8000-000000000001' and closed_at is null limit 1;
grant select on sh1 to public;
select t.ok((select count(*) from sh1) = 1, 'the branch has its one open drawer');
select t.ok((select closed_at is null from public.cash_shifts where id = (select id from sh1)), 'the drawer is open before it is closed');

-- The invoice the till posted earlier in this file is the drawer's takings: 5,000 in cash.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');  -- admin closes and reviews
select t.ok(public.close_cash_shift((select id from sh1), 4500) is not null, 'close_cash_shift answers with a counted amount');
select t.ok((select variance_minor from public.cash_shifts where id = (select id from sh1)) = 4500 - (select expected_cash_minor from public.cash_shifts where id = (select id from sh1)) and (select variance_minor from public.cash_shifts where id = (select id from sh1)) < 0, 'a drawer counted short records the shortfall as a negative variance');
select t.ok(public.review_cash_shift((select id from sh1), 'راجعها المدير') is not null, 'review_cash_shift answers');
select t.ok((select reviewed_at is not null from public.cash_shifts where id = (select id from sh1)), 'the drawer reads as reviewed');

create temp table ex1 as select public.create_expense('20000000-0000-4000-8000-000000000001', null, 'تشغيل', 120000, 'مصروف اختباري', '22222222-2222-4222-8222-222222222222') as id;
grant select on ex1 to public;
select t.ok((select id is not null from ex1), 'create_expense answers');
select t.ok((select amount_minor from public.expenses where id = (select id from ex1)) = 120000, 'the expense keeps its amount');
select t.ok(public.void_expense((select id from ex1), 'إلغاء اختباري') is not null, 'void_expense answers');
select t.ok((select voided_at is not null from public.expenses where id = (select id from ex1)), 'the expense reads as voided');
select t.ok((select count(*) from public.admin_cashbox_balances()) >= 0, 'admin_cashbox_balances answers');
create temp table ex2 as select public.create_expense('20000000-0000-4000-8000-000000000001', null, 'تشغيل', 50000, 'مصروف تاني', '33333333-3333-4333-8333-333333333333') as id;
select t.ok((select count(*) from public.admin_expense_report(current_date - 30, current_date, null)) >= 1, 'admin_expense_report answers with the live expense');
select t.logout();
