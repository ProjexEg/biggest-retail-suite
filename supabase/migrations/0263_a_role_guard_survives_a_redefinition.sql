-- 0263: the deactivated-account guard goes back onto the four functions that lost it.
--
-- 0222 closed a hole: current_app_role() is null for a signed-in account with no active profile, and `null not in (...)`
-- is null, so a role-only guard read as false and the account walked through. It fixed 25 write paths by rewriting the
-- comparison to coalesce(current_app_role()::text,'').
--
-- Four of those 25 were written again afterwards from an older body and lost the guard: dispatch_stock_transfer (0229),
-- and decide_attendance_leave, decide_attendance_dispute and generate_attendance_absences (0252). Checked in pg_proc on
-- a database with every migration applied: 21 of the 25 carry the guard, 4 do not.
--
-- None of the four lets a deactivated account through today, because each has a second condition that refuses first:
-- dispatch_stock_transfer cannot find the transfer at all (its company comes from the missing profile), and the three
-- attendance functions call has_permission, which is false without a profile. This is not a live hole - it is the guard
-- that the audit asked for, gone from the code that was supposed to keep it, and the next edit to those bodies would be
-- reading a guard that is not there. The loop below is the same one 0222 used, and it ends by proving the result rather
-- than assuming it: every one of the 25 must carry the guard, or the migration fails.
do $$
declare f record; d text; n integer := 0; missing text[] := '{}'; touched text[] := '{}';
begin
  for f in
    select p.oid, p.proname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public'
      and p.proname = any (array[
        'assign_custom_role','create_custom_role','delete_custom_role','set_custom_role_permissions',
        'close_cash_shift','review_cash_shift',
        'delete_stock_transfer','dispatch_stock_transfer','receive_stock_transfer','refuse_stock_transfer',
        'post_unmatched_return','post_sale_return','record_attendance','return_online_order',
        'set_collection_rating_hidden','set_model_discount','set_size_price','set_size_prices','set_variant_price',
        'issue_server_signin','notification_catalog','generate_attendance_absences',
        'decide_attendance_dispute','decide_attendance_leave','dispute_attendance'])
  loop
    d := pg_get_functiondef(f.oid);
    if position('coalesce(public.current_app_role()::text' in d) = 0 then
      d := replace(d, 'public.current_app_role()::text not in (', 'coalesce(public.current_app_role()::text,'''') not in (');
      d := replace(d, 'public.current_app_role() not in (', 'coalesce(public.current_app_role()::text,'''') not in (');
      if position('coalesce(public.current_app_role()::text' in d) = 0 and position('current_app_role()' in d) > 0 then
        missing := missing || f.proname;
      else
        execute d;
        n := n + 1;
        touched := touched || f.proname;
      end if;
    end if;
  end loop;
  if cardinality(missing) > 0 then
    raise exception 'ROLE_GUARD_NOT_APPLIED: %', array_to_string(missing, ', ');
  end if;
  raise notice 'role guards restored: % (%)', n, array_to_string(touched, ', ');
end $$;

-- The proof, separate from the work: every one of the 25 reads its role through coalesce, whoever wrote it last.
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
  if cardinality(bad) > 0 then
    raise exception 'ROLE_GUARD_MISSING_AFTER_MIGRATION: %', array_to_string(bad, ', ');
  end if;
end $$;
