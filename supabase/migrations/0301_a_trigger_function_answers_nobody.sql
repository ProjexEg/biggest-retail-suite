-- 0301: three trigger functions were executable by anyone, including a visitor.
--
-- A trigger function needs no EXECUTE privilege to fire: the trigger runs as the table's owner. But these three were
-- created without the revoke that every other function carries, so they answered the anonymous role as ordinary
-- callable functions, and the security test that counts them found three names it could not allow.
--
-- The revoke names the exact functions rather than sweeping the schema: the storefront's two doors and the policy
-- helpers are granted to anon on purpose, and a blanket revoke would take those with it.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as signature
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('a_sale_is_not_dated_ahead', 'a_variant_carries_its_model_company', 'cash_shift_snapshot_is_pinned')
  loop
    execute format('revoke all on function %s from public, anon', f.signature);
  end loop;
end $$;
