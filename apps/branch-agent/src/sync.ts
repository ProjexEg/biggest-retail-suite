import { db } from './db.js';
import { entitiesFor, runBootstrap, readProgress } from './bootstrap.js';
import { apiUrl, lanUrl, syncBaseUrl, syncTarget, userAgent } from './config.js';
import { onSyncSignal } from './sync-signal.js';
import { refusalOutcomes } from './refusal.js';
import { loadDeviceIdentity, workingBranchId } from './device.js';
import { noteServerTime } from './clock.js';
import { sendHeartbeat } from './heartbeat.js';
import { pushPathFor, syncPathFor } from './sync-url.js';

// The API address ships inside the installer (cloud.config.json), so a fresh install syncs with no setup.
// Read on every cycle, not once at import: the PC registers itself at first sign-in, after the
// process has already started, and the loop has to pick that identity up without a restart.
const identity = () => ({
  deviceId: process.env.BRANCH_DEVICE_ID || '',
  branchId: process.env.BRANCH_ID || '',
  token: process.env.BRANCH_DEVICE_TOKEN || '',
});
let running = false;

// The same two calls, addressed at the cloud or at the shop server on the local network.
const syncPath = (suffix: string) => syncPathFor(syncBaseUrl(), syncTarget(), suffix);

/**
 * Where a push may go, in order. cloud: the internet only, as always. lan: the shop server only.
 * auto: the internet first, then the shop server - so a branch with a dead internet line but a working
 * LAN keeps reporting until the line comes back, and one with neither simply queues as it does now.
 */
function pushTargets(): Array<{ base: string; kind: 'cloud' | 'lan' }> {
  // The cloud serves the sync contract under /v1 (see sync-url.ts). The push used to be built as `${base}/sync/push`,
  // which the API answers 404 NOT_FOUND: the sale stayed on the PC, went to `failed` and then `blocked`, and the till
  // never pulled either because that throw came before the pull. One rule for both calls now.
  const cloud = { base: apiUrl(), kind: 'cloud' as const };
  const lan = { base: lanUrl(), kind: 'lan' as const };
  if (syncTarget() === 'lan') return lan.base ? [lan] : [];
  if (syncTarget() === 'auto') return [cloud, ...(lan.base ? [lan] : [])].filter((t) => t.base);
  return cloud.base ? [cloud] : [];
}

function setState(key: string, value: string) {
  db.prepare("insert into sync_state(key,value) values(?,?) on conflict(key) do update set value=excluded.value").run(key, value);
}
function getState(key: string) {
  return (db.prepare('select value from sync_state where key=?').get(key) as any)?.value as string | undefined;
}
function requestOptions(extra: RequestInit = {}): RequestInit {
  return { ...extra, signal: AbortSignal.timeout(25_000), headers: { 'content-type': 'application/json', 'x-device-token': identity().token, ...(extra.headers || {}) } };
}
async function jsonRequest(url: string, options: RequestInit = {}) {
  const response = await fetch(url, requestOptions(options));
  // Every answer carries the server's clock: that is how the till knows its own PC is wrong.
  noteServerTime(response.headers.get('date'));
  const body = await response.json().catch(() => ({})) as any;
  if (!response.ok) throw Object.assign(new Error(body.message || body.error || `HTTP ${response.status}`), { status: response.status, body });
  return body;
}

/**
 * Where the catalogue may be downloaded from, in order. The shop server answers the same three endpoints from its
 * own database, so a branch with no internet can still install a till: cloud first then the LAN in auto, the LAN
 * alone when the branch is set to it.
 */
function bootstrapBases(): string[] {
  const lanBase = lanUrl() ? `${lanUrl()}/v1/lan` : '';
  const target = syncTarget();
  if (target === 'lan') return lanBase ? [lanBase] : [];
  if (target === 'auto') return lanBase ? [apiUrl(), lanBase] : [apiUrl()];
  return [apiUrl()];
}

async function bootstrap() {
  if (getState('bootstrapped') === '1') return;
  const { deviceId, branchId: ownBranchId } = identity();
  // A company-wide account has no branch of its own, but the device must still name the place it works from: the
  // API refuses a branch-less device with 400 on every bootstrap and heartbeat, and the admin then shows it as a
  // permanently stale row. The context already resolved that place, so the device uses its branch.
  const contextBranchId = (() => {
    try {
      const row = (db.prepare("select value from meta where key='branch_context'").get() as any)?.value;
      return row ? String(JSON.parse(row)?.branch?.id || '') : '';
    } catch { return ''; }
  })();
  const branchId = ownBranchId || contextBranchId;
  const bases = bootstrapBases();
  if (!bases.length) throw new Error('no bootstrap destination configured');
  // A failure on the first destination is only final if the server answered it; a network failure moves on.
  let lastError: unknown = null;
  for (const base of bases) {
    try {
      await runBootstrapOnce(base, deviceId, branchId);
      return;
    } catch (error) {
      lastError = error;
      const status = (error as any)?.status;
      const offline = typeof status !== 'number' || status >= 500 || /fetch failed|timeout|network|ECONN|ENOTFOUND/i.test(`${(error as any)?.code} ${(error as Error).message}`);
      if (!offline) throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('BOOTSTRAP_UNREACHABLE');
}

async function runBootstrapOnce(base: string, deviceId: string, branchId: string) {
  await runBootstrap({
    db, deviceId, branchId,
    // Which entity names this server serves: the LAN server says `settings`, the cloud says `setting_definitions`
    // plus `settings_versions`. Asking the wrong one is answered 400 and the till quietly comes up with no settings.
    entities: entitiesFor(base),
    // The shop server serves the same bootstrap under /v1/lan/sync/bootstrap; the cloud serves it under
    // /v1/sync/bootstrap. The base says which one this is, so the path is adjusted rather than duplicated.
    request: (path, init) => {
      const url = base.endsWith('/v1/lan') ? `${base}${path.replace(/^\/v1\/sync/, '/sync')}` : `${base}${path}`;
      return jsonRequest(url, init?.body === undefined ? { method: init?.method } : { method: init?.method || 'POST', body: JSON.stringify(init.body) });
    },
    unsynced: unsyncedNetSales,
    onProgress: (p) => setState('bootstrap_progress', JSON.stringify(p)),
  });
  const done = readProgress(db).received;
  console.log(`[sync] branch bootstrap completed and verified: ${done.models} models, ${done.variants} variants, ${done.customers} customers, ${done.quotas} offline quotas`);
}

/** How many refusals of the same kind before the till stops asking. Five cycles is long enough to ride out a
 *  restart or a wrong clock, short enough that a revoked device is visible within minutes. */
const REFUSALS_BEFORE_GIVING_UP = 5;

function recordFailedEvents(events: any[], error: Error) {
  const now = Date.now();
  // A refusal is final by design: the event is never re-routed to another server. But retrying a refused event
  // for ever hides the problem behind a bar the operator has to notice, so after a few refusals of the same kind
  // the till stops asking and says plainly that this machine is not authorised and needs re-provisioning.
  const refusal = [401, 403].includes(Number((error as any)?.status));
  // An event that keeps failing becomes 'blocked', never forgotten: it keeps retrying on a slow
  // cadence (30 minutes) and stays in the pending count, so the till can never claim to be up to date
  // while a sale is still sitting here.
  const update = refusal
    ? db.prepare(`update outbox set status=case when attempts+1>=? then 'rejected' else 'failed' end,
        attempts=attempts+1,last_error=?,next_attempt_at=? where id=?`)
    : db.prepare(`update outbox set status=case when attempts+1>=10 then 'blocked' else 'failed' end,
        attempts=attempts+1,last_error=?,next_attempt_at=? where id=?`);
  const tx = db.transaction(() => {
    for (const event of events) {
      const current = db.prepare('select attempts from outbox where id=?').get(event.id) as any;
      const attempts = Number(current?.attempts || 0) + 1;
      const delay = attempts >= 10 ? 1800 : Math.min(600, 5 * Math.pow(2, Math.min(7, attempts)));
      const reason = refusal && attempts >= REFUSALS_BEFORE_GIVING_UP
        ? `الجهاز مش مصرح له على السيرفر (${error.message.slice(0,80)}) — مش هيتبعت تاني. لازم حد يعيد تسجيل الجهاز من الإدارة.`
        : error.message.slice(0,500);
      if (refusal) update.run(REFUSALS_BEFORE_GIVING_UP, reason, new Date(now+delay*1000).toISOString(), event.id);
      else update.run(reason, new Date(now+delay*1000).toISOString(), event.id);
    }
  });
  tx();
}

// A shop that was offline for a week comes back with thousands of events. One batch of a hundred per
// cycle would take an hour; this drains up to twenty batches (2,000 events) per cycle, oldest first, so
// order is kept and nothing waits behind a slow loop. The server is idempotent by event id, so a batch
// sent twice after a timeout cannot post a sale twice.
const PUSH_BATCH = 100;
const PUSH_BATCHES_PER_CYCLE = 20;

async function pushBatchTo(target: { base: string; kind: 'cloud' | 'lan' }, events: any[]): Promise<any> {
  const answer: any = await jsonRequest(pushPathFor(target.base, target.kind), {
    method: 'POST',
    body: JSON.stringify({ deviceId: identity().deviceId, branchId: identity().branchId, events: events.map((e) => {
      const payload = JSON.parse(e.payload);
      // Events queued before this PC had an identity carry the placeholder 'device-local'. The server
      // files them under the device that authenticated the push, but the payload should not keep a name
      // that belongs to no machine: stamp the real one as it leaves.
      if (payload && typeof payload === 'object' && ('deviceId' in payload) && (!payload.deviceId || payload.deviceId === 'device-local') && identity().deviceId) {
        payload.deviceId = identity().deviceId;
      }
      return { id: e.id, type: e.event_type, payload, createdAt: e.created_at };
    }) }),
  });
  recordFlags(answer);
  return answer;
}

/** Records what the cloud flagged about the events this device just pushed, by event id, never by message text. */
export function recordFlags(answer: any): number {
  const flags = Array.isArray(answer?.flags) ? answer.flags : [];
  const mark = db.prepare('insert into sale_flags(invoice_no,reason,flagged_at) values(?,?,?) on conflict(invoice_no) do update set reason=excluded.reason,flagged_at=excluded.flagged_at');
  let recorded = 0;
  // The cloud names the invoice itself (`conflicts`), the shop server names the event that raised it (`flags`).
  // Reading only one of the two shapes left a sale the cloud had flagged with nothing on the till's screen.
  for (const conflict of (Array.isArray(answer?.conflicts) ? answer.conflicts : [])) {
    const invoice = String(conflict?.invoiceNo || '').trim();
    if (!invoice) continue;
    mark.run(invoice, String(conflict?.reason || 'الفاتورة اتعلّمت عند المزامنة — راجعها مع الإدارة.').slice(0, 200), new Date().toISOString());
    recorded += 1;
  }
  for (const flag of flags) {
    const eventId = String(flag?.eventId || flag?.event_id || flag?.id || '').trim();
    if (!eventId) continue;
    const row = db.prepare('select event_type,payload from outbox where id=?').get(eventId) as any;
    if (!row || row.event_type !== 'sale.posted') continue;
    let payload: any = {};
    try { payload = JSON.parse(row.payload); } catch { continue; }
    const invoice = String(payload?.invoiceNo || '').trim();
    if (!invoice) continue;
    mark.run(invoice, String(flag?.reason || 'الفاتورة اتعلّمت عند المزامنة — راجعها مع الإدارة.').slice(0, 200), new Date().toISOString());
    recorded += 1;
  }
  return recorded;
}

async function pushBatch(): Promise<{ sent: number; more: boolean }> {
  const events = db.prepare(`select id,event_type,payload,created_at from outbox
    where status in ('pending','failed','blocked') and (next_attempt_at is null or next_attempt_at<=?) order by created_at limit ?`)
    .all(new Date().toISOString(), PUSH_BATCH) as any[];
  if (!events.length) return { sent: 0, more: false };
  try {
    // Try each allowed destination in order; a network failure moves to the next one, and a rejection
    // from the first that answers is treated as final so an event is never sent twice on purpose.
    const targets = pushTargets();
    if (!targets.length) throw new Error('no sync destination configured');
    let delivered = false;
    let lastError: unknown = null;
    let answer: any = null;
    for (const target of targets) {
      try { answer = await pushBatchTo(target, events); delivered = true; break; }
      catch (error) {
        lastError = error;
        const status = (error as any)?.status;
        const offline = typeof status !== 'number' || status >= 500 || /fetch failed|timeout|network|ECONN|ENOTFOUND/i.test(`${(error as any)?.code} ${(error as Error).message}`);
        if (!offline) throw error;
      }
    }
    if (!delivered) throw lastError instanceof Error ? lastError : new Error('SYNC_UNREACHABLE');
    // An answer is only an acknowledgement for what the server actually applied. Anything it refused -
    // an event type it has no handler for, a sale it cannot find, a table it does not have - stays in the
    // queue with the server's own reason, so the till shows it in the issues bar instead of forgetting it.
    // A refusal that no amount of waiting will fix is kept on the issues bar as 'rejected' and taken out of the
    // retry loop; everything else keeps its hourly retry, because the office may still fix what stopped it.
    // An answer that does not say what was refused is not an answer that everything was applied. Both servers build
    // this list (the cloud API and the shop server), so its absence means the contract drifted - and reading that as
    // «all delivered» is how a queue empties over work that never landed. The batch stays queued and the till says so.
    if (!Array.isArray(answer?.refused)) throw Object.assign(new Error('رد السيرفر مش بيقول إيه اللي اتطبق — الدفعة هتفضل في الطابور.'), { status: 502, code: 'SYNC_ANSWER_INCOMPLETE' });
    const refused = refusalOutcomes(answer.refused);
    const mark = db.prepare("update outbox set status='synced',last_error=null,next_attempt_at=null where id=?");
    const keep = db.prepare("update outbox set status='blocked',last_error=?,attempts=attempts+1,next_attempt_at=? where id=?");
    const reject = db.prepare("update outbox set status='rejected',last_error=?,attempts=attempts+1,next_attempt_at=null where id=?");
    const retryAt = new Date(Date.now() + 3_600_000).toISOString();
    const tx = db.transaction(() => events.forEach((event) => {
      const refusal = refused.get(event.id);
      if (!refusal) mark.run(event.id);
      else if (refusal.permanent) reject.run(refusal.reason, event.id);
      else keep.run(refusal.reason, retryAt, event.id);
    }));
    tx();
    return { sent: events.length - refused.size, more: events.length === PUSH_BATCH };
  } catch (error) {
    recordFailedEvents(events,error as Error);
    throw error;
  }
}

async function pushPending(): Promise<boolean> {
  let pushed = 0;
  for (let batch = 0; batch < PUSH_BATCHES_PER_CYCLE; batch++) {
    const result = await pushBatch();
    pushed += result.sent;
    if (!result.more) break;
  }
  return pushed > 0;
}

// Net quantity per variant that was sold/returned locally but is NOT yet confirmed by the server. A quota pulled from the cloud does
// not include these yet, so they must be subtracted or the branch could oversell right after a pull.
function unsyncedNetSales(): Map<string, number> {
  const net = new Map<string, number>();
  const rows = db.prepare("select event_type,payload from outbox where status in ('pending','failed','blocked') and event_type in ('sale.posted','return.posted')").all() as any[];
  for (const row of rows) {
    let payload: any; try { payload = JSON.parse(row.payload); } catch { continue; }
    const sign = row.event_type === 'sale.posted' ? 1 : -1;
    for (const line of payload.lines || []) net.set(line.variantId, (net.get(line.variantId) || 0) + sign * Number(line.quantity || 0));
  }
  return net;
}

export function applyChanges(changes: any[], locationId: string) {
  const product = db.prepare(`insert into products(id,model_code,name,price_minor,compare_at_minor,active,updated_at) values(?,?,?,?,?,?,?)
    on conflict(id) do update set model_code=excluded.model_code,name=excluded.name,price_minor=excluded.price_minor,compare_at_minor=excluded.compare_at_minor,active=excluded.active,updated_at=excluded.updated_at`);
  // A size may carry its own price; when it does not, the product price is used at ring-up.
  const variant = db.prepare(`insert into variants(id,product_id,sku,size,color,barcode,active,price_minor) values(?,?,?,?,?,?,?,?)
    on conflict(id) do update set product_id=excluded.product_id,sku=excluded.sku,size=excluded.size,color=excluded.color,barcode=excluded.barcode,active=excluded.active,price_minor=excluded.price_minor`);
  // The downloaded figure seeds a new row and afterwards only moves the quota. The physical count on the
  // branch's own shelf belongs to the branch: a pull must not put back stock already sold offline.
  // The third number is the allocation itself: the ceiling a return may restore the quota back up to.
  const stock = db.prepare(`insert into stock_balances(variant_id,location_id,on_hand,reserved,offline_quota,offline_quota_allocated) values(?,?,?,0,?,?)
    on conflict(variant_id,location_id) do update set offline_quota=excluded.offline_quota, offline_quota_allocated=excluded.offline_quota_allocated`);
  const supplier = db.prepare(`insert into suppliers(id,name,phone,active,updated_at) values(?,?,?,?,?)
    on conflict(id) do update set name=excluded.name,phone=excluded.phone,active=excluded.active,updated_at=excluded.updated_at`);
  const customer = db.prepare(`insert into customers(id,name,phone_normalized,phone_last4,updated_at) values(?,?,?,?,?)
    on conflict(phone_normalized) do update set name=case when excluded.updated_at>=customers.updated_at then excluded.name else customers.name end,updated_at=max(customers.updated_at,excluded.updated_at)`);
  const settingDefinition = db.prepare(`insert into setting_definitions(key,value_type,min_value,max_value,default_value,updated_at) values(?,?,?,?,?,?)
    on conflict(key) do update set value_type=excluded.value_type,min_value=excluded.min_value,max_value=excluded.max_value,
      default_value=excluded.default_value,updated_at=excluded.updated_at
    where excluded.updated_at>=setting_definitions.updated_at`);
  const unsynced = unsyncedNetSales();
  for (const change of changes) {
    const p = change.payload || {};
    if (change.entity === 'models') {
      if (change.operation === 'DELETE') db.prepare('update products set active=0,updated_at=? where id=?').run(new Date().toISOString(),change.entity_id);
      else product.run(p.id,p.code,p.name,Number(p.base_price_minor||0),
        (p.compare_at_minor ?? p.compareAtMinor) === null || (p.compare_at_minor ?? p.compareAtMinor) === undefined ? null : Number(p.compare_at_minor ?? p.compareAtMinor),
        p.active?1:0,p.created_at||new Date().toISOString());
    } else if (change.entity === 'settings_versions') {
      const key = String(p.key || '');
      if (change.operation === 'DELETE') {
        // The office removed a value. The till keeps only the latest value, so the row goes and the till falls
        // back to the definition's default until the office sets a value again. Re-applying the deleted row,
        // which is what an upsert would do with a DELETE payload, would leave the till enforcing a value the
        // office has withdrawn.
        db.prepare('delete from settings where key=? and version<=?').run(key, Number(p.version || 0));
      } else {
        // Only a newer version wins: the feed can replay an older row after a reconnect.
        const raw = p.value === undefined || p.value === null ? '' : (typeof p.value === 'string' ? p.value : JSON.stringify(p.value));
        db.prepare(`insert into settings(key,value,version,updated_at) values(?,?,?,?)
          on conflict(key) do update set value=excluded.value,version=excluded.version,updated_at=excluded.updated_at
          where excluded.version >= settings.version`).run(key, raw, Number(p.version || 0), p.created_at || new Date().toISOString());
      }
    } else if (change.entity === 'setting_definitions') {
      // The definition carries the default the office means. Its default_value is jsonb, so a text setting
      // arrives as a JSON string (quoted) and a number or boolean arrives bare; the till strips the quotes
      // when it reads it.
      if (change.operation === 'DELETE') db.prepare('delete from setting_definitions where key=?').run(String(p.key || ''));
      else settingDefinition.run(
        String(p.key || ''),
        p.value_type === undefined || p.value_type === null ? null : String(p.value_type),
        p.min_value === undefined || p.min_value === null ? null : Number(p.min_value),
        p.max_value === undefined || p.max_value === null ? null : Number(p.max_value),
        p.default_value === undefined || p.default_value === null ? null : (typeof p.default_value === 'string' ? JSON.stringify(p.default_value) : String(p.default_value)),
        p.created_at || new Date().toISOString());
    } else if (change.entity === 'suppliers') {
      if (change.operation === 'DELETE') db.prepare('update suppliers set active=0,updated_at=? where id=?').run(new Date().toISOString(), change.entity_id);
      else supplier.run(p.id, p.name || '', p.phone || null, p.active ? 1 : 0, p.updated_at || new Date().toISOString());
    } else if (change.entity === 'variants') {
      if (change.operation === 'DELETE') db.prepare('update variants set active=0 where id=?').run(change.entity_id);
      else {
        // The feed names it priceMinor (camelCase); the database column is price_minor. Absent or null
        // means the size has no price of its own and the product price is used. Zero is a real price.
        const raw = p.priceMinor ?? p.price_minor;
        const sizePrice = raw === null || raw === undefined || raw === '' ? null : Number(raw);
        variant.run(p.id,p.model_id,p.sku,p.size,p.color_name,p.barcode||null,p.active?1:0,Number.isFinite(sizePrice as number) ? sizePrice : null);
      }
    } else if (change.entity === 'branch_offline_quotas') {
      // The feed is the whole company's, and a quota belongs to ONE branch. Applying another branch's row here wrote
      // its remaining quantity onto this till's shelf: a variant this branch never received became sellable with the
      // other branch's number, and the sale then reached the cloud against a location that never held it.
      //
      // The branch is resolved the way the rest of the app resolves it (the sign-in's branch, then the cached
      // context, then the provisioned identity) - reading meta.branch_id alone left the guard switched off on a
      // till that was set up company-wide, which is exactly when the wrong row used to land. A till that still
      // cannot name its branch skips the quota instead of applying one: a quota is stock it may sell, and skipping
      // leaves the shelf as it was.
      const ownBranch = workingBranchId(null);
      if (!ownBranch || !p.branch_id || String(p.branch_id) !== ownBranch) continue;
      if (change.operation === 'DELETE' || (p.valid_until && new Date(p.valid_until).getTime()<=Date.now())) stock.run(p.variant_id,locationId,0,0,0);
      else { const remaining=Math.max(0,Number(p.allocated||0)-Number(p.consumed||0)-(unsynced.get(p.variant_id)||0)); stock.run(p.variant_id,locationId,remaining,remaining,Math.max(0,Number(p.allocated||0))); }
    } else if (change.entity === 'cashboxes') {
      if (change.operation === 'DELETE') db.prepare('update cashboxes set active=0,updated_at=? where id=?').run(new Date().toISOString(), change.entity_id);
      else db.prepare(`insert into cashboxes(id,name,branch_id,active,updated_at) values(?,?,?,?,?)
        on conflict(id) do update set name=excluded.name,branch_id=excluded.branch_id,active=excluded.active,updated_at=excluded.updated_at`)
        .run(p.id, p.name || '', p.branch_id || null, p.active ? 1 : 0, p.updated_at || new Date().toISOString());
    } else if (change.entity === 'customers') {
      // a customer merged into another one (migration 0028) disappears from the branch list; its phone resolves to the survivor
      if (change.operation === 'DELETE' || p.merged_into) db.prepare('delete from customers where id=?').run(change.entity_id);
      else customer.run(p.id,p.name,p.phone_normalized,p.phone_last4,p.updated_at||new Date().toISOString());
    }
  }
}

async function pullChanges(): Promise<boolean> {
  const locationId = (db.prepare("select value from meta where key='branch_location_id'").get() as any)?.value;
  if (!locationId) throw new Error('Branch location is not provisioned');
  let applied = 0;
  // drain the whole backlog (500 changes per request) instead of one batch per cycle
  for (let batch = 0; batch < 200; batch++) {
    const cursor = Number(getState('cursor') || 0);
    const { deviceId } = identity();
    const result = await jsonRequest(syncPath(`/sync/pull?deviceId=${encodeURIComponent(deviceId)}&cursor=${cursor}`), { headers: { 'x-device-token': identity().token } });
    const changes = result.changes || [];
    db.transaction(() => {
      applyChanges(changes, locationId);
      if (result.nextCursor !== undefined) setState('cursor', String(result.nextCursor));
    })();
    applied += changes.length;
    if (changes.length < 500) return applied > 0;
  }
  return applied > 0;
}

// How often the till talks to the server.
//
// The loop is deliberately lazy: a quiet till must not spend the day asking "anything new?".
//   - after a push or a pull that moved something: 15s (there is probably more to collect)
//   - quiet: the wait doubles from 1 minute up to 10 minutes, so a till that is on all day
//     makes about 150 requests instead of 1,400
//   - failing (no internet): backs off to 5 minutes instead of retrying every 15s
//   - a local sale/return/shift/attendance/customer write wakes the loop at once, so the
//     long quiet wait never delays real work
const ACTIVE_DELAY_MS = 15_000;
const IDLE_DELAY_MIN_MS = 60_000;
const IDLE_DELAY_MAX_MS = 600_000;
const ERROR_DELAY_MIN_MS = 30_000;
const ERROR_DELAY_MAX_MS = 300_000;

async function syncOnce(): Promise<boolean> {
  loadDeviceIdentity(); // the PC may have provisioned itself after this process started
  const { deviceId, branchId, token } = identity();
  if (running || !syncBaseUrl() || !deviceId || !branchId || !token) return false;
  running = true;
  try {
    // A catalogue download that fails must never stop a sale from going up: pushing what the branch
    // already took comes first, the download retries on the next tick.
    try { await bootstrap(); } catch (error) { setState('bootstrap_error', (error as Error).message.slice(0, 300)); }
    const pushed = await pushPending();
    const pulled = await pullChanges();
    // What this till enforces about the office's settings goes up with the cycle, so a device screen can show a
    // till that never heard a setting instead of leaving it to be guessed from its behaviour.
    void sendHeartbeat();
    setState('last_success',new Date().toISOString());
    return pushed || pulled;
  } catch (error) {
    console.error('[sync]',(error as Error).message);
    setState('last_error',(error as Error).message.slice(0,500));
    setState('last_attempt',new Date().toISOString());
    // Not "work was done": returning true here reset the backoff and re-armed the fast tick, so a branch that could
    // not reach the website tried again every 15 seconds for as long as the outage lasted.
    return false;
  } finally { running = false; }
}

export function startSync() {
  // A restart is a fresh line to the server, so the first cycle must not sit out a backoff this machine set while
  // the internet was down: the event waits for its `next_attempt_at`, the loop finds nothing to send, and a shop
  // that just came back online watches a sale sit for a minute over a working connection (measured: ~70s).
  // Only the retryable states are released; the attempt count stays, so a queue that keeps failing still walks
  // to 'blocked' on its own schedule, and 'rejected' is never retried.
  try {
    const released = db.prepare("update outbox set next_attempt_at=null where status in ('pending','failed') and next_attempt_at is not null").run();
    if (released.changes) console.log(`[sync] ${released.changes} queued event(s) released for the first attempt after this start`);
  } catch (error) { console.error('[sync] could not release the queue for the first attempt:', (error as Error).message); }
  let timer: NodeJS.Timeout | null = null;
  let idleDelay = IDLE_DELAY_MIN_MS;
  let errorDelay = ERROR_DELAY_MIN_MS;
  let running = false;

  const schedule = (delay: number) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { void tick(); }, Math.max(1_000, delay));
  };

  const tick = async () => {
    if (running) return;
    running = true;
    let hadWork = false;
    try {
      hadWork = await syncOnce();
      errorDelay = ERROR_DELAY_MIN_MS;
    } catch {
      hadWork = false;
    } finally {
      running = false;
    }
    if (hadWork) {
      idleDelay = IDLE_DELAY_MIN_MS;
      schedule(ACTIVE_DELAY_MS);
      return;
    }
    const lastError = getState('last_error');
    const lastAttempt = getState('last_attempt');
    const failed = Boolean(lastError && lastAttempt && lastAttempt >= (getState('last_success') || ''));
    if (failed) {
      schedule(errorDelay);
      errorDelay = Math.min(ERROR_DELAY_MAX_MS, errorDelay * 2);
      return;
    }
    schedule(idleDelay);
    idleDelay = Math.min(IDLE_DELAY_MAX_MS, idleDelay * 2);
  };

  // A sale, a return, a shift or an attendance punch wakes the loop straight away.
  let pendingWake = false;
  onSyncSignal(() => {
    if (running) { pendingWake = true; return; }
    idleDelay = IDLE_DELAY_MIN_MS;
    errorDelay = ERROR_DELAY_MIN_MS;
    schedule(800);
  });
  setInterval(() => {
    if (!pendingWake) return;
    pendingWake = false;
    if (!running) { idleDelay = IDLE_DELAY_MIN_MS; schedule(800); }
  }, 5_000);

  void tick();
}
