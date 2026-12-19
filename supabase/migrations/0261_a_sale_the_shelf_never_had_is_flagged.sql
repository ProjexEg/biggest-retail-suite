-- 0261: a sale the shelf never had at all is flagged, not counted as a quota problem.
--
-- 0228 reads the shelf before it writes the sale, so the office can be told which cause actually happened. The read was
-- `select coalesce(on_hand,0) into v_on_hand from public.stock_rollup where ...`. stock_rollup holds one row per location
-- and variant that has ever moved, so for a variant this branch never held there is no row: the select sets nothing and
-- v_on_hand stays null. `null - quantity < 0` is null, which is not true, so the shelf check is skipped and the sale
-- falls through to the quota checks. With a quota configured the sale then matches no conflict at all: the branch sells
-- three units it never had, the shelf goes to -3, and the office is told nothing. With no quota it is filed as
-- 'quota_not_configured', which names the wrong cause for a shelf that was empty.
--
-- An aggregate always returns a row, so summing the column gives 0 where there is no row and the same number where there
-- is one. Nothing else changes: a sale with stock behind it takes exactly the path it took before.
do $$
declare d text; before text; after text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'process_branch_outbox';
  if d is null then raise exception 'PROCESS_BRANCH_OUTBOX_MISSING'; end if;
  before := 'coalesce(on_hand,0) into v_on_hand from public.stock_rollup';
  after  := 'coalesce(sum(on_hand),0) into v_on_hand from public.stock_rollup';
  if position(after in d) > 0 then return; end if;
  if position(before in d) = 0 then raise exception 'SHELF_READ_NOT_FOUND'; end if;
  d := replace(d, before, after);
  if position(after in d) = 0 then raise exception 'SHELF_READ_REPLACE_MISSED'; end if;
  execute d;
end $$;
