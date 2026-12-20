-- 74: a switched-off account is refused by every door that used to depend on a role.
--
-- 0222 closed a hole: current_app_role() is null for a signed-in account with no active profile, and `null not in (...)`
-- reads as false, so a role-only guard let the account through. Four of the functions it fixed were written again from
-- an older body and lost the guard (0263 put it back).
--
-- This file asks the behaviour first: it switches a real profile off, signs in as it, and calls all 25 doors. Every one
-- of them has to refuse, and the four that lost the guard must say FORBIDDEN specifically.
--
-- Behaviour alone cannot see this guard, and that is worth writing down: the same missing profile that nulls the role
-- also nulls the company, so a lookup inside the function fails first and the call is refused either way. The guard is
-- the second lock on the door, and the only way to see it is to read the body. So the last check here does that, and it
-- is narrow on purpose: only functions that read the role at all are asked, which leaves out post_sale_return (it never
-- reads the role; it is gated by current_company_id() and has_permission) and any function that stops reading it later.

create or replace function t.refuses(p_sql text, p_label text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    raise notice 'ok - % (%)', p_label, sqlerrm;
    return;
  end;
  raise exception 'ASSERTION FAILED: % (the call went through)', p_label;
end $$;
grant execute on function t.refuses(text, text) to public;

update public.profiles set active = false where id = 'aaaaaaaa-0000-4000-8000-000000000002';
select t.login('aaaaaaaa-0000-4000-8000-000000000002');

-- The four that lost the guard: FORBIDDEN, not a lookup error.
select t.fails('select public.dispatch_stock_transfer(gen_random_uuid())', 'FORBIDDEN',
               'a switched-off account cannot dispatch a transfer');
select t.fails('select public.decide_attendance_leave(gen_random_uuid(), true)', 'FORBIDDEN',
               'a switched-off account cannot decide a leave request');
select t.fails('select public.decide_attendance_dispute(gen_random_uuid(), true)', 'FORBIDDEN',
               'a switched-off account cannot decide a dispute');
select t.fails('select public.generate_attendance_absences(current_date, current_date)', 'FORBIDDEN',
               'a switched-off account cannot generate absences');

-- The rest of the 25: refused, whichever door shuts first.
select t.refuses('select public.assign_custom_role(gen_random_uuid(), gen_random_uuid())', 'assign_custom_role');
select t.refuses('select public.close_cash_shift(gen_random_uuid(), 0)', 'close_cash_shift');
select t.refuses('select public.create_custom_role(''x'', ''x'', false, array[]::text[])', 'create_custom_role');
select t.refuses('select public.delete_custom_role(gen_random_uuid())', 'delete_custom_role');
select t.refuses('select public.delete_stock_transfer(gen_random_uuid())', 'delete_stock_transfer');
select t.refuses('select public.dispute_attendance(gen_random_uuid(), ''x'')', 'dispute_attendance');
select t.refuses('select public.issue_server_signin(gen_random_uuid())', 'issue_server_signin');
select t.refuses('select public.notification_catalog()', 'notification_catalog');
select t.refuses('select public.post_sale_return(gen_random_uuid())', 'post_sale_return');
select t.refuses('select public.post_unmatched_return(gen_random_uuid(), ''X'', ''X'', ''X'', ''[]''::jsonb)', 'post_unmatched_return');
select t.refuses('select public.receive_stock_transfer(gen_random_uuid(), ''[]''::jsonb)', 'receive_stock_transfer');
select t.refuses('select public.record_attendance(gen_random_uuid(), ''clock_in'', now(), ''test'')', 'record_attendance');
select t.refuses('select public.refuse_stock_transfer(gen_random_uuid())', 'refuse_stock_transfer');
select t.refuses('select public.return_online_order(gen_random_uuid())', 'return_online_order');
select t.refuses('select public.review_cash_shift(gen_random_uuid())', 'review_cash_shift');
select t.refuses('select public.set_collection_rating_hidden(gen_random_uuid(), true)', 'set_collection_rating_hidden');
select t.refuses('select public.set_custom_role_permissions(gen_random_uuid(), array[]::text[])', 'set_custom_role_permissions');
select t.refuses('select public.set_model_discount(gen_random_uuid(), 10)', 'set_model_discount');
select t.refuses('select public.set_size_price(gen_random_uuid(), ''M'', 100)', 'set_size_price');
select t.refuses('select public.set_size_prices(gen_random_uuid(), array[''M''], 100)', 'set_size_prices');
select t.refuses('select public.set_variant_price(gen_random_uuid(), 100)', 'set_variant_price');

-- The structural check: whoever wrote a body that reads the role last, the read goes through coalesce.
do $$
declare bad text[];
begin
  select coalesce(array_agg(p.proname order by p.proname), '{}') into bad
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public'
     and p.proname = any (array[
       'assign_custom_role','create_custom_role','delete_custom_role','set_custom_role_permissions',
       'close_cash_shift','review_cash_shift',
       'delete_stock_transfer','dispatch_stock_transfer','receive_stock_transfer','refuse_stock_transfer',
       'post_unmatched_return','post_sale_return','record_attendance','return_online_order',
       'set_collection_rating_hidden','set_model_discount','set_size_price','set_size_prices','set_variant_price',
       'issue_server_signin','notification_catalog','generate_attendance_absences',
       'decide_attendance_dispute','decide_attendance_leave','dispute_attendance',
       'return_stock_transfer','guard_server_operator_profile','log_server_action'])
     and position('current_app_role()' in p.prosrc) > 0
     and position('coalesce(public.current_app_role()::text' in p.prosrc) = 0;
  perform t.ok(cardinality(bad) = 0, 'every function that reads the role reads it through coalesce: ' || array_to_string(bad, ', '));
end $$;

-- The account is only refused because its profile is off: switched back on, it has its role again.
select t.logout();
update public.profiles set active = true where id = 'aaaaaaaa-0000-4000-8000-000000000002';
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(public.current_app_role()::text = 'admin', 'switching the profile back on gives the account its role again');

select t.logout();
