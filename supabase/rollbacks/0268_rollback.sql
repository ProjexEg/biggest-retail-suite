-- rollback for 0268: the return window is measured at the moment of the insert again, and the outbox stops writing the
-- till's time into returns.created_at (an offline return rung inside the window is quarantined again).
-- Run this file ALONE - it carries its own begin/commit and must never be nested in another transaction.

begin;

do $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'returns_respect_the_window';
  if d is null then raise exception 'RETURNS_RESPECT_THE_WINDOW_MISSING'; end if;
  if position('coalesce(new.created_at, now())' in d) > 0 then
    d := replace(d, 'if v_at < coalesce(new.created_at, now()) - make_interval(days => public.return_window_days(v_company)) then',
                    'if v_at < now() - make_interval(days => public.return_window_days(v_company)) then');
    execute d;
  end if;
end $$;

do $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'process_branch_outbox';
  if d is null then raise exception 'PROCESS_BRANCH_OUTBOX_MISSING'; end if;
  if position('document_no,reason,created_at)' in d) > 0 then
    d := replace(d, 'insert into public.returns(id,original_sale_id,branch_id,document_no,reason,created_at)',
                    'insert into public.returns(id,original_sale_id,branch_id,document_no,reason)');
    d := replace(d, ',payload->>''reason'',coalesce((payload->>''occurredAt'')::timestamptz,now()));',
                    ',payload->>''reason'');');
    execute d;
  end if;
end $$;

commit;
