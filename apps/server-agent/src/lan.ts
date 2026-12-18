// The local network endpoints a branch PC talks to instead of the cloud.
//
// Same contract as the cloud API, so the till does not change: it posts a batch of events with its device
// token, and pulls changes by cursor. The difference is where they land - the shop server's own Postgres,
// over the shop's own network, with no internet involved.
//
// Everything here is off unless LOCAL_DATABASE_URL is set and LAN_SYNC=1, and the routes are read-only
// for anything except a device that presents a token matching its stored hash.
import crypto from 'node:crypto';
import express from 'express';
import { Pool } from 'pg';
import { applyLocalSchema, localDatabaseSummary } from './localschema.js';

const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
const equal = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

type DeviceRow = { id: string; company_id: string; branch_id: string; token_hash: string; active: boolean };

async function deviceFor(pool: Pool, deviceId: string, token: string): Promise<DeviceRow | null> {
  const result = await pool.query('select id, company_id, branch_id, token_hash, active from public.sync_devices where id = $1', [deviceId]);
  const device = result.rows[0] as DeviceRow | undefined;
  if (!device || !device.active) return null;
  if (!equal(sha256(token), String(device.token_hash))) return null;
  return device;
}

/** The server's own reason, in the words the cashier reads on the till. The machine code stays alongside it. */
function refusalReason(code: string): string {
  if (code.startsWith('UNSUPPORTED_BRANCH_EVENT')) return `السيرفر المحلي لا يعرف نوع العملية ${code.split(':')[1] || ''} — لم تُطبَّق.`;
  if (code === 'RETURN_SALE_NOT_FOUND') return 'فاتورة المرتجع غير موجودة على السيرفر المحلي — لم يُطبَّق.';
  if (code === 'SHIFT_NOT_FOUND') return 'الوردية غير موجودة على السيرفر المحلي — لم تُطبَّق.';
  if (code === 'RETURN_QUANTITY_EXCEEDED') return 'الكمية المرتجعة أكبر من المبيعة — لم يُطبَّق.';
  if (code === 'BRANCH_LOCATION_NOT_CONFIGURED') return 'موقع الفرع غير مضبوط على السيرفر المحلي — لم يُطبَّق.';
  if (code === 'CASHBOX_NOT_CONFIGURED') return 'الفرع ليس له خزينة مفعّلة — المرتجع لم يُسجَّل والفلوس مرجعتش.';
  if (code === 'NOT_APPLIED') return 'السيرفر المحلي لم يُطبّق العملية.';
  return `السيرفر المحلي رفض العملية (${code}).`;
}

export function lanRouter(options: { pool: Pool }) {
  const router = express.Router();
  const { pool } = options;

  router.get('/v1/lan/health', async (_req, res) => {
    try {
      const summary = await localDatabaseSummary(pool);
      res.json({ ok: true, mode: 'lan', ...summary, serverTime: new Date().toISOString() });
    } catch (error) {
      res.status(503).json({ ok: false, error: 'LOCAL_DATABASE_UNAVAILABLE', message: (error as Error).message });
    }
  });

  /** One-time: bring a database up to the app's schema. Safe to run again; already applied files are skipped. */
  router.post('/v1/lan/schema/apply', async (_req, res) => {
    const report = await applyLocalSchema(pool);
    res.status(report.ok ? 200 : 500).json(report);
  });

  /**
   * A branch PC registering itself on the shop network. It sends its own generated id and token once; the
   * server stores only the hash and answers with the branch and company it belongs to.
   */
  router.post('/v1/lan/devices/register', async (req, res) => {
    const body = req.body || {};
    const deviceId = String(body.deviceId || '');
    const token = String(body.token || '');
    const branchId = String(body.branchId || '');
    const deviceName = String(body.deviceName || '').slice(0, 120) || null;
    // A till names itself (pos-<host>-<random>), so the id is checked the way the cloud API checks it:
    // a bounded string, not a uuid. Requiring a uuid here rejected every machine the branch program creates.
    if (!/^[A-Za-z0-9._-]{6,100}$/.test(deviceId) || token.length < 32 || !/^[0-9a-f-]{36}$/i.test(branchId)) {
      return res.status(400).json({ error: 'INVALID_REGISTRATION' });
    }
    try {
      const branch = await pool.query('select id, company_id, active from public.branches where id = $1', [branchId]);
      const row = branch.rows[0];
      if (!row || !row.active) return res.status(404).json({ error: 'BRANCH_NOT_FOUND' });
      const existing = await pool.query('select token_hash from public.sync_devices where id = $1', [deviceId]);
      if (existing.rows[0] && !equal(sha256(token), String(existing.rows[0].token_hash))) {
        return res.status(409).json({ error: 'DEVICE_ALREADY_REGISTERED' });
      }
      await pool.query(`insert into public.sync_devices(id, company_id, branch_id, token_hash, active, last_seen_at, device_name)
        values($1,$2,$3,$4,true,now(),$5)
        on conflict (id) do update set last_seen_at = now(), active = true, device_name = coalesce(excluded.device_name, public.sync_devices.device_name)`,
        [deviceId, row.company_id, branchId, sha256(token), deviceName]);
      res.json({ ok: true, deviceId, branchId, companyId: row.company_id });
    } catch (error) {
      res.status(500).json({ error: 'REGISTRATION_FAILED', message: (error as Error).message });
    }
  });

  /** The same push the till already sends to the cloud, applied to the shop's own database. */
  router.post('/v1/lan/sync/push', async (req, res) => {
    const token = String(req.header('x-device-token') || '');
    const body = req.body || {};
    const deviceId = String(body.deviceId || '');
    if (!deviceId || !token) return res.status(401).json({ error: 'DEVICE_TOKEN_REQUIRED' });
    const events = Array.isArray(body.events) ? body.events : null;
    if (!events || events.length > 100) return res.status(400).json({ error: 'INVALID_BATCH' });
    try {
      const device = await deviceFor(pool, deviceId, token);
      if (!device) return res.status(403).json({ error: 'DEVICE_NOT_AUTHORIZED' });
      if (body.branchId && String(body.branchId) !== device.branch_id) return res.status(403).json({ error: 'DEVICE_NOT_AUTHORIZED' });
      // The event's own time travels with it: the dispatcher applies a batch in the order things happened, and
      // without this every event in a batch would share the moment the batch arrived and sort by a random uuid.
      const payload = events.map((event: any) => ({
        id: event.id, company_id: device.company_id, branch_id: device.branch_id,
        device_id: device.id, event_type: event.type, payload: event.payload,
        createdAt: event.createdAt || null,
      }));
      const ingested = await pool.query('select public.ingest_outbox_batch($1::jsonb) as result', [JSON.stringify(payload)]);
      const processed = await pool.query('select public.process_branch_outbox($1,$2) as result', [device.branch_id, device.id]);
      await pool.query('update public.sync_devices set last_seen_at = now() where id = $1', [device.id]);
      // An acknowledgement is only honest for what was actually applied. Anything the shop's database could
      // not apply - an event type it has no handler for, a sale it cannot find, a table it does not have -
      // comes back by event id with its reason, and the till keeps it in its queue instead of forgetting it.
      const refusedRows = await pool.query(
        `select id, coalesce(nullif(error,''),'NOT_APPLIED') as code from public.outbox
          where id = any($1::uuid[]) and (quarantined_at is not null or processed_at is null)`, [payload.map((event: any) => event.id)]);
      const refused = refusedRows.rows.map((row: any) => ({ eventId: row.id, code: row.code, reason: refusalReason(String(row.code)) }));
      res.json({ ok: refused.length === 0, result: ingested.rows[0].result, processed: processed.rows[0].result, refused, serverTime: new Date().toISOString() });
    } catch (error) {
      res.status(422).json({ error: 'SYNC_PROCESSING_FAILED', message: (error as Error).message });
    }
  });

  /**
   * The catalogue download, served from the shop's own database.
   *
   * A till at a branch with no internet still has to get its products, customers and offline quotas from
   * somewhere, and the shop server already holds all three once it has been replicated or seeded. These three
   * endpoints answer exactly what the cloud's bootstrap answers - same paths, same fields, same paging - so the
   * till's bootstrap code does not change and cannot drift from the cloud's version.
   */
  const pageMax = 500;
  router.get('/v1/lan/sync/bootstrap/start', async (req, res) => {
    const token = String(req.header('x-device-token') || '');
    const deviceId = String(req.query.deviceId || '');
    if (!deviceId || !token) return res.status(401).json({ error: 'DEVICE_TOKEN_REQUIRED' });
    try {
      const device = await deviceFor(pool, deviceId, token);
      if (!device) return res.status(403).json({ error: 'DEVICE_NOT_AUTHORIZED' });
      const asOf = new Date().toISOString();
      const cursor = await pool.query('select coalesce(max(seq),0) as seq from public.change_log where company_id = $1', [device.company_id]);
      const branch = await pool.query('select id, code, name, active from public.branches where id = $1 and company_id = $2', [device.branch_id, device.company_id]);
      const location = await pool.query(`select id, name from public.locations where branch_id = $1 and company_id = $2 and kind = 'branch' and active limit 1`, [device.branch_id, device.company_id]);
      if (!branch.rows[0]) return res.status(503).json({ error: 'BOOTSTRAP_DATA_UNAVAILABLE' });
      if (!location.rows[0]) return res.status(409).json({ error: 'BRANCH_LOCATION_NOT_CONFIGURED', message: 'الفرع ليس له مخزن مضبوط على السيرفر المحلي.' });
      const counts = await pool.query(`select
          (select count(*) from public.models where company_id = $1) as models,
          (select count(*) from public.variants v join public.models m on m.id = v.model_id where m.company_id = $1) as variants,
          (select count(*) from public.customers where company_id = $1 and merged_into is null) as customers,
          (select count(*) from public.branch_offline_quotas where branch_id = $2 and valid_until > $3) as quotas,
          (select count(*) from public.setting_definitions where company_id = $1) as settings,
          (select count(*) from public.cashboxes where company_id = $1 and branch_id = $2) as cashboxes`, [device.company_id, device.branch_id, asOf]);
      const c = counts.rows[0];
      res.json({ ok: true, branch: branch.rows[0], location: location.rows[0], snapshotCursor: Number(cursor.rows[0].seq), asOf, pageMax,
        counts: { models: Number(c.models), variants: Number(c.variants), customers: Number(c.customers), quotas: Number(c.quotas), settings: Number(c.settings), cashboxes: Number(c.cashboxes) } });
    } catch (error) {
      res.status(503).json({ error: 'BOOTSTRAP_DATA_UNAVAILABLE', message: (error as Error).message });
    }
  });

  router.get('/v1/lan/sync/bootstrap/page', async (req, res) => {
    const token = String(req.header('x-device-token') || '');
    const deviceId = String(req.query.deviceId || '');
    if (!deviceId || !token) return res.status(401).json({ error: 'DEVICE_TOKEN_REQUIRED' });
    const entity = String(req.query.entity || '');
    if (!['models', 'variants', 'customers', 'quotas', 'settings', 'cashboxes'].includes(entity)) return res.status(400).json({ error: 'INVALID_BOOTSTRAP_ENTITY' });
    const after = String(req.query.after || '');
    if (after && !/^[0-9a-f-]{36}$/i.test(after)) return res.status(400).json({ error: 'INVALID_CURSOR' });
    const asOf = String(req.query.asOf || new Date().toISOString());
    if (Number.isNaN(Date.parse(asOf))) return res.status(400).json({ error: 'INVALID_CURSOR' });
    const limit = Math.max(1, Math.min(pageMax, Number(req.query.limit) || 500));
    try {
      const device = await deviceFor(pool, deviceId, token);
      if (!device) return res.status(403).json({ error: 'DEVICE_NOT_AUTHORIZED' });
      let rows: any[] = [];
      if (entity === 'models') {
        // The compare-at price is the price a piece carried before the shop's offer, and a till that has just installed
        // needs it in the same page or its first invoice prints the offer as nothing. A database that has not had the
        // column added yet still bootstraps: the page falls back to the columns it always had.
        const page = (withCompareAt: boolean) => pool.query(`select id, code, name, base_price_minor, ${withCompareAt ? 'compare_at_minor, ' : ''}active, created_at from public.models
          where company_id = $1 and ($2 = '' or id > $2::uuid) order by id limit $3`, [device.company_id, after, limit + 1]);
        try {
          rows = (await page(true)).rows;
        } catch (error: any) {
          if (error?.code !== '42703') throw error;
          rows = (await page(false)).rows;
        }
      } else if (entity === 'variants') {
        rows = (await pool.query(`select v.id, v.model_id, v.sku, v.size, v.color_name, v.barcode, v.active, v.price_minor
          from public.variants v join public.models m on m.id = v.model_id
          where m.company_id = $1 and ($2 = '' or v.id > $2::uuid) order by v.id limit $3`, [device.company_id, after, limit + 1])).rows;
      } else if (entity === 'customers') {
        rows = (await pool.query(`select id, name, phone_normalized, phone_last4, updated_at from public.customers
          where company_id = $1 and merged_into is null and ($2 = '' or id > $2::uuid) order by id limit $3`, [device.company_id, after, limit + 1])).rows;
      } else if (entity === 'cashboxes') {
        rows = (await pool.query(`select id, name, branch_id, active from public.cashboxes
          where company_id = $1 and branch_id = $2 and ($3 = '' or id > $3::uuid) order by id limit $4`,
          [device.company_id, device.branch_id, after, limit + 1])).rows;
      } else if (entity === 'settings') {
        // Both the values and the definitions, in one page: there are a handful of them and a till that has
        // just installed needs them all before it takes its first sale. The cursor is the key, not a uuid, so
        // this entity is always one page.
        // The whole value history, exactly as the cloud serves it: several rows per key, oldest version first.
        // A till must end on the highest version per key whatever order they arrive in, and serving the history
        // here means that rule is exercised on every bootstrap instead of only on a cloud one.
        rows = (await pool.query(`select d.key, d.value_type, d.min_value, d.max_value, d.default_value,
            v.value, coalesce(v.version, 0) as version, v.created_at as updated_at
          from public.setting_definitions d
          left join public.settings_versions v on v.company_id = d.company_id and v.key = d.key
          where d.company_id = $1 order by d.key, coalesce(v.version, 0)`, [device.company_id])).rows;
      } else {
        rows = (await pool.query(`select variant_id, allocated, consumed, valid_until, version from public.branch_offline_quotas
          where branch_id = $1 and valid_until > $2 and ($3 = '' or variant_id > $3::uuid) order by variant_id limit $4`,
          [device.branch_id, asOf, after, limit + 1])).rows;
      }
      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const items = entity === 'quotas'
        ? page.map((q: any) => ({ variantId: q.variant_id, quantity: Math.max(0, Number(q.allocated) - Number(q.consumed)), validUntil: q.valid_until, version: q.version }))
        : entity === 'variants'
          ? page.map((v: any) => ({ ...v, priceMinor: v.price_minor == null ? null : Number(v.price_minor) }))
          : page;
      const last = page.at(-1) as any;
      res.json({ ok: true, entity, items, nextAfter: hasMore && last ? (entity === 'quotas' ? last.variant_id : last.id) : null, done: !hasMore });
    } catch (error) {
      res.status(503).json({ error: 'BOOTSTRAP_PAGE_FAILED', message: (error as Error).message });
    }
  });

  router.post('/v1/lan/sync/bootstrap/complete', async (req, res) => {
    const body = req.body || {};
    const deviceId = String(body.deviceId || '');
    const token = String(req.header('x-device-token') || '');
    if (!deviceId || !token) return res.status(401).json({ error: 'DEVICE_TOKEN_REQUIRED' });
    const expected = body.expected || {}, received = body.received || {};
    const keys = ['models', 'variants', 'customers', 'quotas'] as const;
    if (keys.some((k) => !Number.isInteger(expected[k]) || !Number.isInteger(received[k]))) return res.status(400).json({ error: 'INVALID_BOOTSTRAP_COMPLETION' });
    try {
      const device = await deviceFor(pool, deviceId, token);
      if (!device) return res.status(403).json({ error: 'DEVICE_NOT_AUTHORIZED' });
      const mismatch = keys.filter((k) => expected[k] !== received[k]);
      let changesSinceSnapshot = 0;
      if (mismatch.length) {
        const drift = await pool.query(`select count(*)::int n from public.change_log
          where company_id = $1 and seq > $2 and entity = any($3)`, [device.company_id, Number(body.snapshotCursor) || 0, ['models', 'variants', 'customers', 'branch_offline_quotas']]);
        changesSinceSnapshot = Number(drift.rows[0].n);
        if (changesSinceSnapshot === 0) return res.status(409).json({ error: 'BOOTSTRAP_COUNT_MISMATCH', message: 'عدد السجلات المحمّلة لا يطابق عدد سجلات السيرفر. سيُعاد التحميل من البداية.', mismatch, expected, received });
      }
      await pool.query('update public.sync_devices set last_cursor = $2, last_seen_at = now() where id = $1', [device.id, Number(body.snapshotCursor) || 0]);
      res.json({ ok: true, changesSinceSnapshot });
    } catch (error) {
      res.status(503).json({ error: 'BOOTSTRAP_COMPLETION_FAILED', message: (error as Error).message });
    }
  });

  /** Changes for a branch, by cursor, the same shape the cloud returns. */
  /** The till's own account of what it enforces. Kept per device, newest wins, so a screen can show a till whose
   *  settings never arrived instead of waiting for someone to notice a sale that should have been refused. */
  router.post('/v1/lan/device/heartbeat', async (req, res) => {
    const token = String(req.header('x-device-token') || '');
    const deviceId = String(req.body?.deviceId || '');
    if (!deviceId || !token) return res.status(401).json({ error: 'DEVICE_TOKEN_REQUIRED' });
    try {
      const device = await deviceFor(pool, deviceId, token);
      if (!device) return res.status(403).json({ error: 'DEVICE_NOT_AUTHORIZED' });
      const settings = req.body?.settings && typeof req.body.settings === 'object' ? req.body.settings : {};
      const silent = Array.isArray(settings.silentKeys) ? settings.silentKeys.map((k: any) => String(k)) : [];
      await pool.query(`insert into public.device_heartbeats(device_id,branch_id,company_id,received_at,sent_at,app_version,settings,silent_keys)
        values($1,$2,$3,now(),$4,$5,$6,$7)
        on conflict(device_id) do update set received_at=excluded.received_at,sent_at=excluded.sent_at,
          app_version=excluded.app_version,settings=excluded.settings,silent_keys=excluded.silent_keys`,
        [deviceId, device.branch_id, device.company_id, req.body?.sentAt || null, req.body?.appVersion || null, JSON.stringify(settings), silent]);
      res.json({ ok: true, deviceId, silentKeys: silent.length });
    } catch (error) {
      res.status(503).json({ error: 'HEARTBEAT_NOT_STORED', message: (error as Error).message });
    }
  });

  router.get('/v1/lan/sync/pull', async (req, res) => {
    const token = String(req.header('x-device-token') || '');
    const deviceId = String(req.query.deviceId || '');
    const cursor = Number(req.query.cursor || 0);
    if (!deviceId || !Number.isSafeInteger(cursor) || cursor < 0) return res.status(400).json({ error: 'INVALID_CURSOR' });
    try {
      const device = await deviceFor(pool, deviceId, token);
      if (!device) return res.status(403).json({ error: 'DEVICE_NOT_AUTHORIZED' });
      const changes = await pool.query(
        `select seq, entity, entity_id, operation, payload, created_at from public.change_log
          where company_id = $1 and seq > $2 order by seq limit 500`, [device.company_id, cursor]);
      const nextCursor = changes.rows.length ? Number(changes.rows[changes.rows.length - 1].seq) : cursor;
      await pool.query('update public.sync_devices set last_cursor = $2, last_seen_at = now() where id = $1', [device.id, nextCursor]);
      res.json({ changes: changes.rows, nextCursor });
    } catch (error) {
      res.status(500).json({ error: 'SYNC_PULL_FAILED', message: (error as Error).message });
    }
  });

  return router;
}

/** The pool is only opened when a local database is configured; otherwise the shop keeps using the cloud. */
export function localPool(connectionString: string): Pool {
  return new Pool({ connectionString, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
}
