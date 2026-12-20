-- rollback for 0264: the ingest stops writing the cashier on the sale it creates (every outbox sale lands with no
-- cashier, as it did before 0264).
-- Run this file ALONE - it carries its own begin/commit and must never be nested in another transaction.

begin;

do $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and p.proname = 'process_branch_outbox';
  if d is null then raise exception 'PROCESS_BRANCH_OUTBOX_MISSING'; end if;
  if position('cashier_name' in d) = 0 then return; end if;
  d := replace(d,
    ',status,occurred_at,cashier_id,cashier_name)',
    ',status,occurred_at)');
  d := replace(d,
    ',nullif(payload->>''cashierId'',''''),nullif(payload->>''cashierName'',''''));',
    ');');
  if position('cashier_name' in d) > 0 then raise exception 'INGEST_ROLLBACK_MISSED'; end if;
  execute d;
end $$;

commit;
