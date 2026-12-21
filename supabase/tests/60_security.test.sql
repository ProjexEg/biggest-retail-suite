-- 60: what a browser can reach, and what only a session can.
--
-- The publishable key travels in the storefront bundle; anybody who opens the shop can read it and call the API with
-- it. That key is `anon`, so every assertion here is about what anon must not be able to do - and about the console
-- keeping exactly the surface it had before the grant was named by role instead of inherited from PUBLIC.

create or replace function t.anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('role', 'anon', true);
end $$;

select t.logout();

-- S0: the count is the check, not a number in a comment. After 0246 and 0248 anon may execute the shop's two doors and
-- the read-only helpers the policies stand on - the helpers answer null or false for a visitor, and without them a
-- policy would raise a Postgres error where it means "no rows" - and nothing else, however many overloads the schema
-- grows.
--
-- An extension's functions are NOT part of this check and must not be added to the list below. The live project has
-- pg_trgm installed into schema public, so its similarity and word-similarity functions sit in pg_proc beside ours,
-- carry anon execute from the extension's own script, and are owned by supabase_admin - we cannot grant or revoke them
-- without reaching into an extension we did not write, and revoking one can break any trigram search path that expects
-- it. An extension member is identified by its pg_depend row (deptype = 'e'), which is what the two filters below do.
-- The check therefore covers every function this repository creates, and only those.
select t.anon();
select t.ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f'
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
    and has_function_privilege('anon', p.oid, 'execute')
    and p.proname not in ('store_catalog_page', 'create_store_order', 'current_company_id', 'current_branch_id',
                          'current_app_role', 'my_stock_locations', 'can_access_branch',
                          'can_manage_storefront_grants', 'can_edit_storefront_setting', 'can_see_notification')) = 0,
  'anon executes nothing but the storefront doors and the policy helpers: ' || coalesce((select string_agg(p.proname, ', ' order by p.proname)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind = 'f'
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
     and has_function_privilege('anon', p.oid, 'execute')
     and p.proname not in ('store_catalog_page', 'create_store_order', 'current_company_id', 'current_branch_id',
                           'current_app_role', 'my_stock_locations', 'can_access_branch',
                           'can_manage_storefront_grants', 'can_edit_storefront_setting', 'can_see_notification')), 'none'));

-- S1: anon reads no table at all. The shop's data reaches it through the API worker, never through PostgREST.
select t.anon();
select t.fails($$select count(*) from public.sales$$, 'permission denied', 'anon cannot read sales');
select t.fails($$select count(*) from public.profiles$$, 'permission denied', 'anon cannot read profiles');
select t.fails($$select count(*) from public.customers$$, 'permission denied', 'anon cannot read customers');
select t.fails($$select count(*) from public.inventory_balances$$, 'permission denied', 'anon cannot read the stock balances');

-- S2: anon executes no writer. These take the company - and in void_sale_core's case the sale and the actor - as
-- parameters, so a caller who only holds the publishable key would be acting on a company it has nothing to do with.
select t.fails($$select public.void_sale_core('10000000-0000-4000-8000-000000000001', null, gen_random_uuid(), 'x', null)$$, 'permission denied', 'anon cannot execute void_sale_core');
select t.fails($$select public.apply_sale_voided('10000000-0000-4000-8000-000000000001', null, '{}'::jsonb)$$, 'permission denied', 'anon cannot execute apply_sale_voided');
select t.fails($$select public.link_unmatched_returns('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'INV-1')$$, 'permission denied', 'anon cannot execute link_unmatched_returns');
select t.fails($$select public.expire_held_returns(null)$$, 'permission denied', 'anon cannot execute expire_held_returns');
select t.fails($$select public.returned_qty_for_sale(gen_random_uuid())$$, 'permission denied', 'anon cannot execute returned_qty_for_sale');
select t.fails($$select public.effective_permissions('aaaaaaaa-0000-4000-8000-000000000002')$$, 'permission denied', 'anon cannot read another account''s permissions');
select t.fails($$select public.setting_number('returns.max_reprints', 3)$$, 'permission denied', 'anon cannot read company settings');
select t.fails($$select public.ingest_outbox_batch('[]'::jsonb)$$, 'permission denied', 'anon cannot push into the sync outbox');
select t.fails($$select public.process_branch_outbox('20000000-0000-4000-8000-000000000001', 'd1')$$, 'permission denied', 'anon cannot run the branch outbox');

-- S3: the storefront's own doors stay open to a visitor, because that is the shop.
select t.ok(public.store_catalog_page('10000000-0000-4000-8000-000000000001', '{}'::uuid[], null, null, null, null, null, null, null, false, null, 'new', false, 1, 12) is not null, 'anon can read a catalogue page');

-- S4: a signed-in account keeps the console doors and does not get the internals.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.fails($$select public.void_sale_core('10000000-0000-4000-8000-000000000001', null, gen_random_uuid(), 'x', null)$$, 'permission denied', 'a cashier cannot reach the internal void');
select t.fails($$select public.apply_sale_voided('10000000-0000-4000-8000-000000000001', null, '{}'::jsonb)$$, 'permission denied', 'a cashier cannot apply an offline void payload');
select t.fails($$select public.ingest_outbox_batch('[]'::jsonb)$$, 'permission denied', 'a cashier cannot push into the sync outbox');
select t.fails($$select public.create_expense(null, null, 'x', 100, 'y', null)$$, 'FORBIDDEN', 'a cashier cannot record an expense');
select t.fails($$select public.post_unmatched_return(gen_random_uuid(), 'INV-1', 'RET-1', 'سبب واضح', '[]'::jsonb)$$, 'INVALID_BRANCH', 'an unmatched return cannot name a branch that is not the company''s');

-- S5: permissions are the caller's own, or a manager's to read.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok((select count(*) from public.effective_permissions('aaaaaaaa-0000-4000-8000-000000000001')) = 0, 'a cashier reads no permissions for the super admin');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.effective_permissions('aaaaaaaa-0000-4000-8000-000000000004')) > 0, 'an admin reads the cashier''s permissions');

select t.logout();
