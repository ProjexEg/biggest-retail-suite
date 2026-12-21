-- The rollback restores the grants the functions had by default before 0301: execute for everyone.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as signature
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('a_sale_is_not_dated_ahead', 'a_variant_carries_its_model_company', 'cash_shift_snapshot_is_pinned')
  loop
    execute format('grant execute on function %s to public', f.signature);
  end loop;
end $$;
