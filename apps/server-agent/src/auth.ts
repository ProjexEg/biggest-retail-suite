// Signing the local server in as its own account (server_operator), and what that account may do.
// The password never leaves this process; the refresh token is kept beside the other secrets in
// server-config.json, outside the program folder, so an upgrade cannot wipe it.
import { apiFetch, isBlockedPage } from './http.js';

export type ServerSession = {
  accessToken: string;
  refreshToken: string;
  userId: string;
  email: string;
  expiresAt: number;
  permissions: string[];
  fetchedAt: string;
};

type AuthConfig = { supabaseUrl: string; supabaseAnonKey: string; cloudApiUrl: string };

function authBase(cfg: AuthConfig) {
  if (!cfg.supabaseUrl) throw new Error('SUPABASE_URL_REQUIRED');
  return cfg.supabaseUrl.replace(/\/$/, '');
}

async function readJson(response: Response, what: string): Promise<any> {
  const text = await response.text();
  if (isBlockedPage(response, text)) throw new Error(`BLOCKED_BY_CLOUDFLARE_1010 (${what})`);
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { message: text.slice(0, 300) }; }
  if (!response.ok) throw new Error(`${what}: ${body?.error_description || body?.msg || body?.message || body?.error || response.status}`);
  return body;
}

/** Password sign-in. Returns the session plus the account's permission set. */
export async function signIn(cfg: AuthConfig, email: string, password: string): Promise<ServerSession> {
  const response = await apiFetch(`${authBase(cfg)}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: cfg.supabaseAnonKey },
    body: JSON.stringify({ email, password }),
  }, 15000);
  const body = await readJson(response, 'sign-in');
  const session: ServerSession = {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    userId: body.user?.id,
    email: body.user?.email || email,
    expiresAt: Date.now() + Number(body.expires_in || 3600) * 1000,
    permissions: [],
    fetchedAt: new Date().toISOString(),
  };
  session.permissions = await loadPermissions(cfg, session);
  return session;
}

export async function refresh(cfg: AuthConfig, session: ServerSession): Promise<ServerSession> {
  const response = await apiFetch(`${authBase(cfg)}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: cfg.supabaseAnonKey },
    body: JSON.stringify({ refresh_token: session.refreshToken }),
  }, 15000);
  const body = await readJson(response, 'refresh');
  const next: ServerSession = { ...session, accessToken: body.access_token, refreshToken: body.refresh_token || session.refreshToken, expiresAt: Date.now() + Number(body.expires_in || 3600) * 1000, fetchedAt: new Date().toISOString() };
  next.permissions = await loadPermissions(cfg, next);
  return next;
}

/** The permission keys this account holds, through its role and any custom role. */
export async function loadPermissions(cfg: AuthConfig, session: ServerSession): Promise<string[]> {
  const keys = new Set<string>();
  try {
    const roleResponse = await apiFetch(`${authBase(cfg)}/rest/v1/profiles?id=eq.${session.userId}&select=role,custom_role_id`, {
      headers: { apikey: cfg.supabaseAnonKey, authorization: `Bearer ${session.accessToken}` },
    });
    const rows = await readJson(roleResponse, 'profile');
    const profile = Array.isArray(rows) ? rows[0] : null;
    if (profile?.role) {
      const matrix = await apiFetch(`${authBase(cfg)}/rest/v1/role_permissions?role=eq.${profile.role}&allowed=eq.true&select=permission`, {
        headers: { apikey: cfg.supabaseAnonKey, authorization: `Bearer ${session.accessToken}` },
      });
      for (const row of (await readJson(matrix, 'permissions')) || []) keys.add(row.permission);
    }
    if (profile?.custom_role_id) {
      const custom = await apiFetch(`${authBase(cfg)}/rest/v1/role_permission_sets?role_id=eq.${profile.custom_role_id}&allowed=eq.true&select=permission`, {
        headers: { apikey: cfg.supabaseAnonKey, authorization: `Bearer ${session.accessToken}` },
      });
      for (const row of (await readJson(custom, 'custom permissions')) || []) keys.add(row.permission);
    }
  } catch { /* an offline or blocked read leaves the cached set in place; it never widens */ }
  return [...keys];
}

/** Every server action, written with the account's own token so the audit row names a real person. */
export async function logAction(cfg: AuthConfig, session: ServerSession | null, action: string, entity: string, entityId: string | null, after: Record<string, unknown> = {}): Promise<boolean> {
  if (!session?.accessToken || !cfg.supabaseUrl) return false;
  try {
    const response = await apiFetch(`${authBase(cfg)}/rest/v1/rpc/log_server_action`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: cfg.supabaseAnonKey, authorization: `Bearer ${session.accessToken}` },
      body: JSON.stringify({ p_action: action, p_entity: entity, p_entity_id: entityId, p_after: after }),
    }, 8000);
    const text = await response.text();
    return response.ok && !isBlockedPage(response, text);
  } catch { return false; }
}
