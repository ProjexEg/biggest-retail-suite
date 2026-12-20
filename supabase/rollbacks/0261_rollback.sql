-- rollback for 0261: the shelf read goes back to the plain column, which sets nothing when the branch never held the
-- variant and leaves the shelf check skipped.
-- Run this file ALONE - it carries its own begin/commit and must never be nested in another transaction.

begin;

do $$
declare d text; before text; after text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'process_branch_outbox';
  if d is null then raise exception 'PROCESS_BRANCH_OUTBOX_MISSING'; end if;
  before := 'coalesce(sum(on_hand),0) into v_on_hand from public.stock_rollup';
  after  := 'coalesce(on_hand,0) into v_on_hand from public.stock_rollup';
  if position(before in d) = 0 then
    if position(after in d) > 0 then return; end if;
    raise exception 'SHELF_READ_NOT_FOUND';
  end if;
  d := replace(d, before, after);
  if position(before in d) > 0 then raise exception 'SHELF_READ_ROLLBACK_MISSED'; end if;
  execute d;
end $$;

commit;
