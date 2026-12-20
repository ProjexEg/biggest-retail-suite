-- 0268: the return window is measured when the return was made, not when it reached the internet.
--
-- 0190 moved the window onto the row: returns_respect_the_window refuses a return whose sale is older than the
-- company's window. It compared the sale's date with now(), the moment of the insert. For a till that is offline the
-- moment of the insert is the moment of the sync, which can be days later: a customer brought a shirt back on day 13 of
-- a 14-day window, the till queued the return, the branch reached the internet on day 15, and the cloud refused it with
-- RETURN_WINDOW_EXPIRED. The refund left the drawer at the counter, the goods went back on the shelf, and the office
-- never saw either: the outbox event is quarantined and the sale still reads as if the customer kept it.
--
-- Measured on the local database with every migration applied: sale 15 days old, return rung 2 days ago (day 13, inside
-- the window), event synced now -> processed 0 / quarantined 1 with RETURN_WINDOW_EXPIRED and no returns row.
--
-- Two changes, and they belong together:
--   1. the trigger reads the return's own created_at when it has one, falling back to now() - so a return rung inside
--      the window is judged by the day it was rung;
--   2. the outbox writes the till's occurredAt into returns.created_at instead of letting it default to the sync time,
--      which is also what the reports want: a return belongs to the day it happened, not the day the branch came back
--      online.
-- A return genuinely outside the window is still refused: the comparison is unchanged for a row with no created_at of
-- its own, and the till's time is the till's own claim, which the console's screens already trust for sales.
do $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'returns_respect_the_window';
  if d is null then raise exception 'RETURNS_RESPECT_THE_WINDOW_MISSING'; end if;
  if position('coalesce(new.created_at, now())' in d) = 0 then
    d := replace(d, 'if v_at < now() - make_interval(days => public.return_window_days(v_company)) then',
                    'if v_at < coalesce(new.created_at, now()) - make_interval(days => public.return_window_days(v_company)) then');
    if position('coalesce(new.created_at, now())' in d) = 0 then raise exception 'WINDOW_TRIGGER_REWRITE_MISSED'; end if;
    execute d;
  end if;
end $$;

do $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'process_branch_outbox';
  if d is null then raise exception 'PROCESS_BRANCH_OUTBOX_MISSING'; end if;
  if position('document_no,reason,created_at)' in d) = 0 then
    d := replace(d,
      'insert into public.returns(id,original_sale_id,branch_id,document_no,reason)',
      'insert into public.returns(id,original_sale_id,branch_id,document_no,reason,created_at)');
    d := replace(d,
      'values(return_uuid,(payload->>''saleId'')::uuid,p_branch,payload->>''documentNo'',payload->>''reason'');',
      'values(return_uuid,(payload->>''saleId'')::uuid,p_branch,payload->>''documentNo'',payload->>''reason'',coalesce((payload->>''occurredAt'')::timestamptz,now()));');
    if position('document_no,reason,created_at)' in d) = 0 then raise exception 'OUTBOX_RETURN_REWRITE_MISSED'; end if;
    execute d;
  end if;
end $$;
