// The machines the shop server knows, and the ones waiting to be let in.
//
// A till proves itself two ways. The good one is the account behind it: it sends the cloud session of the person
// who signed in, the server checks it (device-auth.ts), and the machine is admitted at once. The other is a
// person: a machine that cannot show an account is written down as a request, and the server refuses it every
// sync call until somebody at the server PC approves it on the management screen.
//
// Nothing is admitted on the strength of the branch id or the token a machine invents for itself. That was the
// hole: any machine on the shop's network could name a branch, take a token of its own, and push invoices as
// that branch.
import crypto from 'node:crypto';
import { Pool } from 'pg';

export type DeviceRow = { id: string; company_id: string; branch_id: string; token_hash: string; active: boolean };
export type PendingDevice = { deviceId: string; branchId: string; companyId: string; deviceName: string | null; requestedAt: string };

export type DeviceLookup =
  | { state: 'authorized'; device: DeviceRow }
  /** Known, waiting for a person at the server PC to approve it. */
  | { state: 'pending' }
  /** Turned down by a person; it may not ask again until it is cleared. */
  | { state: 'rejected' }
  /** Never heard of, or its token is not the one on file. */
  | { state: 'unknown' };

export const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
export const equalHashes = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

const TABLE = 'public.local_device_enrolment';

export class DeviceStore {
  constructor(private pool: Pool) {}

  /** The enrolment list lives beside the shop's own data; created the first time a machine asks to join. */
  async ensureTable(): Promise<void> {
    await this.pool.query(`create table if not exists ${TABLE}(
      device_id text primary key,
      company_id uuid not null,
      branch_id uuid not null,
      token_hash text not null,
      device_name text,
      requested_at timestamptz not null default now(),
      approved_at timestamptz,
      approved_by text,
      rejected_at timestamptz)`);
  }

  async find(deviceId: string, token: string): Promise<DeviceLookup> {
    const registered = await this.pool.query('select id, company_id, branch_id, token_hash, active from public.sync_devices where id = $1', [deviceId]);
    const device = registered.rows[0] as DeviceRow | undefined;
    if (device) {
      if (!device.active) return { state: 'rejected' };
      if (!equalHashes(sha256(token), String(device.token_hash))) return { state: 'unknown' };
      return { state: 'authorized', device };
    }
    const pending = await this.pendingRow(deviceId);
    if (!pending) return { state: 'unknown' };
    if (pending.rejected_at) return { state: 'rejected' };
    if (pending.approved_at) return { state: 'unknown' };
    if (!equalHashes(sha256(token), String(pending.token_hash))) return { state: 'unknown' };
    return { state: 'pending' };
  }

  private async pendingRow(deviceId: string): Promise<any | null> {
    try {
      const result = await this.pool.query(`select device_id, company_id, branch_id, token_hash, device_name, requested_at, approved_at, rejected_at from ${TABLE} where device_id = $1`, [deviceId]);
      return result.rows[0] || null;
    } catch (error) {
      // A database that has never had a request has no table yet, and that is not a failure.
      if ((error as { code?: string }).code === '42P01') return null;
      throw error;
    }
  }

  /**
   * Writes a machine down as waiting. A second request for the same id replaces the first: a machine that was
   * refused a name it had already asked for keeps its place, and one that never came back does not hold it.
   */
  async request(deviceId: string, companyId: string, branchId: string, tokenHash: string, deviceName: string | null): Promise<'pending' | 'rejected'> {
    await this.ensureTable();
    const existing = await this.pendingRow(deviceId);
    if (existing?.rejected_at) return 'rejected';
    await this.pool.query(
      `insert into ${TABLE}(device_id, company_id, branch_id, token_hash, device_name, requested_at)
        values($1,$2,$3,$4,$5,now())
        on conflict (device_id) do update set company_id = excluded.company_id, branch_id = excluded.branch_id,
          token_hash = excluded.token_hash, device_name = coalesce(excluded.device_name, ${TABLE}.device_name),
          requested_at = now(), approved_at = null, approved_by = null
        where ${TABLE}.rejected_at is null`,
      [deviceId, companyId, branchId, tokenHash, deviceName]);
    return 'pending';
  }

  /** The list the person at the server PC reads, oldest first. */
  async listPending(): Promise<PendingDevice[]> {
    try {
      const result = await this.pool.query(
        `select device_id, company_id, branch_id, device_name, requested_at from ${TABLE}
          where approved_at is null and rejected_at is null order by requested_at`);
      return result.rows.map((row: any) => ({
        deviceId: String(row.device_id), branchId: String(row.branch_id), companyId: String(row.company_id),
        deviceName: row.device_name ? String(row.device_name) : null,
        requestedAt: row.requested_at instanceof Date ? row.requested_at.toISOString() : String(row.requested_at),
      }));
    } catch (error) {
      if ((error as { code?: string }).code === '42P01') return [];
      throw error;
    }
  }

  /** Admits the machine: the device row the till already syncs against is written from the request it made. */
  async approve(deviceId: string, approvedBy: string): Promise<boolean> {
    const row = await this.pendingRow(deviceId);
    if (!row || row.rejected_at || row.approved_at) return false;
    await this.pool.query(
      `insert into public.sync_devices(id, company_id, branch_id, token_hash, active, last_seen_at, device_name)
        values($1,$2,$3,$4,true,now(),$5)
        on conflict (id) do update set company_id = excluded.company_id, branch_id = excluded.branch_id,
          token_hash = excluded.token_hash, active = true, device_name = coalesce(excluded.device_name, public.sync_devices.device_name)`,
      [deviceId, row.company_id, row.branch_id, row.token_hash, row.device_name]);
    await this.pool.query(`update ${TABLE} set approved_at = now(), approved_by = $2 where device_id = $1`, [deviceId, approvedBy]);
    return true;
  }

  /** Turns the machine down and deactivates it if it had already been admitted. */
  async reject(deviceId: string): Promise<boolean> {
    const row = await this.pendingRow(deviceId);
    if (!row) return false;
    await this.pool.query(`update ${TABLE} set rejected_at = now() where device_id = $1`, [deviceId]);
    await this.pool.query('update public.sync_devices set active = false where id = $1', [deviceId]);
    return true;
  }
}

/** Admits a machine whose account was checked against the cloud. */
export async function registerAuthorized(pool: Pool, input: { deviceId: string; companyId: string; branchId: string; tokenHash: string; deviceName: string | null }): Promise<void> {
  await pool.query(
    `insert into public.sync_devices(id, company_id, branch_id, token_hash, active, last_seen_at, device_name)
      values($1,$2,$3,$4,true,now(),$5)
      on conflict (id) do update set company_id = excluded.company_id, branch_id = excluded.branch_id,
        token_hash = excluded.token_hash, active = true, last_seen_at = now(),
        device_name = coalesce(excluded.device_name, public.sync_devices.device_name)`,
    [input.deviceId, input.companyId, input.branchId, input.tokenHash, input.deviceName]);
  await pool.query(`update ${TABLE} set approved_at = now(), approved_by = 'account' where device_id = $1`, [input.deviceId]).catch(() => undefined);
}
