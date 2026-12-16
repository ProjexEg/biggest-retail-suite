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
      const payload = events.map((event: any) => ({
        id: event.id, company_id: device.company_id, branch_id: device.branch_id,
        device_id: device.id, event_type: event.type, payload: event.payload,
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

  /** Changes for a branch, by cursor, the same shape the cloud returns. */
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
