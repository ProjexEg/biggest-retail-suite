-- 91: a transfer action that waits too long answers TRANSFER_BUSY, and never a bare server error.
--
-- On production (20 Dec, 23:32) the «اعتماد» button answered HTTP 500 once out of 89. The exception was 57014, a
-- statement timeout: the call queued behind the transfer row lock (and the advisory lock on location+variant) while a
-- batch of transfers was running, and the authenticated role's 8-second statement_timeout cancelled it. 57014 is not in
-- PostgREST's mapping, so the console got 500 and could only say "the server failed".
--
-- 0282 catches query_canceled in the six transfer functions and answers TRANSFER_BUSY, which is a P0001 and therefore
-- a 400 with a name the console can explain and retry. This file waits on purpose - a trigger sleeps while a flag is
-- on, and a 400ms statement timeout cancels the call - so the handler is proven, not assumed. It also proves the two
-- things a wrapper can break: the action still succeeds when nothing is waiting, and a real refusal still says its own
-- code instead of being swallowed as "busy".
select t.logout();

-- ---- the wait ----
-- Every write to a transfer sleeps while t91.slow is on, which is what a queued batch looks like from inside the call.
-- Created before any account signs in, so the fixtures below are written by the same role that will run the actions.
create or replace function public.t91_slow() returns trigger language plpgsql as $$
begin
  if current_setting('t91.slow', true) = 'on' then perform pg_sleep(3); end if;
  return coalesce(new, old);
end $$;
drop trigger if exists t91_slow on public.transfers;
create trigger t91_slow before insert or update or delete on public.transfers
  for each row execute function public.t91_slow();

-- ---- fixtures this file owns ----
insert into public.categories(id, company_id, name, slug)
values ('c0000000-0000-4000-8000-000000000091','10000000-0000-4000-8000-000000000001','تحويلات 91','transfer-busy-91')
on conflict (id) do nothing;

select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select public.create_model_with_variants('TS-BUSY-91','قميص اختبار الانتظار',30000,'','c0000000-0000-4000-8000-000000000091','[{"size":"L","colorName":"أسود"}]'::jsonb);
create temp table busy_variant(id uuid);
grant select, insert on busy_variant to public;
insert into busy_variant select v.id from public.variants v join public.models m on m.id = v.model_id where m.code = 'TS-BUSY-91' limit 1;
select t.logout();

-- Stock enters at the warehouse, so an approval has something to find.
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select public.post_stock_intake('30000000-0000-4000-8000-000000000001','IN-BUSY-91',
  jsonb_build_array(jsonb_build_object('variantId',(select id from busy_variant),'quantity',30)),'test');

-- Five transfers, one per state the six actions need. All made with nothing waiting, so the fixtures themselves never
-- touch the slow path.
create temp table busy_tr(kind text primary key, id uuid);
grant select, insert on busy_tr to public;
insert into busy_tr select 'draft', public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','TR-BUSY-DRAFT',jsonb_build_array(jsonb_build_object('variantId',(select id from busy_variant),'quantity',2)));
insert into busy_tr select 'approved', public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','TR-BUSY-DISPATCH',jsonb_build_array(jsonb_build_object('variantId',(select id from busy_variant),'quantity',2)));
select public.approve_stock_transfer((select id from busy_tr where kind='approved'));
insert into busy_tr select 'transit', public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','TR-BUSY-RECEIVE',jsonb_build_array(jsonb_build_object('variantId',(select id from busy_variant),'quantity',2)));
select public.approve_stock_transfer((select id from busy_tr where kind='transit'));
select public.dispatch_stock_transfer((select id from busy_tr where kind='transit'));
insert into busy_tr select 'refuse', public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','TR-BUSY-REFUSE',jsonb_build_array(jsonb_build_object('variantId',(select id from busy_variant),'quantity',1)));
insert into busy_tr select 'delete', public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','TR-BUSY-DELETE',jsonb_build_array(jsonb_build_object('variantId',(select id from busy_variant),'quantity',1)));
select t.ok((select count(*) from busy_tr) = 5, 'the fixtures hold a draft, an approved, an in-transit, a refusable and a deletable transfer');

set local t91.slow = 'on';
set local statement_timeout = '400ms';

select t.fails(format($$select public.approve_stock_transfer('%s')$$,(select id from busy_tr where kind='draft')),
  'TRANSFER_BUSY','an approval that waited answers TRANSFER_BUSY, not a server error');
select t.fails(format($$select public.dispatch_stock_transfer('%s')$$,(select id from busy_tr where kind='approved')),
  'TRANSFER_BUSY','a dispatch that waited answers TRANSFER_BUSY');
-- The receipt is the receiving branch's action, so it is asked as that branch.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.fails(format($$select public.receive_stock_transfer('%s', jsonb_build_array(jsonb_build_object('variantId','%s','quantity',1)))$$,
  (select id from busy_tr where kind='transit'),(select id from busy_variant)),
  'TRANSFER_BUSY','a receipt that waited answers TRANSFER_BUSY');
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.fails(format($$select public.refuse_stock_transfer('%s')$$,(select id from busy_tr where kind='refuse')),
  'TRANSFER_BUSY','a refusal that waited answers TRANSFER_BUSY');
select t.fails(format($$select public.delete_stock_transfer('%s')$$,(select id from busy_tr where kind='delete')),
  'TRANSFER_BUSY','a draft deletion that waited answers TRANSFER_BUSY');
select t.fails(format($$select public.create_stock_transfer('%s','%s','TR-BUSY-CREATE',jsonb_build_array(jsonb_build_object('variantId','%s','quantity',1)))$$,
  '30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002',(select id from busy_variant)),
  'TRANSFER_BUSY','a new draft that waited answers TRANSFER_BUSY');

-- ---- nothing is left behind, and nothing else changed ----
set local statement_timeout = 0;
set local t91.slow = 'off';
select t.ok((select status from public.transfers where id=(select id from busy_tr where kind='draft'))='draft','the busy approval wrote nothing');
select t.ok((select status from public.transfers where id=(select id from busy_tr where kind='transit'))='in_transit','the busy receipt wrote nothing');
select t.ok(not exists(select 1 from public.transfers where document_no='TR-BUSY-CREATE'),'the busy draft was never created');
select t.ok(exists(select 1 from public.transfers where id=(select id from busy_tr where kind='delete')),'the busy deletion kept its draft');

-- With nothing waiting, the same approval goes through: the wrapper is transparent on the normal path.
select public.approve_stock_transfer((select id from busy_tr where kind='draft'));
select t.ok((select status from public.transfers where id=(select id from busy_tr where kind='draft'))='approved','the same approval succeeds when nothing is waiting');

-- A real refusal still says its own code. The draft asks for more than the warehouse holds, and that is a refusal, not
-- a wait: a handler that swallowed it into TRANSFER_BUSY would hide a stock problem behind "try again".
create temp table busy_short(id uuid);
grant select, insert on busy_short to public;
insert into busy_short select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','TR-BUSY-SHORT',jsonb_build_array(jsonb_build_object('variantId',(select id from busy_variant),'quantity',100000)));
select t.fails(format($$select public.approve_stock_transfer('%s')$$,(select id from busy_short)),'INSUFFICIENT_STOCK','a real stock refusal keeps its own code');
