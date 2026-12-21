/**
 * The branch account signs in on the till.
 *
 * Same email and password as the website. Online the password is checked by Supabase exactly the way
 * the admin site checks it, and the session's tokens are kept server-side so the screens can read the
 * same data as the website. A scrypt hash of the password is cached so the till still opens with the
 * same password when the internet is down.
 *
 * Nothing here is a second account system: one person, one branch account, one set of data.
 */
import crypto from 'node:crypto';
import * as clock from './clock.js';
import { db } from './db.js';
import { supabaseAnonKey, supabaseUrl, userAgent } from './config.js';
import { workingBranchId } from './device.js';

export type StaffIdentity = {
  userId: string; email: string; displayName: string | null; role: string; branchId: string | null; companyId: string | null;
  /** What this account may actually do, from the company's own role matrix — never a hardcoded role list.
   *  `null` means the matrix could not be read (no internet, a failed request); `[]` means the office's matrix was
   *  read and gives this account nothing. The two used to be the same empty array, so "we never found out" and "you
   *  hold no keys" both failed open and an account with no selling key still rang invoices. */
  permissions?: string[] | null;
  /** The company's trial switch: this session was let in although the account belongs to another branch. */
  allowAnyAccount?: boolean;
};

export type StaffSession = {
  staff: StaffIdentity;
  accessToken: string;
  expiresAt: string;
  offline: boolean;
};

const SESSION_HOURS = 12;
// How long a cached password keeps working with no internet.
//
// A branch machine can be offline for weeks. Locking the till out of its own data because a password
// was changed at head office while the shop had no internet is worse than the risk it guards against,
// so the default is a year and BRANCH_OFFLINE_CREDENTIAL_DAYS can shorten or lengthen it. Past the
// window the person still signs in - the till keeps trading - and the answer says the credential is
// old so the screen can ask for a fresh sign-in at the first chance.
const OFFLINE_DAYS_DEFAULT = 365;
function offlineDays(): number {
  const configured = Number(process.env.BRANCH_OFFLINE_CREDENTIAL_DAYS || OFFLINE_DAYS_DEFAULT);
  return Number.isFinite(configured) && configured > 0 ? configured : OFFLINE_DAYS_DEFAULT;
}

export const STAFF_SIGNIN_ENABLED = process.env.BRANCH_STAFF_SIGNIN !== '0';

export function hashPassword(password: string, salt: string, iterations: number): string {
  return crypto.scryptSync(password.normalize('NFKC'), salt, 32, { N: iterations, r: 8, p: 1 }).toString('hex');
}

export function sha256(value: string) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function rememberCredential(staff: StaffIdentity, password: string) {
  const salt = crypto.randomBytes(16).toString('hex');
  const iterations = 16384;
  const hash = hashPassword(password, salt, iterations);
  // The matrix travels with the credential: an offline sign-in has no other way to know what this person may do,
  // and a session with no keys is a session that can do nothing.
  db.prepare(`insert into staff_credentials(user_id,email,display_name,role,branch_id,password_hash,salt,iterations,verified_at,permissions)
    values(?,?,?,?,?,?,?,?,?,?)
    on conflict(user_id) do update set email=excluded.email,display_name=excluded.display_name,role=excluded.role,
      branch_id=excluded.branch_id,password_hash=excluded.password_hash,salt=excluded.salt,iterations=excluded.iterations,
      verified_at=excluded.verified_at,permissions=excluded.permissions`)
    .run(staff.userId, staff.email.toLowerCase(), staff.displayName, staff.role, staff.branchId, hash, salt, iterations, new Date().toISOString(), JSON.stringify(staff.permissions || []));
}

export type CachedCredential = StaffIdentity & { credentialAgeDays?: number; credentialExpired?: boolean };

/** Whether this machine has ever signed this person in, regardless of the password offered now. */
export function hasCachedCredential(email: string): boolean {
  return Boolean(db.prepare('select 1 from staff_credentials where email=?').get(email.toLowerCase()));
}

// An offline till checks the password against a hash it holds itself, with nobody in the middle to slow a guesser
// down. Five wrong answers lock that email for a minute; the count is per account, not per machine, so one person
// mistyping does not lock the shop out of the till.
const LOGIN_LOCK_AFTER = 5;
const LOGIN_LOCK_MS = 60_000;
const attemptKey = (email: string) => `login_fail:${email.toLowerCase()}`;
function attemptState(email: string): { count: number; until: number } {
  const row = db.prepare('select value from meta where key=?').get(attemptKey(email)) as any;
  try { const parsed = JSON.parse(row?.value || '{}'); return { count: Number(parsed.count || 0), until: Number(parsed.until || 0) }; } catch { return { count: 0, until: 0 }; }
}
function noteFailedAttempt(email: string) {
  const state = attemptState(email);
  const count = state.count + 1;
  const until = count >= LOGIN_LOCK_AFTER ? Date.now() + LOGIN_LOCK_MS : 0;
  db.prepare('insert into meta(key,value) values(?,?) on conflict(key) do update set value=excluded.value').run(attemptKey(email), JSON.stringify({ count: until ? 0 : count, until }));
  if (until) console.warn('[staff-auth] too many wrong passwords for', email, '- locked for a minute');
}
function clearFailedAttempts(email: string) { db.prepare('delete from meta where key=?').run(attemptKey(email)); }

export function verifyCachedCredential(email: string, password: string): CachedCredential | null {
  const row = db.prepare('select * from staff_credentials where email=?').get(email.toLowerCase()) as any;
  if (!row) return null;
  if (attemptState(email).until > Date.now()) return null;
  const candidate = Buffer.from(hashPassword(password, row.salt, Number(row.iterations)), 'hex');
  const expected = Buffer.from(row.password_hash, 'hex');
  if (candidate.length !== expected.length || !crypto.timingSafeEqual(candidate, expected)) { noteFailedAttempt(email); return null; }
  clearFailedAttempts(email);
  let permissions: string[] = [];
  try { permissions = JSON.parse(row.permissions || '[]'); } catch { permissions = []; }
  const identity: StaffIdentity = { userId: row.user_id, email: row.email, displayName: row.display_name, role: row.role, branchId: row.branch_id, companyId: null, permissions };
  const verifiedAt = Date.parse(row.verified_at || '');
  const ageDays = Number.isFinite(verifiedAt) ? (Date.now() - verifiedAt) / 86_400_000 : null;
  if (ageDays !== null && ageDays > offlineDays()) {
    // The password still matches; it is only old. The shop keeps selling and the screen says so.
    return { ...identity, credentialAgeDays: Math.round(ageDays), credentialExpired: true };
  }
  return ageDays === null ? identity : { ...identity, credentialAgeDays: Math.round(ageDays) };
}

type Tokens = { accessToken: string; refreshToken: string; accessExpiresAt: string };

export function openSession(staff: StaffIdentity, tokens?: Tokens) {
  // An offline sign-in keeps the last access token the account had, so a screen can still try the
  // network and fall back to the saved copy instead of refusing to open.
  if (!tokens) {
    const previous = db.prepare("select access_token,refresh_token,access_expires_at from staff_sessions where user_id=? and access_token is not null order by created_at desc limit 1").get(staff.userId) as any;
    if (previous?.access_token) tokens = { accessToken: previous.access_token, refreshToken: previous.refresh_token || '', accessExpiresAt: previous.access_expires_at || '' };
  }
  const token = crypto.randomBytes(32).toString('hex');
  const id = crypto.randomUUID();
  const now = clock.now();
  // A row per sign-in, each carrying the account's access and refresh token. Nothing ever deleted them, so a till that
  // had been running for months held every session it had ever opened - with the tokens - in its own database file.
  // Revoked and expired rows go, and each account keeps its two newest.
  db.prepare("delete from staff_sessions where revoked_at is not null or expires_at <= ?").run(new Date(now.getTime() - 86_400_000).toISOString());
  db.prepare(`delete from staff_sessions where user_id=? and id not in (select id from staff_sessions where user_id=? order by created_at desc limit 2)`).run(staff.userId, staff.userId);
  db.prepare(`insert into staff_sessions(id,user_id,email,display_name,role,branch_id,company_id,permissions,token_hash,access_token,refresh_token,access_expires_at,created_at,expires_at,offline_until,revoked_at)
    values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,null)`)
    .run(id, staff.userId, staff.email, staff.displayName, staff.role, staff.branchId, staff.companyId, JSON.stringify(staff.permissions || []),
      sha256(token), tokens?.accessToken || null, tokens?.refreshToken || null, tokens?.accessExpiresAt || null,
      now.toISOString(), new Date(now.getTime() + SESSION_HOURS * 3_600_000).toISOString(),
      new Date(now.getTime() + Math.max(offlineDays(), 1) * 86_400_000).toISOString());
  return { token, expiresAt: new Date(now.getTime() + SESSION_HOURS * 3_600_000).toISOString(), staff: publicStaff(staff) };
}

function publicStaff(staff: StaffIdentity) {
  // permissions travel with the session: the screens decide from them, not from a role name.
  return { userId: staff.userId, email: staff.email, displayName: staff.displayName, role: staff.role, branchId: staff.branchId, companyId: staff.companyId, permissions: staff.permissions || [] };
}

export function closeSession(token: string) {
  db.prepare('update staff_sessions set revoked_at=? where token_hash=? and revoked_at is null').run(new Date().toISOString(), sha256(token));
}

function sessionRow(token?: string) {
  if (!token) return null;
  const row = db.prepare('select * from staff_sessions where token_hash=? and revoked_at is null').get(sha256(token)) as any;
  if (!row) return null;
  // Judged by the shop's time: a PC whose clock is fast must not throw the cashier out mid-shift.
  if (Date.parse(row.expires_at) <= clock.now().getTime()) return null;
  return row;
}

/** The signed-in person for this request, with a usable access token for the website's own data. */
export async function resolveStaff(token?: string): Promise<StaffSession | null> {
  const row = sessionRow(token);
  if (!row) return null;
  let permissions: string[] = [];
  try { permissions = JSON.parse(row.permissions || '[]'); } catch { permissions = []; }
  const staff: StaffIdentity = { userId: row.user_id, email: row.email || '', displayName: row.display_name, role: row.role, branchId: row.branch_id, companyId: row.company_id, permissions };
  let accessToken = row.access_token as string | null;
  const expiresAt = row.access_expires_at ? Date.parse(row.access_expires_at) : 0;
  let offline = false;
  if (row.refresh_token && (!accessToken || !expiresAt || expiresAt - clock.now().getTime() < 60_000)) {
    const refreshed = await refreshTokens(row.refresh_token);
    if (refreshed) {
      accessToken = refreshed.accessToken;
      db.prepare('update staff_sessions set access_token=?,refresh_token=?,access_expires_at=? where id=?')
        .run(refreshed.accessToken, refreshed.refreshToken, refreshed.accessExpiresAt, row.id);
    } else if (!accessToken || (expiresAt && expiresAt <= clock.now().getTime())) {
      offline = true;
    }
  }
  if (!accessToken) offline = true;
  return { staff, accessToken: accessToken || '', expiresAt: row.expires_at, offline };
}

async function refreshTokens(refreshToken: string): Promise<Tokens | null> {
  if (!supabaseUrl() || !supabaseAnonKey()) return null;
  try {
    const response = await fetch(`${supabaseUrl()}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: supabaseAnonKey(), 'content-type': 'application/json', 'user-agent': userAgent() },
      body: JSON.stringify({ refresh_token: refreshToken }),
      signal: AbortSignal.timeout(10_000),
    });
    clock.noteServerTime(response.headers.get('date'));
    if (!response.ok) return null;
    const body = await response.json() as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!body.access_token) return null;
    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token || refreshToken,
      accessExpiresAt: new Date(Date.now() + Number(body.expires_in || 3600) * 1000).toISOString(),
    };
  } catch { return null; }
}

/** The permission keys this account holds, through its role and any custom role the company gave it. */
async function loadPermissions(accessToken: string, userId: string, profile: any): Promise<string[] | null> {
  const keys = new Set<string>();
  // `read` records whether any answer actually came back: a request that failed tells us nothing about the account, and
  // an account's empty matrix has to be told apart from a matrix we could not fetch.
  let read = false;
  const get = async (path: string): Promise<any[] | null> => {
    const response = await fetch(`${supabaseUrl()}/rest/v1/${path}`, { headers: { apikey: supabaseAnonKey(), Authorization: `Bearer ${accessToken}`, 'user-agent': userAgent() }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    const rows = await response.json().catch(() => null);
    if (!Array.isArray(rows)) return null;
    read = true;
    return rows;
  };
  if (profile?.role) {
    const rows = await get(`role_permissions?role=eq.${encodeURIComponent(String(profile.role))}&allowed=eq.true&select=permission`);
    if (rows) for (const row of rows) keys.add(row.permission);
  }
  if (profile?.custom_role_id) {
    const rows = await get(`role_permission_sets?role_id=eq.${profile.custom_role_id}&allowed=eq.true&select=permission`);
    if (rows) for (const row of rows) keys.add(row.permission);
  }
  return read ? [...keys] : null;
}

/**
 * May this account open the till?
 *
 * The device belongs to one branch, and an account from another branch is turned away. A company that is trying the
 * program turns that rule off for a while ("any active account"), and any active account in its own company may look
 * around. An inactive account is refused either way - the switch is about which branch, never about who is still hired.
 */
export function signInAllowed(input: { active?: boolean | null; profileBranch?: string | null; deviceBranch?: string | null; allowAny?: boolean }): { ok: true } | { ok: false; error: 'ACCOUNT_INACTIVE' | 'WRONG_BRANCH' | 'BRANCH_NOT_SET' } {
  if (input.active === false) return { ok: false, error: 'ACCOUNT_INACTIVE' };
  if (input.allowAny) return { ok: true };
  const deviceBranch = String(input.deviceBranch || '');
  const profileBranch = String(input.profileBranch || '');
  // A PC with no branch of its own is not a licence for every branch: it used to accept an account from any branch at
  // all, so a machine that was never set up could trade as anyone. It says so and waits to be set up.
  if (!deviceBranch && profileBranch) return { ok: false, error: 'BRANCH_NOT_SET' };
  if (deviceBranch && profileBranch && profileBranch !== deviceBranch) return { ok: false, error: 'WRONG_BRANCH' };
  return { ok: true };
}

/**
 * The company's switch, read with the account's own token the same way the profile is. Anything other than a clear
 * "true" counts as closed: a switch nobody could read must never be the reason every account walks into the till.
 */
async function readAllowAnyAccount(accessToken: string, companyId: string | null | undefined): Promise<boolean> {
  if (!companyId) return false;
  try {
    const response = await fetch(`${supabaseUrl()}/rest/v1/branch_program_settings?select=allow_any_account&company_id=eq.${encodeURIComponent(String(companyId))}`, {
      headers: { apikey: supabaseAnonKey(), Authorization: `Bearer ${accessToken}`, 'user-agent': userAgent() },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return false;
    const rows = await response.json().catch(() => []);
    return Array.isArray(rows) && rows[0]?.allow_any_account === true;
  } catch {
    return false;
  }
}

/** Check the password with Supabase the way the website does, then read the person's profile. */
export async function verifyOnline(email: string, password: string): Promise<{ staff?: StaffIdentity; tokens?: Tokens; error?: string; offline?: boolean }> {
  if (!supabaseUrl() || !supabaseAnonKey()) return { offline: true };
  try {
    const tokenResponse = await fetch(`${supabaseUrl()}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: supabaseAnonKey(), 'content-type': 'application/json', 'user-agent': userAgent() },
      body: JSON.stringify({ email: email.toLowerCase(), password }),
      signal: AbortSignal.timeout(12_000),
    });
    if (tokenResponse.status === 400 || tokenResponse.status === 401) return { error: 'INVALID_CREDENTIALS' };
    if (!tokenResponse.ok) return { offline: true };
    const session = await tokenResponse.json() as { access_token?: string; refresh_token?: string; expires_in?: number; user?: { id?: string } };
    if (!session.access_token || !session.user?.id) return { error: 'INVALID_CREDENTIALS' };
    const profileResponse = await fetch(`${supabaseUrl()}/rest/v1/profiles?select=full_name,role,branch_id,company_id,active,custom_role_id&id=eq.${session.user.id}`, {
      headers: { apikey: supabaseAnonKey(), Authorization: `Bearer ${session.access_token}`, 'user-agent': userAgent() },
      signal: AbortSignal.timeout(12_000),
    });
    if (!profileResponse.ok) return { offline: true };
    const rows = await profileResponse.json() as any[];
    const profile = rows?.[0];
    if (!profile) return { error: 'NO_PROFILE' };
    const allowAny = await readAllowAnyAccount(session.access_token, profile.company_id);
    // The branch this PC works from, resolved the way the rest of the app resolves it. Reading BRANCH_ID alone made a
    // till that was set up company-wide refuse every branch account with BRANCH_NOT_SET - the machine had a branch
    // (its context names one, and the sync registers under it), but this check could not see it, so the shop could
    // not be signed into at all.
    const verdict = signInAllowed({ active: profile.active, profileBranch: profile.branch_id, deviceBranch: workingBranchId(null) || '', allowAny });
    if (!verdict.ok) return { error: verdict.error };
    // No hardcoded role names: a company-wide account is allowed, a branch account must match this PC.
    // What it may do is decided by the company's permission matrix, read below.
    const permissions = await loadPermissions(session.access_token, session.user.id, profile);
    return {
      staff: {
        userId: session.user.id, email: email.toLowerCase(), displayName: profile.full_name || null,
        role: String(profile.role), branchId: profile.branch_id || null, companyId: profile.company_id || null, permissions, allowAnyAccount: allowAny,
      },
      tokens: {
        accessToken: session.access_token,
        refreshToken: session.refresh_token || '',
        accessExpiresAt: new Date(Date.now() + Number(session.expires_in || 3600) * 1000).toISOString(),
      },
    };
  } catch {
    return { offline: true };
  }
}
