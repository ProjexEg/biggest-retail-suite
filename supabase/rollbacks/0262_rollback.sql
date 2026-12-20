-- rollback for 0262: the post-insert correction comes back, and with it the quarantine of every sale rung with a
-- discount (a posted sale cannot be updated).
-- Run this file ALONE - it carries its own begin/commit and must never be nested in another transaction.

begin;

do $$
declare d text; before text; after text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'process_branch_outbox';
  if d is null then raise exception 'PROCESS_BRANCH_OUTBOX_MISSING'; end if;
  before := '        -- Nothing to correct afterwards: a posted sale cannot be updated (prevent_posted_sale_mutation), and the'
         || chr(10) || '        -- discount lives on the lines, where the till writes it and where 0221 says it belongs.';
  after  := '        update public.sales set subtotal_minor=v_subtotal,discount_minor=v_discount where id=sale_uuid;';
  if position(before in d) = 0 then
    if position('update public.sales set subtotal_minor=v_subtotal' in d) > 0 then return; end if;
    raise exception 'SALE_CORRECTION_COMMENT_NOT_FOUND';
  end if;
  d := replace(d, before, after);
  if position(before in d) > 0 then raise exception 'SALE_CORRECTION_ROLLBACK_MISSED'; end if;
  execute d;
end $$;

commit;
