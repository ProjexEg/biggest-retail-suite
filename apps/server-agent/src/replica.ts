import { hostname } from 'node:os';
import { existsSync, readFileSync } from 'node:fs';
/** The change log has been pruned past this machine's position: a catch-up would apply an empty window and call
 *  itself caught up. The only honest answer is a fresh full copy. */
export class ReplicaWindowPruned extends Error {
  constructor(readonly prunedBelow: number, readonly watermark: number) {
    super(`سجل التغييرات اتقصّ قبل آخر موضع للفرع (${watermark} < ${prunedBelow}) — لازم «نسخ كامل» من جديد.`);
    this.name = 'ReplicaWindowPruned';
  }
}

/** No full copy has been taken yet: the catch-up has nothing to continue from. */
export class ReplicaNotStarted extends Error {
  constructor() { super('لا توجد نسخة كاملة بعد. اضغط «نسخ كامل» في شاشة النسخ، ثم أعد المحاولة.'); this.name = 'ReplicaNotStarted'; }
}
// The shop machine's full copy of the cloud database.
//
// The shop server has to answer the admin screens with no internet, so it keeps everything the cloud has:
// a complete copy taken once, then every change after it. The cloud side is the change feed added in
// migration 0159 (one trigger per eligible public table); this module is the reader.
//
// How consistency is kept: the copy is taken inside one repeatable-read transaction on the cloud, and the
// initial mark is the oldest transaction still active in that snapshot (pg_snapshot_xmin). Each catch-up
// reads to its own oldest active transaction, paging by change id inside that window before moving the
// mark forward. A long-running writer is not skipped. Upserts and deletes use the primary key, so
// catch-up can safely overlap rows already visible to the snapshot.
//
// This machine holds customer names and phone numbers, so replication will not run without the backup
// encryption key, and it takes an encrypted, verified backup as soon as the first full copy lands.
import { Pool, type PoolClient } from 'pg';
import { applyLocalSchema } from './localschema.js';

export type ReplicaPhase = 'idle' | 'snapshot' | 'catchup' | 'stopped' | 'error' | 'needs_resnapshot';

export type ReplicaStatus = {
  phase: ReplicaPhase;
  cloudConfigured: boolean;
  encryptionReady: boolean;
  intervalSeconds: number;
  watermark: string | null;
  lastSeenId: string | null;
  tablesTotal: number;
  tablesCopied: number;
  rowsCopied: string;
  batchesApplied: string;
  rowsApplied: string;
  startedAt: string | null;
  lastApplyAt: string | null;
  lagSeconds: number | null;
  lastBackupFile: string | null;
  /** True when the backup the state names is no longer on disk. */
  backupMissing?: boolean;
  lastBackupAt: string | null;
  lastError: string | null;
  problems: string[];
};

export type ReplicaDeps = {
  localPool: () => Pool | null;
  cloudUrl: () => string;
  backupKeySet: () => boolean;
  intervalSeconds: () => number;
  /** Runs the ordinary encrypted backup pipeline and returns its result. */
  backupNow: () => Promise<{ file: string; bytes: number; verified: boolean }>;
  /** This machine's name in the cloud's list of consumers: the acknowledgement is written under it. */
  consumerId?: () => string;
  log?: (message: string) => void;
};

const COPY_BATCH = 500;
const APPLY_BATCH = 500;
const STATE_TABLE = 'replica_state';

const q = (identifier: string) => `"${identifier.replace(/"/g, '""')}"`;

/** A row whose parent row is not in the local copy yet; retried once the rest of the copy is in. */
class MissingParentRow extends Error {
  constructor(readonly table: string, readonly row: Record<string, unknown>, readonly constraint?: string) {
    super(`MISSING_PARENT:${table}:${constraint || ''}`);
  }
}

type TableInfo = { name: string; pk: string[] };
type ChangeRow = { id: string; table_name: string; operation: 'INSERT' | 'UPDATE' | 'DELETE'; pk: Record<string, unknown>; row_data: Record<string, unknown> | null };

function needsSsl(url: string): boolean {
  if (/sslmode=disable/i.test(url)) return false;
  try {
    const host = new URL(url).hostname;
    return !(host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local'));
  } catch { return false; }
}

/**
 * How the copy of the cloud database is encrypted on the wire.
 *
 * The cloud holds the shop's customers and prices, and the connection carries the password that opens it. A
 * connection that accepts any certificate cannot tell Supabase from something sitting in the middle of the shop's
 * internet connection, so the certificate is checked against the machine's own trust store, or against the CA named
 * in CLOUD_DB_SSL_CA (a self-hosted database with its own certificate authority).
 *
 * The escape hatch exists for one real case - a database behind a private CA nobody has exported - and it is an
 * environment variable a person has to set on purpose, named for what it does, with a line in the server log every
 * time the connection is opened without verification.
 */
export function cloudSslOptions(url: string): false | { rejectUnauthorized: boolean; ca?: string } {
  if (!needsSsl(url)) return false;
  if (process.env.CLOUD_DB_SSL_INSECURE === '1') return { rejectUnauthorized: false };
  const caPath = (process.env.CLOUD_DB_SSL_CA || '').trim();
  if (caPath) {
    try {
      const ca = readFileSync(caPath, 'utf8');
      if (ca.trim()) return { rejectUnauthorized: true, ca };
    } catch (error) {
      // A CA that was named and cannot be read is a broken setting, not a reason to trust everything.
      throw new Error(`CLOUD_DB_SSL_CA يشير إلى ملف غير مقروء (${caPath}): ${(error as Error).message}`);
    }
  }
  return { rejectUnauthorized: true };
}

export class Replica {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private cloud: Pool | null = null;
  private meta = new Map<string, { pk: string[]; columns: string[] }>();

  constructor(private deps: ReplicaDeps) {}

  /** The shop's own database; replication is meaningless without it, so this is a hard stop. */
  private get local(): Pool {
    const pool = this.deps.localPool();
    if (!pool) throw new Error('LOCAL_DATABASE_URL_MISSING');
    return pool;
  }

  private log(message: string) { this.deps.log?.(message); }

  private async ensureState(): Promise<void> {
    await this.local.query(`
      create table if not exists public.${STATE_TABLE} (
        id integer primary key default 1,
        phase text not null default 'idle',
        watermark bigint,
        last_seen_id bigint,
        tables_total integer not null default 0,
        tables_copied integer not null default 0,
        rows_copied bigint not null default 0,
        batches_applied bigint not null default 0,
        rows_applied bigint not null default 0,
        started_at timestamptz,
        last_apply_at timestamptz,
        lag_seconds integer,
        last_backup_file text,
        last_backup_at timestamptz,
        last_error text,
        constraint ${STATE_TABLE}_single check (id = 1))`);
    await this.local.query(`insert into public.${STATE_TABLE}(id) values(1) on conflict (id) do nothing`);
  }

  private async patch(fields: Record<string, unknown>): Promise<void> {
    const keys = Object.keys(fields);
    if (!keys.length) return;
    const sets = keys.map((key, index) => `${q(key)} = $${index + 1}`).join(', ');
    await this.local.query(`update public.${STATE_TABLE} set ${sets} where id = 1`, keys.map((key) => fields[key]));
  }

  async status(): Promise<ReplicaStatus> {
    await this.ensureState();
    const { rows } = await this.local.query(`select * from public.${STATE_TABLE} where id = 1`);
    const row = rows[0] ?? {};
    const problems: string[] = [];
    if (!this.deps.cloudUrl()) problems.push('رابط قاعدة البيانات السحابية غير مضبوط في الإعدادات.');
    if (!this.deps.backupKeySet()) problems.push('مفتاح تشفير النسخ غير مضبوط: لن يبدأ النسخ الكامل قبل ضبطه، لأن الجهاز سيحمل بيانات العملاء.');
    if (row.phase === 'error' && row.last_error) problems.push(String(row.last_error));
    return {
      phase: (row.phase ?? 'idle') as ReplicaPhase,
      cloudConfigured: Boolean(this.deps.cloudUrl()),
      encryptionReady: this.deps.backupKeySet(),
      intervalSeconds: this.deps.intervalSeconds(),
      watermark: row.watermark === null || row.watermark === undefined ? null : String(row.watermark),
      lastSeenId: row.last_seen_id === null || row.last_seen_id === undefined ? null : String(row.last_seen_id),
      tablesTotal: Number(row.tables_total ?? 0),
      tablesCopied: Number(row.tables_copied ?? 0),
      rowsCopied: String(row.rows_copied ?? 0),
      batchesApplied: String(row.batches_applied ?? 0),
      rowsApplied: String(row.rows_applied ?? 0),
      startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
      lastApplyAt: row.last_apply_at ? new Date(row.last_apply_at).toISOString() : null,
      lagSeconds: row.lag_seconds === null || row.lag_seconds === undefined ? null : Number(row.lag_seconds),
      lastBackupFile: row.last_backup_file ?? null,
      // A status that names a backup file which is no longer there is worse than no status: say it is missing.
      backupMissing: row.last_backup_file ? !existsSync(String(row.last_backup_file)) : false,
      lastBackupAt: row.last_backup_at ? new Date(row.last_backup_at).toISOString() : null,
      lastError: row.last_error ?? null,
      problems,
    };
  }

  private cloudPool(): Pool {
    if (!this.cloud) {
      const url = this.deps.cloudUrl();
      if (!url) throw new Error('CLOUD_DATABASE_URL_MISSING');
      const ssl = cloudSslOptions(url);
      if (ssl && ssl.rejectUnauthorized === false) {
        this.log('[replica] CLOUD_DB_SSL_INSECURE=1: the cloud database certificate is not being verified');
      }
      this.cloud = new Pool({
        connectionString: url,
        max: 2,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 15_000,
        ...(ssl ? { ssl } : {}),
      });
    }
    return this.cloud;
  }

  /** Every public table the copy carries, with the primary key that identifies a row. */
  private async cloudTables(client: PoolClient): Promise<TableInfo[]> {
    const { rows } = await client.query(`
      select c.relname as name,
             array(select a.attname::text
                     from pg_index i
                     join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                    where i.indrelid = c.oid and i.indisprimary
                    order by array_position(i.indkey, a.attnum))::text[] as pk
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and c.relname not like 'replica\\_%'
       order by c.relname`);
    return rows.filter((row) => Array.isArray(row.pk) && row.pk.length > 0).map((row) => ({ name: row.name as string, pk: row.pk as string[] }));
  }

  /**
   * Parents before children. A table that references another is copied after it, so a fresh local database
   * never sees a child row before the row it points at. Cycles (and self-references) are ignored here and
   * left to the retry pass in the copy.
   */
  private async orderByDependencies(client: PoolClient, tables: TableInfo[]): Promise<TableInfo[]> {
    const { rows } = await client.query(`
      select child.relname as child, parent.relname as parent
        from pg_constraint con
        join pg_class child on child.oid = con.conrelid
        join pg_namespace cn on cn.oid = child.relnamespace
        join pg_class parent on parent.oid = con.confrelid
        join pg_namespace pn on pn.oid = parent.relnamespace
       where con.contype = 'f' and cn.nspname = 'public' and pn.nspname = 'public' and child.relname <> parent.relname`);
    const parents = new Map<string, Set<string>>();
    for (const table of tables) parents.set(table.name, new Set());
    const names = new Set(tables.map((table) => table.name));
    for (const edge of rows) {
      const set = parents.get(edge.child as string);
      // A reference to a table that is not part of the copy (another schema) cannot hold anything up.
      if (set && names.has(edge.parent as string)) set.add(edge.parent as string);
    }
    const ordered: TableInfo[] = [];
    const placed = new Set<string>();
    const byName = new Map(tables.map((table) => [table.name, table]));
    let remaining = [...tables];
    while (remaining.length) {
      const ready = remaining.filter((table) => [...(parents.get(table.name) || [])].every((parent) => placed.has(parent)));
      // A cycle has no ready table; the one with the fewest unplaced parents goes next and the rest follow.
      const batch = ready.length ? ready : [[...remaining].sort((a, b) =>
        [...(parents.get(a.name) || [])].filter((p) => !placed.has(p)).length -
        [...(parents.get(b.name) || [])].filter((p) => !placed.has(p)).length)[0]];
      for (const table of batch) { ordered.push(table); placed.add(table.name); }
      remaining = remaining.filter((table) => !placed.has(table.name));
    }
    return ordered;
  }

  private async tableMeta(client: Pool | PoolClient, table: string) {
    const cached = this.meta.get(table);
    if (cached) return cached;
    const { rows } = await client.query(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER' order by ordinal_position`, [table]);
    const columns = rows.map((row) => row.column_name as string);
    const { rows: pkRows } = await client.query(`
      select array(select a.attname::text
                     from pg_index i
                     join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                    where i.indrelid = c.oid and i.indisprimary
                    order by array_position(i.indkey, a.attnum))::text[] as pk
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = $1`, [table]);
    const info = { pk: (pkRows[0]?.pk as string[]) || [], columns };
    this.meta.set(table, info);
    return info;
  }

  /**
   * Side-effect triggers on this machine (the order-event log, the storefront audit) fire on every row a
   * bulk write inserts and invent rows the cloud never had: a "created/fulfilled" event for every copied
   * order, an audit row for every copied setting. They are turned off for the duration of the write and
   * back on afterwards, so the copy is an exact copy and not a replay of history.
   */
  private async setUserTriggers(tables: string[], enabled: boolean): Promise<void> {
    for (const table of tables) {
      try {
        await this.local.query(`alter table public.${q(table)} ${enabled ? 'enable' : 'disable'} trigger user`);
      } catch {
        // No triggers on the table, or this account may not alter it: nothing to switch.
      }
    }
  }

  /** Turns back on any user trigger a crashed copy left disabled on this machine. */
  async restoreTriggers(): Promise<number> {
    const { rows } = await this.local.query(
      `select distinct c.relname as name
         from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
        where not t.tgisinternal and t.tgenabled = 'D' and n.nspname = 'public'`);
    const off = rows.map((row) => String(row.name));
    if (off.length) {
      await this.setUserTriggers(off, true);
      this.log(`[replica] turned triggers back on for ${off.join(', ')}`);
    }
    return off.length;
  }

  /** Copies one table, page by page, ordered by its primary key. Safe to run again over rows already there. */
  private async copyTable(cloud: PoolClient, table: TableInfo, deferred: Array<{ table: string; row: Record<string, unknown> }>): Promise<number> {
    const name = q(table.name);
    const order = table.pk.map(q).join(', ');
    const conflict = table.pk.map(q).join(', ');
    let copied = 0;
    let cursor: string[] | null = null;
    for (;;) {
      const where = cursor ? `where (${order}) > (${table.pk.map((_, index) => `$${index + 1}`).join(', ')})` : '';
      const values = cursor ? [...cursor, COPY_BATCH] : [COPY_BATCH];
      const { rows } = await cloud.query(
        `select to_jsonb(page) as row from (select * from public.${name} ${where} order by ${order} limit $${values.length}) page`,
        values);
      if (!rows.length) break;
      const payload = rows.map((row) => row.row);
      let written: { deferred: Record<string, unknown>[] };
      try {
        written = await this.writeRows(table.name, payload as Record<string, unknown>[]);
      } catch (error) {
        throw new Error(`${table.name}: ${(error as Error).message}`);
      }
      for (const row of written.deferred) deferred.push({ table: table.name, row });
      copied += payload.length - written.deferred.length;
      const last = payload[payload.length - 1] as Record<string, unknown>;
      cursor = table.pk.map((column) => String(last[column]));
      if (payload.length < COPY_BATCH) break;
    }
    return copied;
  }

  /**
   * The people rows the staff table points at. Only what the mirror needs to show a name and keep the
   * reference intact: no password hash, no tokens, nothing that would let this machine sign anyone in.
   */
  private async copyAuthUsers(cloud: PoolClient): Promise<number> {
    let copied = 0;
    let cursor: string | null = null;
    for (;;) {
      const { rows }: { rows: Array<Record<string, any>> } = await cloud.query(
        `select id, email, phone, raw_user_meta_data, email_confirmed_at, created_at, updated_at
           from auth.users ${cursor ? 'where id > $1' : ''} order by id limit $${cursor ? 2 : 1}`,
        cursor ? [cursor, COPY_BATCH] : [COPY_BATCH]);
      if (!rows.length) break;
      const payload = rows.map((row) => ({
        id: row.id,
        email: row.email,
        phone: row.phone,
        raw_user_meta_data: row.raw_user_meta_data,
        email_confirmed_at: row.email_confirmed_at,
        created_at: row.created_at,
        updated_at: row.updated_at,
        aud: 'authenticated',
        role: 'authenticated',
      }));
      await this.local.query(
        `insert into auth.users(id, email, phone, raw_user_meta_data, email_confirmed_at, created_at, updated_at, aud, role)
         select id, email, phone, raw_user_meta_data, email_confirmed_at, created_at, updated_at, aud, role
           from jsonb_populate_recordset(null::auth.users, $1::jsonb)
         on conflict (id) do update set email = excluded.email, phone = excluded.phone,
           raw_user_meta_data = excluded.raw_user_meta_data, email_confirmed_at = excluded.email_confirmed_at,
           updated_at = excluded.updated_at`,
        [JSON.stringify(payload)]);
      copied += payload.length;
      cursor = String(payload[payload.length - 1].id);
      if (payload.length < COPY_BATCH) break;
    }
    return copied;
  }

  /**
   * The rows behind each login: auth.identities.
   *
   * The staff rows point at auth.users, and a sign-in resolves an address to an account through the identity row.
   * A copy that carries the accounts and not their identities answers "who is this" for nobody, so the two go in
   * together, users first. `email` is a generated column in the cloud and is never written; where this machine's
   * own table keeps it as a plain column it is filled from the same expression the cloud generates it with.
   */
  private async copyAuthIdentities(cloud: PoolClient): Promise<number> {
    const { rows: shape } = await this.local.query(
      `select column_name, is_generated from information_schema.columns
        where table_schema = 'auth' and table_name = 'identities'`);
    const columns = new Map((shape as Array<{ column_name: string; is_generated: string }>)
      .map((column) => [column.column_name, column.is_generated]));
    const copied = ['id', 'user_id', 'provider_id', 'provider', 'identity_data', 'last_sign_in_at', 'created_at', 'updated_at']
      .filter((column) => columns.has(column));
    const writableEmail = columns.get('email') === 'NEVER';
    const list = copied.map(q).join(', ');
    const update = copied.filter((column) => column !== 'id').map((column) => `${q(column)} = excluded.${q(column)}`).join(', ');
    let written = 0;
    let cursor: string | null = null;
    for (;;) {
      const { rows }: { rows: Array<Record<string, any>> } = await cloud.query(
        `select id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at
           from auth.identities ${cursor ? 'where id > $1' : ''} order by id limit $${cursor ? 2 : 1}`,
        cursor ? [cursor, COPY_BATCH] : [COPY_BATCH]);
      if (!rows.length) break;
      await this.local.query(
        `insert into auth.identities (${list})
         select ${list} from jsonb_populate_recordset(null::auth.identities, $1::jsonb)
         on conflict (id) do update set ${update}`,
        [JSON.stringify(rows)]);
      if (writableEmail) {
        await this.local.query(
          `update auth.identities set email = lower(identity_data ->> 'email') where id = any($1::uuid[]) and email is null`,
          [rows.map((row) => row.id)]);
      }
      written += rows.length;
      cursor = String(rows[rows.length - 1].id);
      if (rows.length < COPY_BATCH) break;
    }
    return written;
  }

  /** The full first copy. One cloud transaction, so the rows and the mark they were taken at agree. */
  private async snapshot(): Promise<string> {
    const cloud = await this.cloudPool().connect();
    let triggerTables: string[] = [];
    try {
      // Tell the cloud where this copy begins, before it begins. The prune may not move past a copy in progress,
      // or the window this copy means to catch up from would be deleted while it is still reading tables.
      // This has to run before the transaction opens: the copy is read-only, and an insert inside it would fail.
      const preMark = await cloud.query('select pg_snapshot_xmin(pg_current_snapshot())::text as mark');
      await cloud.query('select public.replica_copy_started($1::text,$2::uuid,$3::bigint)',
        [this.deps.consumerId?.() || hostname(), null, Number(preMark.rows[0].mark)])
        .catch((error: Error) => this.log('[replica] copy start not recorded: ' + error.message));
      await cloud.query('begin isolation level repeatable read read only');
      // The mark is the OLDEST transaction still running when the copy starts, not the newest one finished.
      // A writer that is already open at this moment is invisible to the copy, and its xid is below xmax — so a
      // catch-up that began at xmax would never look at it again, and every row it commits afterwards would be
      // lost for good. Starting at xmin means that writer's own xid is inside the first window, so it arrives
      // on the next catch-up. Anything already committed below xmin is in the copy itself.
      const mark = await cloud.query('select pg_snapshot_xmin(pg_current_snapshot())::text as mark');
      const watermark = String(mark.rows[0].mark);
      const tables = await this.orderByDependencies(cloud, await this.cloudTables(cloud));
      await this.patch({ phase: 'snapshot', tables_total: tables.length, tables_copied: 0, rows_copied: 0, started_at: new Date(), last_error: null, watermark: null, last_seen_id: null });
      // Off for the whole copy, including the rows that wait for a parent: any write here must land the
      // cloud's rows, not the rows this machine's own triggers would write for them.
      triggerTables = tables.map((table) => table.name);
      await this.setUserTriggers(triggerTables, false);
      let copied = 0;
      let done = 0;
      const deferred: Array<{ table: string; row: Record<string, unknown> }> = [];
      // Staff rows point at the auth table, so it goes in first (the same snapshot, same transaction); the
      // identities follow it because each one references a user.
      copied += await this.copyAuthUsers(cloud);
      copied += await this.copyAuthIdentities(cloud);
      for (const table of tables) {
        const count = await this.copyTable(cloud, table, deferred);
        // Straight after each table: the next table's rows may reference it, and its own counter must
        // already be past the data or the next insert on this machine collides with a copied id.
        await this.syncSequences([table]);
        copied += count;
        done += 1;
        await this.patch({ tables_copied: done, rows_copied: copied });
        this.log(`[replica] ${table.name}: ${count} rows`);
      }
      // Rows whose parent was written later (or in a cycle) get another chance now that everything is in.
      let pending = deferred;
      for (let round = 0; pending.length && round < 6; round += 1) {
        const again: Array<{ table: string; row: Record<string, unknown> }> = [];
        for (const item of pending) {
          try { await this.writeRow(this.local, item.table, item.row); copied += 1; }
          catch (error) {
            if (error instanceof MissingParentRow) again.push(item);
            else throw new Error(`${item.table}: ${(error as Error).message}`);
          }
        }
        if (again.length === pending.length) { pending = again; break; }
        pending = again;
      }
      if (pending.length) {
        throw new Error(`${pending.length} صفًا لم يُنسخ لأن الصف الأب غير موجود في السحابة (مثال: ${pending[0].table}).`);
      }
      await cloud.query('commit');
      return watermark;
    } catch (error) {
      await cloud.query('rollback').catch(() => undefined);
      throw error;
    } finally {
      await this.setUserTriggers(triggerTables, true).catch(() => undefined);
      cloud.release();
    }
  }

  /**
   * A copied table brings its ids but not the counter that makes new ones. Left alone, the next insert on
   * this machine would try an id that already exists, so every copied sequence is moved past the data.
   */
  private async syncSequences(tables: TableInfo[]): Promise<void> {
    for (const table of tables) {
      const { rows } = await this.local.query(
        `select column_name from information_schema.columns where table_schema='public' and table_name=$1 and column_default like 'nextval(%'`,
        [table.name]);
      for (const row of rows) {
        const column = row.column_name as string;
        await this.local.query(
          `select setval(pg_get_serial_sequence($1, $2), coalesce((select max(${q(column)}) from public.${q(table.name)}), 1), true)`,
          [`public.${table.name}`, column]).catch((error) => this.log(`[replica] sequence ${table.name}.${column}: ${(error as Error).message}`));
      }
    }
  }

  /**
   * The columns a unique constraint or a unique index covers, so a clashing row can be found and replaced.
   *
   * A 23505 names the index that refused the row, and not every unique index has a pg_constraint row behind it:
   * notifications_dedupe_idx and twelve more in the cloud are plain `create unique index` statements. Reading
   * only pg_constraint found no columns for those, so the row failed on every pass and the catch-up kept the
   * whole window unacknowledged for good - the copy stopped moving and said nothing beyond one duplicate key.
   * The index is what the database named, so the index is what is read.
   */
  private async uniqueColumns(runner: Pool | PoolClient, constraint: string): Promise<string[]> {
    const cached = this.meta.get(`unique:${constraint}`);
    if (cached) return cached.columns;
    const { rows } = await runner.query(`
      select array(select a.attname::text
                     from unnest(ix.indkey) with ordinality as k(attnum, ord)
                     join pg_attribute a on a.attrelid = ix.indrelid and a.attnum = k.attnum
                    where a.attnum > 0
                    order by k.ord)::text[] as columns
        from pg_index ix
        join pg_class i on i.oid = ix.indexrelid
        join pg_namespace n on n.oid = i.relnamespace
       where i.relname = $1 and ix.indisunique and n.nspname = 'public'
       limit 1`, [constraint]);
    // An index on an expression (lower(email) and the like) has no column to compare: replacing a row by a
    // guessed column would delete the wrong one, so such a row keeps failing loudly instead.
    const columns = ((rows[0]?.columns as (string | null)[]) || []).filter((column): column is string => Boolean(column));
    this.meta.set(`unique:${constraint}`, { pk: columns, columns });
    return columns;
  }

  /**
   * Writes a row into the local copy. The primary key decides insert-or-update; a clash on any other unique
   * constraint means this machine already holds a different row for the same natural key (the migration
   * seeds do this), so that row is removed and the cloud's row takes its place.
   */
  private async writeRow(runner: Pool | PoolClient, table: string, data: Record<string, unknown>): Promise<void> {
    const { pk, columns } = await this.tableMeta(runner, table);
    if (!pk.length) throw new Error(`NO_PRIMARY_KEY:${table}`);
    // Only the columns the cloud row actually carries are named, so a column this machine's schema added and
    // the cloud does not have yet takes its own default instead of being written as a null.
    const keys = Object.keys(data).filter((key) => columns.includes(key));
    if (!keys.length) throw new Error(`NO_SHARED_COLUMNS:${table}`);
    const list = keys.map(q).join(', ');
    const writable = keys.filter((key) => !pk.includes(key));
    const update = writable.length ? `do update set ${writable.map((column) => `${q(column)} = excluded.${q(column)}`).join(', ')}` : 'do nothing';
    const sql = `insert into public.${q(table)} (${list}) select ${list} from jsonb_populate_record(null::public.${q(table)}, $1::jsonb) on conflict (${pk.map(q).join(', ')}) ${update}`;
    try {
      await runner.query(sql, [JSON.stringify(data)]);
      return;
    } catch (error) {
      const failure = error as { code?: string; constraint?: string; column?: string; message?: string };
      if (failure.code === '23502') {
        // A column this machine's schema requires and the cloud row does not carry: say so plainly instead of
        // passing the database's own wording up as the reason a copy stopped.
        throw new Error(`${table}: the local schema requires ${failure.column || 'a column'} and the cloud row does not carry it (this machine's schema is ahead of the cloud)`);
      }
      if (failure.code === '23503') throw new MissingParentRow(table, data, failure.constraint);
      if (failure.code !== '23505' || !failure.constraint) throw error;
      const clashing = await this.uniqueColumns(runner, failure.constraint);
      if (!clashing.length) throw error;
      const where = clashing.map((column, index) => `${q(column)} = $${index + 1}`).join(' and ');
      const values = clashing.map((column) => data[column]);
      const notSame = pk.map((column, index) => `${q(column)} is distinct from $${clashing.length + index + 1}`).join(' or ');
      await runner.query(`delete from public.${q(table)} where ${where} and (${notSame})`, [...values, ...pk.map((column) => data[column])]);
      try {
        await runner.query(sql, [JSON.stringify(data)]);
      } catch (retry) {
        // The row that clashed is gone and the cloud's row still points at a parent this machine has not copied
        // yet: it belongs with the other rows waiting for their parent, not in a failed copy.
        const second = retry as { code?: string; constraint?: string };
        if (second.code === '23503') throw new MissingParentRow(table, data, second.constraint);
        throw retry;
      }
    }
  }

  /**
   * A batch through one statement per row; the batch form is tried first and falls back row by row. Rows
   * whose parent row is not on this machine yet are returned instead of thrown: in a schema with cycles no
   * order puts every parent first, so those rows are written at the end once everything else is in.
   */
  private async writeRows(table: string, rows: Record<string, unknown>[]): Promise<{ deferred: Record<string, unknown>[] }> {
    const { pk, columns } = await this.tableMeta(this.local, table);
    if (!pk.length) throw new Error(`NO_PRIMARY_KEY:${table}`);
    // The batch names only the columns the cloud rows carry, and only when every row carries the same set, so a
    // column this machine's schema added and the cloud does not have yet takes its own default rather than a null.
    const keySets = rows.map((row) => Object.keys(row).filter((key) => columns.includes(key)).sort().join(','));
    const sameShape = keySets.every((set) => set === keySets[0]) && keySets[0] !== '';
    if (!sameShape) {
      const deferred: Record<string, unknown>[] = [];
      for (const row of rows) {
        try { await this.writeRow(this.local, table, row); }
        catch (error) {
          if (error instanceof MissingParentRow) deferred.push(row);
          else throw error;
        }
      }
      return { deferred };
    }
    const keys = keySets[0].split(',');
    const list = keys.map(q).join(', ');
    const writable = keys.filter((column) => !pk.includes(column));
    const update = writable.length ? `do update set ${writable.map((column) => `${q(column)} = excluded.${q(column)}`).join(', ')}` : 'do nothing';
    try {
      await this.local.query(
        `insert into public.${q(table)} (${list}) select ${list} from jsonb_populate_recordset(null::public.${q(table)}, $1::jsonb) on conflict (${pk.map(q).join(', ')}) ${update}`,
        [JSON.stringify(rows)]);
      return { deferred: [] };
    } catch {
      const deferred: Record<string, unknown>[] = [];
      for (const row of rows) {
        try { await this.writeRow(this.local, table, row); }
        catch (error) {
          if (error instanceof MissingParentRow) deferred.push(row);
          else throw error;
        }
      }
      return { deferred };
    }
  }

  private async applyOne(runner: Pool | PoolClient, change: ChangeRow): Promise<void> {
    const { pk, columns } = await this.tableMeta(runner, change.table_name);
    if (!pk.length) throw new Error(`NO_PRIMARY_KEY:${change.table_name}`);
    const name = q(change.table_name);
    if (change.operation === 'DELETE') {
      const keys = Object.keys(change.pk);
      const where = keys.map((key, index) => `${q(key)} = $${index + 1}`).join(' and ');
      await runner.query(`delete from public.${name} where ${where}`, keys.map((key) => change.pk[key]));
      return;
    }
    await this.writeRow(runner, change.table_name, change.row_data || {});
  }

  /**
   * Applies a batch. One transaction when it is clean; if anything fails, each row is tried on its own so
   * one bad row cannot hold up the rest, and the rows that still fail are reported instead of hidden.
   */
  private async applyBatch(changes: ChangeRow[]): Promise<{ applied: number; failed: number; firstError: string | null }> {
    // Same reason as the full copy: a change replayed here must not re-invent the rows its own triggers
    // wrote on the cloud.
    const tables = [...new Set(changes.map((change) => change.table_name))];
    await this.setUserTriggers(tables, false);
    try {
      return await this.applyBatchRows(changes);
    } finally {
      await this.setUserTriggers(tables, true);
    }
  }

  private async applyBatchRows(changes: ChangeRow[]): Promise<{ applied: number; failed: number; firstError: string | null }> {
    const client = await this.local.connect();
    try {
      await client.query('begin');
      for (const change of changes) await this.applyOne(client, change);
      await client.query('commit');
      return { applied: changes.length, failed: 0, firstError: null };
    } catch {
      await client.query('rollback').catch(() => undefined);
    } finally {
      client.release();
    }
    let applied = 0;
    let failed = 0;
    let firstError: string | null = null;
    for (const change of changes) {
      try { await this.applyOne(this.local, change); applied += 1; }
      catch (error) {
        failed += 1;
        if (!firstError) firstError = `${change.table_name}/${change.operation}: ${(error as Error).message}`;
      }
    }
    return { applied, failed, firstError };
  }

  /** One catch-up pass: every change committed after the mark, up to the oldest transaction still open. */
  /** A backup taken by hand is the last backup too; the status must say so. */
  async recordBackup(file: string, at: Date): Promise<void> {
    await this.patch({ last_backup_file: file, last_backup_at: at });
  }

  /**
   * The backup history the admin panel shows, written where the panel reads it.
   *
   * The panel's backup screen reads public.backup_runs, and the daily guard in the database looks at the same rows to
   * decide whether to raise «no successful backup». The server used to post this to a cloud API endpoint that a normal
   * install never configures, so the screen stayed empty and the guard fired every morning. This writes the row over
   * the database connection the server already holds, so the history is true whether or not any API is configured.
   *
   * A missing cloud connection is not fatal: the backup itself is on disk, and the caller reports it in the log.
   */
  async recordBackupRun(run: { startedAt: Date; finishedAt: Date; status: 'ok' | 'failed'; file?: string; bytes?: number; error?: string; verifiedRestoreAt?: Date | null }): Promise<void> {
    const cloud = this.cloudPool();
    await cloud.query(
      `insert into public.backup_runs(started_at, finished_at, status, backup_path, bytes, error, verified_restore_at)
       values($1,$2,$3,$4,$5,$6,$7)`,
      [run.startedAt, run.finishedAt, run.status, run.file ?? null, run.bytes ?? null,
       run.error ? String(run.error).slice(0, 1000) : null, run.verifiedRestoreAt ?? null],
    );
  }

  async catchUpOnce(): Promise<{ applied: number; failed: number }> {
    const cloud = this.cloudPool();
    const status = await this.status();
    const watermark = status.watermark;
    if (!watermark) throw new ReplicaNotStarted();
    // Before a single row is read: has the log been pruned past this machine's position? Applying an empty
    // window would look exactly like being caught up, and the branch would run on a copy missing sales.
    const prunedRow = await cloud.query('select coalesce(pruned_below_txid,0)::text as pruned_below from public.replica_retention where id = 1').catch(() => null);
    const prunedBelow = prunedRow ? Number(prunedRow.rows[0]?.pruned_below || 0) : 0;
    if (prunedBelow > 0 && Number(watermark) < prunedBelow) {
      await this.patch({ last_error: 'PRUNED', phase: 'needs_resnapshot', last_apply_at: new Date() });
      throw new ReplicaWindowPruned(prunedBelow, Number(watermark));
    }
    const { rows: boundRows } = await cloud.query('select pg_snapshot_xmin(pg_current_snapshot())::text as bound, now() as cloud_now');
    const bound = Number(boundRows[0].bound);
    const mark = Number(watermark);
    let applied = 0;
    let failed = 0;
    // The page cursor starts at zero for every window and is never carried in from the last one. An event id is
    // a bigserial allocated at INSERT, so it is not ordered by txid: an older transaction can insert late and
    // take a higher id than a newer one that committed first. A cursor persisted across windows would then be a
    // global lower bound that skips the newer window's lower ids — a row that is committed, inside the range,
    // and never applied. Inside one window the id order is the page order; across windows it means nothing.
    let lastId = 0;
    let firstError: string | null = null;
    if (bound > mark) {
      for (;;) {
        // The page cursor is the change-log id, and it is part of the query, not just a number we remember:
        // without it every pass re-reads the same first batch of the transaction range and nothing beyond it
        // ever arrives — a branch that comes back from a long offline stretch loses everything past the first
        // page, silently. `id` is a bigserial and the range is ordered by it, so id > lastId walks the range
        // exactly once and a short batch means the range is finished.
        const { rows } = await cloud.query(
          `select id, table_name, operation, pk, row_data from public.replica_change_log
            where txid >= $1 and txid < $2 and id > $3 order by id limit $4`, [mark, bound, lastId, APPLY_BATCH]);
        if (!rows.length) break;
        const result = await this.applyBatch(rows as ChangeRow[]);
        applied += result.applied;
        failed += result.failed;
        if (!firstError && result.firstError) firstError = result.firstError;
        lastId = Math.max(lastId, Number(rows[rows.length - 1].id));
        if (rows.length < APPLY_BATCH) break;
      }
    }
    if (failed) {
      // Other rows may already have applied, including a parent that makes a failed row retryable.
      // Keep the whole window unacknowledged: retry from its original txid mark and replay successful
      // rows by primary key. Do not advance either checkpoint or count tentative successes as committed.
      await this.patch({ last_error: firstError || 'REPLICA_WINDOW_RETRY' });
      this.log(`[replica] retained window at ${watermark}; ${failed} change(s) failed and will be retried`);
    }
    const { rows: lagRows } = await cloud.query('select coalesce(extract(epoch from (now() - max(changed_at)))::int, 0) as lag from public.replica_change_log');
    await this.patch({
      lag_seconds: Number(lagRows[0]?.lag ?? 0),
      ...(!failed ? { last_apply_at: new Date() } : {}),
      ...(!failed && bound > mark ? {
        watermark: bound,
        ...(lastId ? { last_seen_id: lastId } : {}),
        last_error: null,
        rows_applied: (BigInt(status.rowsApplied) + BigInt(applied)).toString(),
        batches_applied: (BigInt(status.batchesApplied) + (applied ? 1n : 0n)).toString(),
      } : {}),
    });
    // Acknowledge only now: the window above has been applied and its watermark written. This is the single fact
    // the cloud's prune is allowed to rely on, so it must never be sent before the local commit, or the prune
    // will delete changes this machine has not applied.
    if (failed === 0) {
      try {
        const acknowledged = bound > mark ? bound : mark;
        const ack = await cloud.query('select pruned_below, must_resnapshot from public.replica_ack($1::text,$2::uuid,$3::bigint,$4::bigint)',
          [this.deps.consumerId?.() || hostname(), null, acknowledged, lastId]);
        const row = ack.rows[0];
        if (row?.must_resnapshot) {
          await this.patch({ phase: 'needs_resnapshot', last_error: 'PRUNED' });
          this.log('[replica] the change log has moved past this machine: a full copy is needed');
        }
      } catch (error) {
        // An older cloud without the acknowledgement function must not break the catch-up; the prune simply
        // cannot run there, which is the state we started from.
        this.log('[replica] acknowledgement not recorded: ' + (error as Error).message);
      }
    } else {
      // A window with a failed row is NOT acknowledged: the prune must keep holding it, and the branch will be
      // treated as silent if it never gets past the row. A loud error and a big table beat a pruned change.
      this.log(`[replica] not acknowledged: ${failed} row(s) failed to apply`);
    }
    if (applied && !failed) this.log(`[replica] applied ${applied} change(s)`);
    return { applied, failed };
  }

  /** Starts (or resumes) replication: full copy if there is none, then the catch-up loop. */
  async start(): Promise<ReplicaStatus> {
    if (this.running) return this.status();
    const problems: string[] = [];
    if (!this.deps.cloudUrl()) problems.push('CLOUD_DATABASE_URL_MISSING');
    if (!this.deps.backupKeySet()) problems.push('BACKUP_ENCRYPTION_KEY_MISSING');
    if (problems.length) {
      await this.ensureState();
      await this.patch({ phase: 'error', last_error: problems.join(' ') });
      throw new Error(problems.join(' '));
    }
    this.running = true;
    try {
      const schema = await applyLocalSchema(this.local);
      if (!schema.ok) throw new Error(`LOCAL_SCHEMA_FAILED: ${schema.error}`);
      await this.restoreTriggers();
      await this.ensureState();
      const before = await this.status();
      if (!before.watermark) {
        this.log('[replica] full copy from the cloud database');
        const watermark = await this.snapshot();
        // The copy is on this machine now: take the encrypted backup before anything else uses it.
        const backup = await this.deps.backupNow();
        if (!backup.verified) throw new Error('BACKUP_AFTER_COPY_UNVERIFIED');
        await this.patch({ phase: 'catchup', watermark, last_seen_id: 0, last_backup_file: backup.file, last_backup_at: new Date(), last_error: null, last_apply_at: new Date() });
        this.log(`[replica] full copy done, encrypted backup ${backup.file}`);
      } else {
        await this.patch({ phase: 'catchup', last_error: null });
      }
      this.startLoop();
      return this.status();
    } catch (error) {
      this.running = false;
      await this.ensureState().catch(() => undefined);
      await this.patch({ phase: 'error', last_error: (error as Error).message }).catch(() => undefined);
      throw error;
    }
  }

  private startLoop(): void {
    if (this.timer) clearInterval(this.timer);
    const every = Math.max(5, this.deps.intervalSeconds()) * 1000;
    this.timer = setInterval(() => {
      void this.catchUpOnce().catch(async (error) => {
        this.log(`[replica] catch-up failed: ${(error as Error).message}`);
        await this.patch({ last_error: (error as Error).message }).catch(() => undefined);
      });
    }, every);
    this.timer.unref?.();
  }

  async stop(): Promise<ReplicaStatus> {
    this.running = false;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.cloud) { await this.cloud.end().catch(() => undefined); this.cloud = null; }
    await this.ensureState();
    await this.patch({ phase: 'stopped' });
    return this.status();
  }

  /** Resumes the loop for a copy that is already complete, at process start. */
  /**
   * What the program does on its own at startup, with nobody in front of the screen.
   *
   * A branch machine has no operator: the shop opens, the till sells, and the copy of the cloud database has to be
   * there before the first screen asks for it. Waiting for someone to sign in to the management screen and press
   * "نسخ كامل" meant a fresh machine ran on an empty database until a person happened to do it - and the person who
   * installed it has no reason to come back. So the first copy starts here, from the settings alone.
   *
   * Two states are a person's decision and are left alone: `stopped` (someone pressed stop) and `needs_resnapshot`
   * (the cloud pruned past this machine's position, so a new copy has to be chosen). Everything else - never
   * started, half copied, or failed - is picked up and carried on.
   */
  async resumeIfReady(): Promise<void> {
    await this.ensureState();
    await this.restoreTriggers();
    const status = await this.status();
    if (status.phase === 'stopped' || status.phase === 'needs_resnapshot') return;
    if (!this.deps.cloudUrl() || !this.deps.backupKeySet()) {
      await this.patch({ phase: 'error', last_error: 'CLOUD_DATABASE_URL_MISSING_OR_KEY_MISSING' });
      return;
    }
    this.log(status.watermark
      ? '[replica] resuming the copy of the cloud database on startup'
      : '[replica] no copy on this machine yet: starting the first full copy on startup');
    // start() takes the schema, the full copy and the backup that follows it, or resumes a copy that already began.
    await this.start();
  }
}
