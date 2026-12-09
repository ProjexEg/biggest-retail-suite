-- Safe bootstrap for a fresh BIGGEST installation. Replace the demo branch with the real branch list before production.
insert into public.companies(id,name,currency)
values('10000000-0000-4000-8000-000000000001','BIGGEST','EGP')
on conflict(id) do nothing;
insert into public.branches(id,company_id,code,name,active)
values('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','MAIN','الفرع الرئيسي',true)
on conflict(id) do nothing;
insert into public.locations(id,company_id,branch_id,name,kind,active) values
('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',null,'المخزن الرئيسي','main_warehouse',true),
('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','مخزون الفرع الرئيسي','branch',true),
('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001',null,'مخزون المتجر الإلكتروني','online',true)
on conflict(id) do nothing;
insert into public.inventory_policy(company_id,mode,included_locations,safety_stock,hide_unavailable,allow_preorder)
values('10000000-0000-4000-8000-000000000001',4,array['30000000-0000-4000-8000-000000000003']::uuid[],1,true,false)
on conflict(company_id) do nothing;
insert into public.code_templates(company_id,version,separator,parts,check_digit,active) values
('10000000-0000-4000-8000-000000000001',1,'-', '[{"key":"model","label":"الموديل","kind":"numeric","length":4},{"key":"color","label":"اللون","kind":"numeric","length":2},{"key":"size","label":"المقاس","kind":"alphanumeric","length":3}]'::jsonb,false,true)
on conflict(company_id,version) do nothing;
insert into public.cashboxes(id,company_id,branch_id,name) values
('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','الخزينة الرئيسية')
on conflict(id) do nothing;
insert into public.feature_flags(company_id,key,enabled,config) values
('10000000-0000-4000-8000-000000000001','pos',true,'{}'),
('10000000-0000-4000-8000-000000000001','inventory',true,'{}'),
('10000000-0000-4000-8000-000000000001','transfers',true,'{}'),
('10000000-0000-4000-8000-000000000001','attendance',true,'{}'),
('10000000-0000-4000-8000-000000000001','online_store',true,'{}'),
('10000000-0000-4000-8000-000000000001','coupons',false,'{}'),
('10000000-0000-4000-8000-000000000001','loyalty',false,'{}'),
('10000000-0000-4000-8000-000000000001','gift_cards',false,'{}'),
('10000000-0000-4000-8000-000000000001','credit_sales',false,'{}'),
('10000000-0000-4000-8000-000000000001','eta_connector',false,'{}')
on conflict(company_id,key) do nothing;
insert into public.attendance_point_rules(company_id,rule_key,color,points,version) values
('10000000-0000-4000-8000-000000000001','clock_in_on_time','green',1,1),
('10000000-0000-4000-8000-000000000001','clock_in_early','blue',0,1),
('10000000-0000-4000-8000-000000000001','clock_in_late','red',-2,1),
('10000000-0000-4000-8000-000000000001','clock_out_on_time','green',1,1),
('10000000-0000-4000-8000-000000000001','clock_out_overtime','blue',0,1),
('10000000-0000-4000-8000-000000000001','clock_out_early','red',-2,1),
('10000000-0000-4000-8000-000000000001','absence','red',-4,1)
on conflict(company_id,rule_key,version) do nothing;
