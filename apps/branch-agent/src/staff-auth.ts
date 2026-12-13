/**
 * Staff sign-in on the till.
 *
 * The person who opens the admin signs in here with the same email and password. Online we check
 * the password with Supabase (exactly what the admin site does) and cache a scrypt hash so the
 * same password still verifies with no internet. A session is an opaque token the local API
 * accepts for staff routes; only its SHA-256 is stored.
 */
import crypto from 'node:crypto';
import { db } from './db.js';

export type StaffIdentity = { userId: string; email: string; displayName: string | null; role: string; branchId: string | null };

const SESSION_HOURS = 12;
const OFFLINE_DAYS = 30;

export function hashPassword(password: string, salt: string, iterations: number): string {
  return crypto.scryptSync(password.normalize('NFKC'), salt, 32, { N: iterations, r: 8, p: 1 }).toString('hex');
}

export function rememberCredential(staff: StaffIdentity, password: string) {
  const salt = crypto.randomBytes(16).toString('hex');
  const iterations = 16384;
  const hash = hashPassword(password, salt, iterations);
  db.prepare(`insert into staff_credentials(user_id,email,display_name,role,branch_id,password_hash,salt,iterations,verified_at)
    values(?,?,?,?,?,?,?,?,?)
    on conflict(user_id) do update set email=excluded.email,display_name=excluded.display_name,role=excluded.role,
      branch_id=excluded.branch_id,password_hash=excluded.password_hash,salt=excluded.salt,iterations=excluded.iterations,verified_at=excluded.verified_at`)
    .run(staff.userId, staff.email.toLowerCase(), staff.displayName, staff.role, staff.branchId, hash, salt, iterations, new Date().toISOString());
}

export function verifyCachedCredential(email: string, password: string): StaffIdentity | null {
  const row = db.prepare('select * from staff_credentials where email=?').get(email.toLowerCase()) as any;
  if (!row) return null;
  const verifiedAt = Date.parse(row.verified_at || '');
  if (!Number.isFinite(verifiedAt) || Date.now() - verifiedAt > OFFLINE_DAYS * 86_400_000) return null;
  const candidate = Buffer.from(hashPassword(password, row.salt, Number(row.iterations)), 'hex');
  const expected = Buffer.from(row.password_hash, 'hex');
  if (candidate.length !== expected.length || !crypto.timingSafeEqual(candidate, expected)) return null;
  return { userId: row.user_id, email: row.email, displayName: row.display_name, role: row.role, branchId: row.branch_id };
}

export function openSession(staff: StaffIdentity) {
  const token = crypto.randomBytes(32).toString('hex');
  const id = crypto.randomUUID();
  const now = new Date();
  db.prepare('insert into staff_sessions(id,user_id,display_name,role,token_hash,created_at,expires_at,offline_until,revoked_at) values(?,?,?,?,?,?,?,?,null)')
    .run(id, staff.userId, staff.displayName, staff.role, sha256(token), now.toISOString(),
      new Date(now.getTime() + SESSION_HOURS * 3_600_000).toISOString(), new Date(now.getTime() + OFFLINE_DAYS * 86_400_000).toISOString());
  return { token, expiresAt: new Date(now.getTime() + SESSION_HOURS * 3_600_000).toISOString(), staff };
}

export function resolveSession(token: string | undefined): { staff: StaffIdentity; expiresAt: string } | null {
  if (!token) return null;
  const row = db.prepare('select * from staff_sessions where token_hash=? and revoked_at is null').get(sha256(token)) as any;
  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) return null;
  return { staff: { userId: row.user_id, email: '', displayName: row.display_name, role: row.role, branchId: null }, expiresAt: row.expires_at };
}

export function closeSession(token: string) {
  db.prepare('update staff_sessions set revoked_at=? where token_hash=? and revoked_at is null').run(new Date().toISOString(), sha256(token));
}

export function sha256(value: string) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/** Check the password with Supabase the way the admin site does, then read the profile. */
export async function verifyOnline(email: string, password: string): Promise<{ staff?: StaffIdentity; error?: string; offline?: boolean }> {
  const url = (process.env.BRANCH_SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.BRANCH_SUPABASE_ANON_KEY || '';
  if (!url || !key) return { offline: true };
  try {
    const tokenResponse = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { apikey: key, 'content-type': 'application/json' },
      body: JSON.stringify({ email: email.toLowerCase(), password }), signal: AbortSignal.timeout(10_000),
    });
    if (tokenResponse.status === 400 || tokenResponse.status === 401) return { error: 'INVALID_CREDENTIALS' };
    if (!tokenResponse.ok) return { offline: true };
    const session = await tokenResponse.json() as { access_token?: string; user?: { id?: string } };
    if (!session.access_token || !session.user?.id) return { error: 'INVALID_CREDENTIALS' };
    const profileResponse = await fetch(`${url}/rest/v1/profiles?select=full_name,role,branch_id,active&id=eq.${session.user.id}`, {
      headers: { apikey: key, Authorization: `Bearer ${session.access_token}` }, signal: AbortSignal.timeout(10_000),
    });
    if (!profileResponse.ok) return { offline: true };
    const rows = await profileResponse.json() as any[];
    const profile = rows?.[0];
    if (!profile) return { error: 'NO_PROFILE' };
    if (profile.active === false) return { error: 'ACCOUNT_INACTIVE' };
    const deviceBranch = process.env.BRANCH_ID || '';
    if (deviceBranch && profile.branch_id && profile.branch_id !== deviceBranch) return { error: 'WRONG_BRANCH' };
    if (!profile.branch_id && !['super_admin', 'admin', 'accountant'].includes(String(profile.role))) return { error: 'WRONG_BRANCH' };
    return { staff: { userId: session.user.id, email: email.toLowerCase(), displayName: profile.full_name || null, role: String(profile.role), branchId: profile.branch_id || null } };
  } catch {
    return { offline: true };
  }
}

export const STAFF_SIGNIN_ENABLED = process.env.BRANCH_STAFF_SIGNIN === '1';
