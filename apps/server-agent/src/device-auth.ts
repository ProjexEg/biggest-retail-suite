// Who is asking to put a machine on the shop's network.
//
// A till on the shop's network has already signed a person in against the cloud account, so it can say who it is:
// it sends that session's access token, and this module asks Supabase whether the token is real and which company,
// branch and role the person behind it holds. The shop server then admits the machine to that branch only.
//
// Nothing here trusts the branch id the till sends: it is compared with the branch on the account, so a machine
// cannot register itself onto another branch by naming it.
import crypto from 'node:crypto';
import { apiFetch, isBlockedPage } from './http.js';

export type CloudIdentity = {
  userId: string;
  email: string | null;
  companyId: string | null;
  branchId: string | null;
  role: string | null;
};

export type AuthConfig = { supabaseUrl: string; supabaseAnonKey: string };

/** The roles that may stand at a till or a branch machine. */
const TILL_ROLES = new Set(['super_admin', 'admin', 'branch_manager', 'stock_keeper', 'accountant', 'cashier']);

// A token is checked once and remembered briefly: a shop with eight tills re-registering after a restart must not
// send eight sign-in checks at the same second, and a revoked token stops working within the minute.
const CACHE_MS = 60_000;
const cache = new Map<string, { expiresAt: number; identity: CloudIdentity | null }>();

export function clearIdentityCache() {
  cache.clear();
}

async function readJson(response: Response): Promise<any> {
  const text = await response.text();
  if (isBlockedPage(response, text)) return null;
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}

/**
 * Resolves an access token to the account behind it, or null when the cloud does not accept it.
 * `null` is the answer for an expired, forged or revoked token; the caller must refuse, not fall back.
 */
export async function verifyCloudToken(cfg: AuthConfig, accessToken: string): Promise<CloudIdentity | null> {
  const token = String(accessToken || '').trim();
  if (!token || token.length > 4000) return null;
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) return null;
  const key = crypto.createHash('sha256').update(token).digest('hex');
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.identity;

  const base = cfg.supabaseUrl.replace(/\/$/, '');
  let identity: CloudIdentity | null = null;
  try {
    const userResponse = await apiFetch(`${base}/auth/v1/user`, {
      headers: { apikey: cfg.supabaseAnonKey, authorization: `Bearer ${token}` },
    }, 10_000);
    if (!userResponse.ok) throw new Error(`user: ${userResponse.status}`);
    const user = await readJson(userResponse);
    const userId = String(user?.id || '');
    if (!userId) throw new Error('user: no id');

    const profileResponse = await apiFetch(`${base}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=company_id,branch_id,role,active`, {
      headers: { apikey: cfg.supabaseAnonKey, authorization: `Bearer ${token}` },
    }, 10_000);
    if (!profileResponse.ok) throw new Error(`profile: ${profileResponse.status}`);
    const rows = await readJson(profileResponse);
    const profile = Array.isArray(rows) ? rows[0] : null;
    if (!profile || profile.active === false) throw new Error('profile: inactive');
    if (!TILL_ROLES.has(String(profile.role))) throw new Error('profile: not a till role');

    identity = {
      userId,
      email: user?.email ? String(user.email) : null,
      companyId: profile.company_id ? String(profile.company_id) : null,
      branchId: profile.branch_id ? String(profile.branch_id) : null,
      role: profile.role ? String(profile.role) : null,
    };
  } catch {
    identity = null;
  }
  if (cache.size > 500) cache.clear();
  cache.set(key, { expiresAt: Date.now() + CACHE_MS, identity });
  return identity;
}

/**
 * Whether this account may register a machine for this branch of this company.
 *
 * A branch account belongs to its own branch. A company-wide account (admin, super admin) has no branch of its
 * own and works from the branch it chose, so it may register there - but only inside its own company.
 */
export function identityMayRegister(identity: CloudIdentity, branch: { id: string; company_id: string }): boolean {
  if (identity.companyId && identity.companyId !== branch.company_id) return false;
  if (!identity.companyId) return false;
  if (identity.branchId) return identity.branchId === branch.id;
  return identity.role === 'super_admin' || identity.role === 'admin';
}
