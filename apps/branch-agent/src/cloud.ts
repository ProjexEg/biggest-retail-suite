// Reading the website's own data from the till.
//
// Every call goes through Supabase with the signed-in person's own token, so the same row-level rules
// that scope the website scope the till: a branch account sees its branch's sales, returns, attendance
// and shifts, and only its own transfers. No service key is used here.
import { supabaseAnonKey, supabaseUrl, userAgent } from './config.js';

export class CloudError extends Error {
  status: number;
  code: string;
  constructor(code: string, status = 502, message?: string) {
    super(message || code);
    this.code = code;
    this.status = status;
  }
}

function endpoint(path: string) {
  const base = supabaseUrl();
  if (!base) throw new CloudError('CLOUD_NOT_CONFIGURED', 503, 'لم تُضبط بيانات الاتصال بالخادم.');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

async function call(path: string, accessToken: string, init: RequestInit = {}) {
  const response = await fetch(endpoint(path), {
    ...init,
    headers: {
      apikey: supabaseAnonKey(),
      authorization: `Bearer ${accessToken}`,
      'user-agent': userAgent(),
      'content-type': 'application/json',
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!response.ok) {
    const code = String(body?.message || body?.error_description || body?.code || body?.error || `HTTP_${response.status}`);
    throw new CloudError(code.split('\n')[0].slice(0, 200), response.status, code);
  }
  return body;
}

/** A table read: the path is everything after /rest/v1/. */
export function selectRows(path: string, accessToken: string) {
  return call(`/rest/v1/${path}`, accessToken, { method: 'GET' });
}

/** A database function, the same ones the website calls. */
export function rpc(name: string, args: Record<string, unknown>, accessToken: string) {
  return call(`/rest/v1/rpc/${name}`, accessToken, { method: 'POST', body: JSON.stringify(args) });
}

export function insertRow(path: string, values: unknown, accessToken: string) {
  return call(`/rest/v1/${path}`, accessToken, { method: 'POST', body: JSON.stringify(values), headers: { prefer: 'return=representation' } });
}

export function q(value: string) { return encodeURIComponent(value); }
