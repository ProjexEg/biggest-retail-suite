-- The change feed the shop server reads to keep a full local copy of the cloud database.
--
-- The existing change_log is for the tills: it carries catalog rows a branch needs while it sells. This
-- one is for the shop machine, which must hold everything - sales, returns, stock, customers, staff,
-- attendance, shifts - so it can answer the admin screens with no internet. It is row-level and generic:
-- one trigger on every public table, one row per change, with the whole row in it.
--
-- Reading it needs nothing but a normal SQL connection (no replication privilege, no superuser), which is
-- what a shop machine has. Ordering uses the transaction id, so a transaction that commits late is still
-- picked up: the reader only advances past a transaction id once Postgres says that transaction is over.

create table if not exists public.replica_change_log (
  id bigserial primary key,
  table_name text not null,
  operation text not null check (operation in ('INSERT','UPDATE','DELETE')),
  pk jsonb not null,
  row_data jsonb,
  txid bigint not null,
  changed_at timestamptz not null default now()
);
create index if not exists replica_change_log_txid_idx on public.replica_change_log(txid, id);
create index if not exists replica_change_log_id_idx on public.replica_change_log(id);

-- The primary key columns of a table, in key order. A table without one cannot be replicated by row, so
-- it is skipped rather than guessed at.
create or replace function public.replica_primary_key(p_table text)
returns text[] language sql stable set search_path=public as $$
  select coalesce(array_agg(a.attname order by array_position(i.indkey, a.attnum)), '{}'::text[])
  from pg_index i
  join pg_class c on c.oid = i.indrelid
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey)
  where i.indisprimary and n.nspname = 'public' and c.relname = p_table
$$;

create or replace function public.replica_capture()
returns trigger language plpgsql security definer set search_path=public as $$
declare
  data jsonb;
  keys text[];
  key_json jsonb := '{}'::jsonb;
  k text;
begin
  data := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  keys := public.replica_primary_key(tg_table_name);
  if keys is null or array_length(keys, 1) is null then
    return null;
  end if;
  foreach k in array keys loop
    key_json := key_json || jsonb_build_object(k, data -> k);
  end loop;
  insert into public.replica_change_log(table_name, operation, pk, row_data, txid)
  values (tg_table_name, tg_op, key_json, case when tg_op = 'DELETE' then null else data end, txid_current());
  return null;
end $$;

-- Attaches the trigger to every public table that has a primary key and does not have it yet. Runs again
-- safely after new migrations add tables: it only adds what is missing.
create or replace function public.replica_install_triggers()
returns integer language plpgsql security definer set search_path=public as $$
declare
  t record;
  added integer := 0;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and c.relname not like 'replica\_%'
      and not exists (select 1 from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'replica_capture')
    order by c.relname
  loop
    if array_length(public.replica_primary_key(t.relname), 1) is not null then
      execute format('create trigger replica_capture after insert or update or delete on public.%I for each row execute function public.replica_capture()', t.relname);
      added := added + 1;
    end if;
  end loop;
  return added;
end $$;

-- The shop machine's own database runs these same migrations, and it must not write a change feed of its
-- own. The server program marks its database for the length of the migration (biggest.local_mirror=on), and
-- there the triggers stay off; on the cloud they go on.
do $$
begin
  if coalesce(current_setting('biggest.local_mirror', true), 'off') <> 'on' then
    perform public.replica_install_triggers();
  end if;
end $$;

-- Housekeeping: a shop machine that has been offline longer than the retention keeps its last copy and
-- takes a fresh full snapshot instead (the server program decides that; this only bounds the table).
create or replace function public.replica_prune(p_keep_days integer default 14)
returns bigint language plpgsql security definer set search_path=public as $$
declare removed bigint;
begin
  delete from public.replica_change_log where changed_at < now() - make_interval(days => greatest(p_keep_days, 1));
  get diagnostics removed = row_count;
  return removed;
end $$;

revoke all on function public.replica_capture() from public, anon, authenticated;
revoke all on function public.replica_install_triggers() from public, anon, authenticated;
revoke all on function public.replica_prune(integer) from public, anon, authenticated;
