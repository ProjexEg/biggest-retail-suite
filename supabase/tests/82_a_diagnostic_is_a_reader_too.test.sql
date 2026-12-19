-- 82: a diagnostic is a reader too.
--
-- stock_balances_diff and stock_rollup_diff are security definer and were granted to authenticated with no company
-- filter, so a signed-in user of one company read every company's locations, variants and on-hand. 0271 filters both
-- on the caller's company and withdraws the grant: a person cannot reach them at all, and the server key still can.

select t.logout();

-- A difference in this company and a difference in another one, so the filter has something on each side to hide.
insert into public.models(id,company_id,code,name,base_price_minor) values
  ('ccdd0000-0000-4000-8000-000000000601','10000000-0000-4000-8000-000000000001','DIAG82','Diag 82 model',1000);
insert into public.variants(id,model_id,sku,template_version,size,color_code,color_name) values
  ('ccdd0000-0000-4000-8000-000000000602','ccdd0000-0000-4000-8000-000000000601','DIAG82-M','1','M','BLK','اسود');

insert into public.companies(id,name) values ('ccdd0000-0000-4000-8000-000000000610','Diagnostic other company');
insert into public.branches(id,company_id,code,name,active) values
  ('ccdd0000-0000-4000-8000-000000000611','ccdd0000-0000-4000-8000-000000000610','D82','Diag other branch',true);
insert into public.locations(id,company_id,branch_id,name,kind,active) values
  ('ccdd0000-0000-4000-8000-000000000612','ccdd0000-0000-4000-8000-000000000610','ccdd0000-0000-4000-8000-000000000611','Diag other store','branch',true);
insert into public.models(id,company_id,code,name,base_price_minor) values
  ('ccdd0000-0000-4000-8000-000000000613','ccdd0000-0000-4000-8000-000000000610','D82','Diag other model',1000);
insert into public.variants(id,model_id,sku,template_version,size,color_code,color_name) values
  ('ccdd0000-0000-4000-8000-000000000614','ccdd0000-0000-4000-8000-000000000613','D82-M','1','M','BLK','اسود');

-- A rollup row with no matching movement is a difference in both functions.
insert into public.stock_rollup(company_id,location_id,variant_id,on_hand) values
  ('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','ccdd0000-0000-4000-8000-000000000602',99),
  ('ccdd0000-0000-4000-8000-000000000610','ccdd0000-0000-4000-8000-000000000612','ccdd0000-0000-4000-8000-000000000614',77);

select t.login('aaaaaaaa-0000-4000-8000-000000000002');

select t.fails($$select * from public.stock_balances_diff()$$, 'permission denied',
  'a signed-in person cannot call the balances diagnostic at all');
select t.fails($$select * from public.stock_rollup_diff()$$, 'permission denied',
  'nor the rollup diagnostic');
select t.fails($$select public.expire_permission_grants()$$, 'permission denied',
  'and the grants maintenance job is not something a person can fire across every company');

-- The server key has no account, so it still sees every company.
select t.logout();
select set_config('request.jwt.claims', '', true);

select t.ok(
  (select count(*) from public.stock_rollup_diff() where location_id = 'ccdd0000-0000-4000-8000-000000000612') = 1,
  'the server key sees the other company difference');
select t.ok(
  (select count(*) from public.stock_balances_diff() where location_id = 'ccdd0000-0000-4000-8000-000000000612') = 1,
  'and so does the balances diagnostic');

-- The filter itself: a signed-in identity that is allowed to execute (the grant came back) sees only its own company.
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role service_role;
create temp table diag82_rollup as select location_id from public.stock_rollup_diff();
create temp table diag82_balances as select location_id from public.stock_balances_diff();
reset role;

select t.ok((select count(*) from diag82_rollup where location_id = 'ccdd0000-0000-4000-8000-000000000612') = 0,
  'the rollup diagnostic hides the other company even when it can be executed');
select t.ok((select count(*) from diag82_rollup where location_id = '30000000-0000-4000-8000-000000000002') = 1,
  'and still shows the caller company difference');
select t.ok((select count(*) from diag82_balances where location_id = 'ccdd0000-0000-4000-8000-000000000612') = 0,
  'the balances diagnostic hides the other company too');
select t.ok((select count(*) from diag82_balances where location_id = '30000000-0000-4000-8000-000000000002') = 1,
  'and still shows the caller company difference');
