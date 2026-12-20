// Branch bootstrap: downloads the full catalog / customers / offline quotas in verified pages.
//
// Guarantees
//  - nothing is capped: every entity is read page by page with a keyset cursor until the server says `done`;
//  - each page and its progress marker are written in ONE SQLite transaction, so a crash or a lost connection resumes exactly where it stopped;
//  - writes are upserts, so a resumed or repeated page never duplicates a row;
//  - `bootstrapped` is set only after the server confirmed the record counts (see /v1/sync/bootstrap/complete);
//  - the server snapshot cursor is stored first, so changes made during the download are replayed by the normal pull afterwards.
import type Database from 'better-sqlite3';

export type BootstrapEntity = 'models' | 'variants' | 'customers' | 'quotas' | 'settings' | 'cashboxes' | 'setting_definitions' | 'settings_versions';

// The two servers this program bootstraps from do not speak the same entity names, and they never did.
//  - the office's LAN server serves settings as ONE entity called `settings`, plus `cashboxes` (apps/server-agent/src/lan.ts);
//  - the cloud serves the office's own tables: `setting_definitions` and `settings_versions`, and no cashboxes at all
//    (apps/api/src/index.ts).
// Asking the cloud for `settings` was answered 400 INVALID_BOOTSTRAP_ENTITY, which the bootstrap treats as "this server
// has no settings": every fresh till installed against the cloud came up with no discount cap, no phone-visibility rule
// and no reprint limit, and said so only on the settings screen. The lists below are pinned by sync-contract.test.ts
// against both servers' own literals, so the three can no longer drift apart in silence.
export const LAN_BOOTSTRAP_ENTITIES: BootstrapEntity[] = ['models', 'variants', 'customers', 'quotas', 'settings', 'cashboxes'];
export const CLOUD_BOOTSTRAP_ENTITIES: BootstrapEntity[] = ['models', 'variants', 'customers', 'quotas', 'setting_definitions', 'settings_versions', 'cashboxes'];
/** The LAN dialect, and the default for a caller that does not say which server it is talking to. */
export const BOOTSTRAP_ORDER: BootstrapEntity[] = LAN_BOOTSTRAP_ENTITIES;
/** Every entity either server can serve, so progress markers are read whatever dialect wrote them. */
const ALL_ENTITIES: BootstrapEntity[] = [...LAN_BOOTSTRAP_ENTITIES, ...CLOUD_BOOTSTRAP_ENTITIES];
/** Which names to ask a given base for. The LAN server is mounted under /v1/lan. */
export function entitiesFor(base: string): BootstrapEntity[] { return base.endsWith('/v1/lan') ? LAN_BOOTSTRAP_ENTITIES : CLOUD_BOOTSTRAP_ENTITIES; }
/** Settings arrive as one entity on the LAN server and as two on the cloud; both count as "the settings". */
const SETTINGS_ENTITIES: BootstrapEntity[] = ['settings', 'setting_definitions', 'settings_versions'];
export type Counts = Record<BootstrapEntity, number>;

type Session = { snapshotCursor: number; asOf: string; expected: Counts; locationId: string; startedAt: string };
export type BootstrapProgress = { phase: 'idle' | 'running' | 'verifying' | 'done' | 'error'; entity?: BootstrapEntity; received: Counts; expected?: Counts; message?: string };

export type BootstrapDeps = {
  db: Database.Database;
  /** GET/POST JSON helper that throws on non-2xx and exposes `status` / `body` on the error. */
  request: (path: string, init?: { method?: string; body?: unknown }) => Promise<any>;
  deviceId: string;
  branchId: string;
  /** Which entity names this server serves; see entitiesFor(). Defaults to the LAN dialect. */
  entities?: BootstrapEntity[];
  /** rows subtracted from a quota because they were sold locally but not confirmed by the server yet */
  unsynced?: () => Map<string, number>;
  pageSize?: number;
  onProgress?: (p: BootstrapProgress) => void;
};

const zero = (): Counts => ({ models: 0, variants: 0, customers: 0, quotas: 0, settings: 0, cashboxes: 0, setting_definitions: 0, settings_versions: 0 });

export function getState(db: Database.Database, key: string) { return (db.prepare('select value from sync_state where key=?').get(key) as any)?.value as string | undefined; }
export function setState(db: Database.Database, key: string, value: string) { db.prepare('insert into sync_state(key,value) values(?,?) on conflict(key) do update set value=excluded.value').run(key, value); }
function deleteState(db: Database.Database, like: string) { db.prepare('delete from sync_state where key like ?').run(like); }

export function resetBootstrapProgress(db: Database.Database) { deleteState(db, 'bootstrap_%'); }

export function readProgress(db: Database.Database): BootstrapProgress {
  const received = zero();
  for (const e of ALL_ENTITIES) received[e] = Number(getState(db, `bootstrap_received_${e}`) || 0);
  const session = getState(db, 'bootstrap_session');
  const done = getState(db, 'bootstrapped') === '1';
  return { phase: done ? 'done' : session ? 'running' : 'idle', received, expected: session ? (JSON.parse(session) as Session).expected : undefined };
}

function upsertPage(deps: BootstrapDeps, entity: BootstrapEntity, items: any[], session: Session) {
  const { db } = deps;
  if (entity === 'models') {
    const st = db.prepare(`insert into products(id,model_code,name,price_minor,compare_at_minor,active,updated_at) values(?,?,?,?,?,?,?)
      on conflict(id) do update set model_code=excluded.model_code,name=excluded.name,price_minor=excluded.price_minor,compare_at_minor=excluded.compare_at_minor,active=excluded.active,updated_at=excluded.updated_at`);
    // The compare-at price is the price before the shop's offer. A page that does not carry it leaves the piece
    // unmarked rather than failing the bootstrap: an older office still syncs.
    const compareAt = (p: any) => { const raw = p.compare_at_minor ?? p.compareAtMinor; return raw === null || raw === undefined || raw === '' ? null : Number(raw); };
    for (const p of items) st.run(p.id, p.code, p.name, Number(p.base_price_minor || 0), compareAt(p), p.active ? 1 : 0, p.created_at || new Date().toISOString());
  } else if (entity === 'variants') {
    const st = db.prepare(`insert into variants(id,product_id,sku,size,color,barcode,active,price_minor) values(?,?,?,?,?,?,?,?)
      on conflict(id) do update set product_id=excluded.product_id,sku=excluded.sku,size=excluded.size,color=excluded.color,barcode=excluded.barcode,active=excluded.active,price_minor=excluded.price_minor`);
    for (const v of items) {
      // priceMinor in the page payload, price_minor in the table: take whichever is there, and treat
      // absent or null as "no size price" while keeping 0 as a real price.
      const rawPrice = v.priceMinor ?? v.price_minor;
      const sizePrice = rawPrice === null || rawPrice === undefined || rawPrice === '' ? null : Number(rawPrice);
      st.run(v.id, v.model_id, v.sku, v.size, v.color_name, v.barcode || null, v.active ? 1 : 0, Number.isFinite(sizePrice as number) ? sizePrice : null);
    }
  } else if (entity === 'customers') {
    // Two keys can collide: the row id, and the normalized phone. The upsert only knew about the phone, so the office
    // correcting a customer's number (same id, new phone) hit the primary key instead - and a failing row fails the
    // whole bootstrap, so that till never finished its first download. The id is looked at first; the phone upsert is
    // only for a customer this till has not seen.
    const byId = db.prepare('update customers set name=?, phone_normalized=?, phone_last4=?, updated_at=max(updated_at,?) where id=?');
    const byPhone = db.prepare(`insert into customers(id,name,phone_normalized,phone_last4,updated_at) values(?,?,?,?,?)
      on conflict(phone_normalized) do update set name=case when excluded.updated_at>=customers.updated_at then excluded.name else customers.name end,updated_at=max(customers.updated_at,excluded.updated_at)`);
    for (const c of items) {
      const at = c.updated_at || new Date().toISOString();
      try {
        if (byId.run(c.name, c.phone_normalized, c.phone_last4, at, c.id).changes) continue;
        byPhone.run(c.id, c.name, c.phone_normalized, c.phone_last4, at);
      } catch (error) {
        // One customer whose phone now belongs to another row must not stop the download: the rest of the catalogue and
        // every other customer still has to arrive, and the office sees the row it has to fix.
        console.warn('[bootstrap] customer skipped', c.id, (error as Error).message);
      }
    }
  } else if (entity === 'cashboxes') {
    const st = db.prepare(`insert into cashboxes(id,name,branch_id,active,updated_at) values(?,?,?,?,?)
      on conflict(id) do update set name=excluded.name,branch_id=excluded.branch_id,active=excluded.active,updated_at=excluded.updated_at`);
    const at = new Date().toISOString();
    for (const b of items) st.run(b.id, b.name || '', b.branch_id || deps.branchId || null, b.active ? 1 : 0, at);
  } else if (entity === 'settings_versions') {
    // The cloud serves the office's own table: one row per version, several per key, in no promised order. Newest
    // version wins, applied oldest-first exactly as the change feed does it in sync.ts, so a value that arrives in the
    // bootstrap and a value that arrives later through the feed cannot disagree.
    const stValue = db.prepare(`insert into settings(key,value,version,updated_at) values(?,?,?,?)
      on conflict(key) do update set value=excluded.value,version=excluded.version,updated_at=excluded.updated_at
      where excluded.version >= settings.version`);
    const at = new Date().toISOString();
    const ordered = [...items].sort((a, b) => Number(a?.version || 0) - Number(b?.version || 0));
    for (const row of ordered) {
      const key = String(row.key || '');
      if (!key) continue;
      const raw = row.value === undefined || row.value === null ? '' : (typeof row.value === 'string' ? row.value : JSON.stringify(row.value));
      stValue.run(key, raw, Number(row.version || 0), row.created_at || row.updated_at || at);
    }
  } else if (entity === 'setting_definitions') {
    // The definition carries the type and the default the office means, so a key nobody has set still behaves the way
    // the office intended instead of falling back to whatever the till's own code defaults to.
    const stDef = db.prepare(`insert into setting_definitions(key,value_type,min_value,max_value,default_value,updated_at) values(?,?,?,?,?,?)
      on conflict(key) do update set value_type=excluded.value_type,min_value=excluded.min_value,max_value=excluded.max_value,
        default_value=excluded.default_value,updated_at=excluded.updated_at`);
    const at = new Date().toISOString();
    for (const row of items) {
      const key = String(row.key || '');
      if (!key) continue;
      const def = row.default_value === undefined || row.default_value === null ? null : (typeof row.default_value === 'string' ? row.default_value : JSON.stringify(row.default_value));
      stDef.run(key, row.value_type ?? null, row.min_value ?? null, row.max_value ?? null, def, at);
    }
  } else if (entity === 'settings') {
    // A till that installs (or re-installs) after the office set a value would otherwise never hear it: the
    // snapshot cursor sits after those rows, so the change feed never replays them. The snapshot carries both
    // the definitions and the values, which is the only chance this till gets to learn them.
    const stValue = db.prepare(`insert into settings(key,value,version,updated_at) values(?,?,?,?)
      on conflict(key) do update set value=excluded.value,version=excluded.version,updated_at=excluded.updated_at
      where excluded.version >= settings.version`);
    const stDef = db.prepare(`insert into setting_definitions(key,value_type,min_value,max_value,default_value,updated_at) values(?,?,?,?,?,?)
      on conflict(key) do update set value_type=excluded.value_type,min_value=excluded.min_value,max_value=excluded.max_value,
        default_value=excluded.default_value,updated_at=excluded.updated_at`);
    const at = new Date().toISOString();
    // The page carries the value history, several rows per key, and the order is not promised: apply oldest
    // version first so the last write for a key is its highest version, whatever the server sent.
    const ordered = [...items].sort((a, b) => Number(a?.version || 0) - Number(b?.version || 0));
    for (const row of ordered) {
      const key = String(row.key || '');
      if (!key) continue;
      const raw = row.value === undefined || row.value === null ? null : (typeof row.value === 'string' ? row.value : JSON.stringify(row.value));
      if (raw !== null) stValue.run(key, raw, Number(row.version || 0), row.updated_at || at);
      if (row.default_value !== undefined) {
        const def = row.default_value === null ? null : (typeof row.default_value === 'string' ? JSON.stringify(row.default_value) : String(row.default_value));
        stDef.run(key, row.value_type || null, row.min_value === null || row.min_value === undefined ? null : Number(row.min_value),
          row.max_value === null || row.max_value === undefined ? null : Number(row.max_value), def, at);
      }
    }
  } else {
    const unsynced = deps.unsynced?.() ?? new Map<string, number>();
    // Only the quota is refreshed. on_hand on this till is the shelf it has been selling from since it was set up, and
    // every bootstrap used to write the quota over it, so a re-run wiped the branch's own stock back to the cloud's
    // allocation and the counter started selling against a number nobody had counted. A variant that is not here yet
    // starts at the quota, which is the one case where the two numbers really are the same.
    const st = db.prepare(`insert into stock_balances(variant_id,location_id,on_hand,reserved,offline_quota,offline_quota_allocated) values(?,?,?,0,?,?)
      on conflict(variant_id,location_id) do update set offline_quota=excluded.offline_quota, offline_quota_allocated=excluded.offline_quota_allocated`);
    // The bootstrap payload carries what is left, not the allocation, so what is left is the ceiling this till can
    // honestly restore a return up to. The next sync replaces it with the real allocation.
    for (const q of items) { const remaining = Math.max(0, Number(q.quantity || 0) - (unsynced.get(q.variantId) || 0)); st.run(q.variantId, session.locationId, remaining, remaining, remaining); }
  }
}

/** Runs (or resumes) a bootstrap. Resolves when the device is fully loaded and verified; throws on any failure (state is kept for the next attempt). */
export async function runBootstrap(deps: BootstrapDeps): Promise<void> {
  const { db, request, deviceId, branchId } = deps;
  if (getState(db, 'bootstrapped') === '1') return;
  const q = (extra: Record<string, string | number>) => new URLSearchParams({ deviceId, branchId, ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)])) }).toString();
  const report = (p: Partial<BootstrapProgress> & { phase: BootstrapProgress['phase'] }) => deps.onProgress?.({ received: readProgress(db).received, expected: undefined, ...p });

  let session: Session | undefined;
  const stored = getState(db, 'bootstrap_session');
  if (stored) { try { session = JSON.parse(stored) as Session; } catch { session = undefined; } }
  if (!session) {
    resetBootstrapProgress(db);
    const start = await request(`/v1/sync/bootstrap/start?${q({})}`);
    session = { snapshotCursor: Number(start.snapshotCursor), asOf: String(start.asOf), expected: start.counts as Counts, locationId: String(start.location.id), startedAt: new Date().toISOString() };
    db.transaction(() => {
      setState(db, 'bootstrap_session', JSON.stringify(session));
      db.prepare("insert into meta(key,value) values('branch_location_id',?) on conflict(key) do update set value=excluded.value").run(session!.locationId);
    })();
  }

  for (const entity of (deps.entities ?? BOOTSTRAP_ORDER)) {
    if (getState(db, `bootstrap_done_${entity}`) === '1') continue;
    let after = getState(db, `bootstrap_after_${entity}`) || '';
    let received = Number(getState(db, `bootstrap_received_${entity}`) || 0);
    for (;;) {
      report({ phase: 'running', entity, expected: session.expected });
      let page: any;
      try {
        page = await request(`/v1/sync/bootstrap/page?${q({ entity, after, asOf: session.asOf, limit: deps.pageSize ?? 500 })}`);
      } catch (error) {
        // A server that predates this entity answers 400/404. That is not a failed bootstrap: the till keeps
        // trading and simply has no settings from this snapshot, which the settings screen shows plainly.
        const status = Number((error as any)?.status || 0);
        // Mark the entity that was actually refused. This used to set the settings flags whichever of the two was
        // missing, so a server that sent settings but not cashboxes left the settings screen saying the server never
        // sent them, and left cashboxes to be asked for again on every later bootstrap.
        if ((SETTINGS_ENTITIES.includes(entity) || entity === 'cashboxes') && (status === 400 || status === 404)) {
          setState(db, `bootstrap_done_${entity}`, '1');
          if (SETTINGS_ENTITIES.includes(entity)) setState(db, 'bootstrap_settings_unsupported', '1');
          break;
        }
        throw error;
      }
      const items = Array.isArray(page.items) ? page.items : [];
      // guard against a server that does not advance its cursor (would loop forever)
      if (!page.done && (!page.nextAfter || page.nextAfter === after)) throw new Error('BOOTSTRAP_CURSOR_STALLED');
      received += items.length;
      const next = page.done ? '' : String(page.nextAfter);
      db.transaction(() => {
        upsertPage(deps, entity, items, session!);
        setState(db, `bootstrap_received_${entity}`, String(received));
        if (page.done) { setState(db, `bootstrap_done_${entity}`, '1'); deleteState(db, `bootstrap_after_${entity}`); }
        else setState(db, `bootstrap_after_${entity}`, next);
      })();
      if (page.done) break;
      after = next;
    }
  }

  report({ phase: 'verifying', expected: session.expected });
  const received = readProgress(db).received;
  try {
    await request('/v1/sync/bootstrap/complete', { method: 'POST', body: { deviceId, branchId, snapshotCursor: session.snapshotCursor, expected: session.expected, received } });
  } catch (error: any) {
    // the server found a real mismatch: the downloaded data cannot be trusted, start over next attempt
    if (error?.status === 409) resetBootstrapProgress(db);
    throw error;
  }
  db.transaction(() => {
    setState(db, 'cursor', String(session!.snapshotCursor));
    setState(db, 'bootstrapped', '1');
    setState(db, 'bootstrap_at', new Date().toISOString());
    deleteState(db, 'bootstrap_session');
  })();
  report({ phase: 'done', expected: session.expected });
}
