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
    const raw = code.split('\n')[0].slice(0, 200);
    throw new CloudError(arabicCloudError(raw, response.status), response.status, raw);
  }
  return body;
}

/** A table read: the path is everything after /rest/v1/. */
/** PostgREST and Supabase answer in English, and their words reached the cashier: «permission denied for table sales»
 *  tells the person at the counter nothing they can act on. Anything the server already wrote in Arabic - every
 *  database function in this project does - is passed through untouched, and the raw text still rides along as the
 *  code for the office. */
function arabicCloudError(raw: string, status: number): string {
  if (/[؀-ۿ]/.test(raw)) return raw;
  const text = raw.toLowerCase();
  if (text.includes('jwt expired') || text.includes('invalid jwt') || text.includes('invalid claim')) return 'انتهت صلاحية الجلسة — سجّل الدخول من جديد.';
  if (text.includes('permission denied') || status === 403) return 'الحساب ده مش مسموح له بالعملية دي.';
  if (text.includes('duplicate key')) return 'السجل موجود بالفعل.';
  if (text.includes('invalid input syntax') || text.includes('invalid request')) return 'بيانات غير صحيحة وصلت للسيرفر.';
  if (status === 404) return 'مفيش رد من السيرفر على الطلب ده.';
  if (status >= 500) return 'السيرفر مش قادر يخدم الطلب دلوقتي — جرّب تاني.';
  return raw;
}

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
