// The PC provisions itself on first sign-in.
//
// A branch account registers the machine it is standing at with register_own_device, so the till can
// download its catalogue and sell offline with no admin step and nothing for the cashier to click.
// The device id and token live in the local database, so a restart keeps the same identity.
import crypto from 'node:crypto';
import os from 'node:os';
import { db } from './db.js';
import { rpc } from './cloud.js';
import { signalSync } from './sync-signal.js';
import { lanUrl, syncTarget } from './config.js';
import type { StaffSession } from './staff-auth.js';

const meta = (key: string) => (db.prepare('select value from meta where key=?').get(key) as any)?.value as string | undefined;
const setMeta = (key: string, value: string) => db.prepare("insert into meta(key,value) values(?,?) on conflict(key) do update set value=excluded.value").run(key, value);

/** Put the saved device identity into the environment the sync loop reads. */
export function loadDeviceIdentity() {
  const id = meta('device_id');
  const token = meta('device_token');
  const branch = meta('branch_id');
  if (id) process.env.BRANCH_DEVICE_ID = id;
  if (token) process.env.BRANCH_DEVICE_TOKEN = token;
  if (branch && !process.env.BRANCH_ID) process.env.BRANCH_ID = branch;
  return { id: id || null, token: token || null };
}

function readableName() {
  const host = os.hostname().replace(/[^A-Za-z0-9-]/g, '-').slice(0, 30) || 'pc';
  return `برنامج الفرع — ${host}`;
}

function newDeviceId() {
  const host = os.hostname().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'pc';
  return `pos-${host}-${crypto.randomBytes(3).toString('hex')}`;
}

/**
 * Register this PC for the signed-in branch. Safe to call on every sign-in: it does nothing once the
 * machine has an identity, and re-registering the same PC only refreshes its token on the server.
 */
/** The machine this database is running on, as the identity's minting machine. */
const hostname = () => os.hostname().toLowerCase();

/**
 * A till database copied onto a second PC (a cloned image, a shop that bought a second counter) carries the
 * first machine's device id and token. Both tills would then push as one device: one identity, two drawers,
 * and every per-device figure wrong. When the stored host is not this host, the identity is not ours.
 */
function dropForeignIdentity() {
  const mintedOn = meta('device_host');
  if (!mintedOn) {
    // An older install has no recorded host: adopt this one instead of churning its identity.
    if (meta('device_id')) setMeta('device_host', hostname());
    return false;
  }
  if (mintedOn === hostname()) return false;
  db.prepare("delete from meta where key in ('device_id','device_token','device_registered_at','device_enrolment')").run();
  return true;
}

export async function ensureDeviceRegistered(session: StaffSession): Promise<{ registered: boolean; id: string | null; error?: string; reidentified?: boolean }> {
  const reidentified = dropForeignIdentity();
  const existing = loadDeviceIdentity();
  if (session.staff.branchId) {
    setMeta('branch_id', session.staff.branchId);
    if (!process.env.BRANCH_ID) process.env.BRANCH_ID = session.staff.branchId;
  }
  if (existing.id && existing.token) { signalSync(); return { registered: true, id: existing.id }; }
  if (!session.accessToken) return { registered: false, id: null, error: 'CLOUD_OFFLINE' };
  const deviceId = existing.id || newDeviceId();
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  try {
    if (syncTarget() === 'lan') {
      // The shop server registers the PC itself: no cloud account needed, no redeploy when a branch is added.
      const response = await fetch(`${lanUrl()}/v1/lan/devices/register`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ deviceId, token, branchId: session.staff.branchId, deviceName: readableName() }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(`LAN_REGISTER_${response.status}`);
    } else {
      await rpc('register_own_device', { p_device_id: deviceId, p_token_hash: tokenHash, p_device_name: readableName() }, session.accessToken);
    }
    setMeta('device_id', deviceId);
    setMeta('device_token', token);
    setMeta('device_host', hostname());
    setMeta('device_registered_at', new Date().toISOString());
    // A machine that came from a provisioning bundle is enrolled-pending until this moment.
    setMeta('device_enrolment', 'enrolled');
    process.env.BRANCH_DEVICE_ID = deviceId;
    process.env.BRANCH_DEVICE_TOKEN = token;
    if (!process.env.BRANCH_ID && session.staff.branchId) process.env.BRANCH_ID = session.staff.branchId;
    // Start downloading the catalogue now instead of waiting for the next idle tick.
    signalSync();
    return { registered: true, id: deviceId, reidentified };
  } catch (error) {
    setMeta('device_registration_error', (error instanceof Error ? error.message : 'REGISTER_FAILED').slice(0, 300));
    return { registered: false, id: null, error: error instanceof Error ? error.message : 'REGISTER_FAILED' };
  }
}

export function deviceStatus() {
  const id = meta('device_id') || null;
  const enrolment = meta('device_enrolment') || (id ? 'enrolled' : 'none');
  return {
    id,
    enrolment,
    // True while this PC still has to register itself: it came from a bundle and has not reached the
    // server yet. Selling is unaffected; only the server-side registration waits for the first contact.
    enrolmentPending: enrolment === 'pending',
    registeredAt: meta('device_registered_at') || null,
    error: meta('device_registration_error') || null,
  };
}
