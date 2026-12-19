import { db } from './db.js';
import { lanUrl, syncBaseUrl, syncTarget, userAgent } from './config.js';
import { loadDeviceIdentity, workingBranchId } from './device.js';

/** What this till knows about the office's settings, in the shape the office reads.
 *
 *  The dangerous state is not a wrong value, it is silence: the office sets a cap, the till never receives it,
 *  and every screen looks normal. This block says, per key, what is enforced, where it came from, and when it
 *  arrived, so a device screen can show the silence instead of leaving it to be inferred. */
export type SettingSource = 'office_value' | 'office_default' | 'never_received';
export type SettingState = {
  key: string;
  valueType: string | null;
  effective: string | null;
  source: SettingSource;
  version: number | null;
  receivedAt: string | null;
};
export type SettingsBlock = {
  lastSyncAt: string | null;
  lastBootstrapAt: string | null;
  fromBootstrap: boolean;
  silentKeys: string[];
  keys: SettingState[];
};

const unquote = (v: any) => (v === null || v === undefined ? null : String(v).trim().replace(/^"(.*)"$/, '$1'));
const state = (key: string, row: any): SettingState => {
  if (row && row.value !== null && row.value !== undefined) {
    return { key, valueType: row.value_type || null, effective: unquote(row.value), source: 'office_value', version: Number(row.version || 0), receivedAt: row.value_at || null };
  }
  if (row && row.default_value !== null && row.default_value !== undefined) {
    return { key, valueType: row.value_type || null, effective: unquote(row.default_value), source: 'office_default', version: null, receivedAt: row.definition_at || null };
  }
  return { key, valueType: row?.value_type || null, effective: null, source: 'never_received', version: null, receivedAt: null };
};

/** The keys this till actually reads. They are listed even when nothing has arrived for them, because a screen
 *  that shows only what arrived cannot tell "the office never set this" from "this till never heard it". */
export const KNOWN_SETTING_KEYS = ['pos.max_discount_percent', 'customers.cashier_sees_full_phone', 'returns.max_reprints', 'returns.window_days'] as const;

export function settingsBlock(): SettingsBlock {
  const rows = db.prepare(`select d.key as key, d.value_type, d.default_value, d.updated_at as definition_at,
      s.value, s.version, s.updated_at as value_at
    from setting_definitions d left join settings s on s.key = d.key
    union
    select s.key, null, null, null, s.value, s.version, s.updated_at
    from settings s where not exists (select 1 from setting_definitions d where d.key = s.key)
    order by key`).all() as any[];
  const get = (key: string) => (db.prepare('select value from sync_state where key=?').get(key) as any)?.value || null;
  const keys = rows.map((row) => state(row.key, row));
  const seen = new Set(keys.map((k) => k.key));
  for (const key of KNOWN_SETTING_KEYS) {
    if (!seen.has(key)) keys.push({ key, valueType: null, effective: null, source: 'never_received', version: null, receivedAt: null });
  }
  keys.sort((a, b) => a.key.localeCompare(b.key));
  return {
    lastSyncAt: get('last_success'),
    lastBootstrapAt: get('bootstrap_at'),
    fromBootstrap: get('bootstrapped') === '1',
    silentKeys: keys.filter((k) => k.source === 'never_received').map((k) => k.key),
    keys,
  };
}

/** The whole body the till sends up. Every field is named here so the console screen and the till cannot drift. */
export function heartbeatBody() {
  const { id: deviceId } = loadDeviceIdentity() as any;
  // A company-wide account has no branch of its own, and the API refuses a heartbeat with no branch at all. The
  // branch of the place this till works from is the honest answer, and the context already resolved it.
  const branchId = process.env.BRANCH_ID || ((db.prepare("select value from meta where key='branch_id'").get() as any)?.value ?? null)
    || workingBranchId(null);
  return {
    deviceId,
    branchId,
    sentAt: new Date().toISOString(),
    appVersion: process.env.BRANCH_APP_VERSION || null,
    settings: settingsBlock(),
  };
}

let lastSentAt = 0;
let refusedLogged = false;

/** Sends the heartbeat with the next sync cycle. A server that does not have the route yet answers 404: that is
 *  logged once and never retried in a loop, so an older cloud cannot turn a heartbeat into a noise source. */
export async function sendHeartbeat(force = false): Promise<void> {
  const { id: deviceId, token } = loadDeviceIdentity() as any;
  if (!deviceId || !token) return;
  if (!force && Date.now() - lastSentAt < 60_000) return;
  const base = syncTarget() === 'lan' ? `${lanUrl()}/v1/lan/device/heartbeat` : `${syncBaseUrl()}/v1/device/heartbeat`;
  try {
    const response = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-token': token, 'user-agent': userAgent() },
      body: JSON.stringify(heartbeatBody()),
      signal: AbortSignal.timeout(8000),
    });
    lastSentAt = Date.now();
    if (response.status === 401 || response.status === 403) {
      // The server does not accept this device token any more: it was revoked in the office, or the device was
      // registered somewhere else. Sending again every minute changes nothing, so the identity is dropped and the next
      // sync registers this PC again; the refusal is recorded where the device screen can show it.
      db.prepare("insert into meta(key,value) values('device_registration_error',?) on conflict(key) do update set value=excluded.value").run('HEARTBEAT_' + response.status);
      db.prepare("delete from meta where key in ('device_id','device_token','device_registered_at')").run();
      console.warn('[heartbeat] device token refused', response.status, '- identity cleared, the next sync registers this PC again');
      return;
    }
    if (response.status === 404 && !refusedLogged) { refusedLogged = true; console.log('[heartbeat] the server has no heartbeat route yet; sending stops being retried this run'); }
  } catch { /* offline: the next cycle tries again */ }
}
