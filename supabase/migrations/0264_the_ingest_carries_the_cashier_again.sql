-- 0264: process_branch_outbox writes the cashier on the sale it creates. (Applied on the live database first; this is
-- the same file, committed to the tree so a fresh build gets it too. Re-running it is a no-op.)
--
-- 0222 added sales.cashier_id / sales.cashier_name and rewrote the ingest's INSERT to fill them. The columns are on the
-- live database, but the function does not carry the edit: its INSERT is still the 15-column one, so every sale that
-- arrives through the outbox records no cashier at all. Same family as 0263 - a body that was written again from an
-- older copy after 0222.
--
-- This is 0222's own rewrite, with its own guard: if the text is already there it does nothing, and if the anchor is
-- missing it fails loudly instead of writing a half-rewritten function.
do $$
declare d text; n integer := 0;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
  where ns.nspname = 'public' and p.proname = 'process_branch_outbox';
  if d is null then raise exception 'PROCESS_BRANCH_OUTBOX_MISSING'; end if;
  if position('cashier_name' in d) = 0 then
    d := replace(d,
      'insert into public.sales(id,company_id,branch_id,device_id,invoice_no,customer_id,subtotal_minor,discount_minor,tax_minor,total_minor,paid_minor,status,occurred_at)',
      'insert into public.sales(id,company_id,branch_id,device_id,invoice_no,customer_id,subtotal_minor,discount_minor,tax_minor,total_minor,paid_minor,status,occurred_at,cashier_id,cashier_name)');
    d := replace(d,
      '''posted'',(payload->>''occurredAt'')::timestamptz);',
      '''posted'',(payload->>''occurredAt'')::timestamptz,nullif(payload->>''cashierId'',''''),nullif(payload->>''cashierName'',''''));');
    if position('cashier_name' in d) = 0 then raise exception 'INGEST_REWRITE_MISSED'; end if;
    execute d; n := n + 1;
  end if;
  raise notice 'ingest carries the cashier: %', n;
end $$;
