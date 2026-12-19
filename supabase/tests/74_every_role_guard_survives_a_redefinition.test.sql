-- 74: a role guard that a later migration rewrote must still be there.
--
-- 0222 put coalesce(current_app_role()::text,'') on 25 write paths, because current_app_role() is null for a signed-in
-- account with no active profile and `null not in (...)` reads as false. Four of those functions were written again from
-- an older body and lost it (0263 put it back). The first check here is the one that would have caught that: it asks the
-- database, not the migration text, whether every one of the 25 still carries the guard.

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
       'decide_attendance_dispute','decide_attendance_leave','dispute_attendance'])
     and position('current_app_role()' in p.prosrc) > 0
     and position('coalesce(public.current_app_role()::text' in p.prosrc) = 0;
  perform t.ok(cardinality(bad) = 0, 'every role guard reads the role through coalesce: ' || array_to_string(bad, ', '));
end $$;

-- And the behaviour itself: an account whose profile was switched off is refused by the doors it used to walk through.
update public.profiles set active = false where id = 'aaaaaaaa-0000-4000-8000-000000000002';
select t.login('aaaaaaaa-0000-4000-8000-000000000002');

select t.fails('select public.generate_attendance_absences(current_date, current_date)',
               'FORBIDDEN', 'a deactivated account cannot generate absences');
select t.fails('select public.decide_attendance_leave(gen_random_uuid(), true)',
               'FORBIDDEN', 'a deactivated account cannot decide a leave request');
select t.fails('select public.decide_attendance_dispute(gen_random_uuid(), true)',
               'FORBIDDEN', 'a deactivated account cannot decide a dispute');
select t.fails('select public.dispatch_stock_transfer(gen_random_uuid())',
               'FORBIDDEN', 'a deactivated account cannot dispatch a transfer');

select t.logout();
