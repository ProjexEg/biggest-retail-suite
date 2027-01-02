import { readProviderUsage, type ProviderUsageEnv } from './provider-usage';
import { trackingMiss } from './tracking';
import { storeItemLine, sellableOnline } from './store-items';
import { readStoreVisit } from './store-insights';
import { batches } from './stock-batch';
import { Hono } from 'hono';
import { bodyCapForRequest, bodyTooLarge, hitRateLimit, isImageUpload, limitForPath, MAX_IMAGE_BYTES } from './rate-limit';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { assertSafeImportUrl, parseProductHtml, parseShopifyProduct, sniffImage, type ImportedProduct } from './product-import';

type Env = ProviderUsageEnv & {
  ADMIN_ORIGIN?: string;
  STORE_ORIGIN?: string;
  DEVICE_TOKEN_SECRET?: string;
  STORE_COMPANY_ID?: string;
  STORE_LOCATION_ID?: string;
  STORE_WHATSAPP_NUMBER?: string;
  BACKUP_REPORT_TOKEN?: string;
  /** Optional operator token: with it, /v1/health returns the detailed checks. Without it, the endpoint only answers "alive". */
  SUPABASE_JWT_SECRET?: string;
  SERVER_API_TOKEN?: string;
  R2_PUBLIC_URL?: string;
  STORE_MAX_ORDER_ITEMS?: string;
  /** Extra hosts a linked product picture may come from, comma separated (the media bucket is always allowed). */
  STORE_IMAGE_HOSTS?: string;
  PRODUCT_MEDIA?: { put: (key: string, value: ArrayBuffer, options?: any) => Promise<unknown>; delete: (key: string) => Promise<void> };
};
const app = new Hono<{ Bindings: Env }>();
const ALLOWED_ORIGINS = (env: Env) => [env.ADMIN_ORIGIN, env.STORE_ORIGIN, 'http://localhost:3000', 'http://localhost:3001'].filter(Boolean);
const dbFor = (env: Env) => {
  const secret = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!env.SUPABASE_URL || !secret) throw new Error('SUPABASE_SERVER_SECRET_MISSING');
  return createClient(env.SUPABASE_URL, secret, { auth: { persistSession: false, autoRefreshToken: false } });
};

// The key must be the SECRET (service role) key. A publishable/anon key reads nothing and shows up as "permission denied".
function keyProblem(env: Env): string | null {
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!key) return 'المفتاح السري غير مضبوط (SUPABASE_SECRET_KEY).';
  if (key.startsWith('sb_publishable_')) return 'المفتاح المضبوط هو Publishable (عام). ضع المفتاح السري sb_secret_… من Project Settings ← API Keys.';
  if (key.split('.').length === 3) {
    try { const role = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role; if (role !== 'service_role') return `هذا المفتاح من نوع ${role}. المطلوب service_role (المفتاح السري).`; } catch { /* opaque key */ }
  }
  return null;
}
const withHint = (message: string, env: Env) => /permission denied/i.test(message) ? `${message} — ${keyProblem(env) || 'طبّق Migration 0026 (صلاحيات service_role) من SQL Editor.'}` : message;
// The store company is STORE_COMPANY_ID, or (when unset) the only company in the database (BIGGEST is a single-company system).
const storeCompanyCache = new Map<string, string>();
async function resolveStoreCompany(env: Env): Promise<{ id: string } | { error: string; message: string }> {
  if (env.STORE_COMPANY_ID) return { id: env.STORE_COMPANY_ID };
  const key = String(env.SUPABASE_URL);
  const cached = storeCompanyCache.get(key);
  if (cached) return { id: cached };
  try {
    const { data, error } = await dbFor(env).from('companies').select('id').limit(2);
    if (error) { console.error('[store] company lookup failed', error.message); return { error: 'STORE_COMPANY_LOOKUP_FAILED', message: 'تعذر قراءة جدول الشركات: ' + error.message }; }
    if (!data || data.length !== 1) return { error: 'STORE_NOT_CONFIGURED', message: `حدد STORE_COMPANY_ID في إعدادات الـ API (وُجد ${data?.length ?? 0} شركة).` };
    storeCompanyCache.set(key, data[0].id);
    return { id: data[0].id };
  } catch (e) {
    console.error('[store] company lookup threw', e instanceof Error ? e.message : e);
    return { error: 'SUPABASE_NOT_CONFIGURED', message: 'تحقق من SUPABASE_URL والمفتاح السري في .dev.vars.' };
  }
}
// storage_key may be an R2 object key, an https URL (linked external image) or a store-relative /demo-media/ path (demo data only).
function resolveImageUrl(base: string, key: string) {
  if (/^https:\/\/[^\s]+$/.test(key)) return key;
  if (/^\/demo-media\/[A-Za-z0-9/_.-]+$/.test(key)) return key;
  return base ? `${base}/${key}` : '';
}

// A linked picture is not copied into the bucket: the storefront hands its URL to the browser and to the image
// optimizer, which only render hosts they are configured for. A link to anything else is an image the page cannot show
// and, in a product gallery, a request from every visitor to somebody else's server. Only the media bucket and the
// hosts an operator names in STORE_IMAGE_HOSTS are accepted.
function linkedImageAllowed(env: Env, url: URL): boolean {
  const allowed = new Set<string>();
  const add = (value?: string) => { try { const host = new URL(String(value || '')).hostname.toLowerCase(); if (host) allowed.add(host); } catch { /* not a URL */ } };
  add(publicMediaBase(env.R2_PUBLIC_URL));
  add(env.SUPABASE_URL);
  for (const entry of String(env.STORE_IMAGE_HOSTS || '').split(',')) { const host = entry.trim().toLowerCase(); if (host) allowed.add(host); }
  return allowed.has(url.hostname.toLowerCase());
}

function publicMediaBase(value?: string) {
  try {
    const parsed = new URL(value || '');
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) return '';
    return parsed.origin + parsed.pathname.replace(/\/$/, '');
  } catch { return ''; }
}
/** Path ids are checked before they reach the database, so a malformed id is a 400 and not a query. */
const isUuid = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const jsonError = (code: string, status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 426 | 429 | 500 | 503, message?: string) => ({ error: code, ...(message ? { message } : {}) });

async function sha256Hex(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, '0')).join('');
}
function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
/**
 * The sentence the till shows for an event the database refused. The shop server answers the same question in
 * lan.ts; the cloud answered nothing at all, so a quarantined sale was acknowledged as delivered and cleared
 * from the till's queue.
 */
function refusalReason(code: string) {
  if (code.startsWith('UNSUPPORTED_BRANCH_EVENT')) return `السحابة لا تعرف نوع العملية ${code.split(':')[1] || ''} — العملية لم تُطبَّق، ولسه في طابور الجهاز.`;
  if (code === 'SALE_NOT_FOUND') return 'فاتورة المرتجع غير موجودة على السحابة — المرتجع لم يُطبَّق، ولسه في طابور الجهاز.';
  if (code === 'SHIFT_NOT_FOUND') return 'الوردية غير موجودة على السحابة — العملية لم تُطبَّق، ولسه في طابور الجهاز.';
  if (code === 'RETURN_QUANTITY_EXCEEDED') return 'الكمية المرتجعة أكبر من المبيعة — المرتجع لم يُطبَّق.';
  // 0271 answers a return that is more than what was sold and not yet returned with its own code (the live body's
  // code since 0235). Without this line the till showed the raw word to the person at the counter.
  if (code === 'RETURN_EXCEEDS_SOLD') return 'الكمية المرتجعة أكبر من المبيعة وغير المرتجعة — المرتجع لم يُطبَّق.';
  if (code === 'VARIANT_NOT_ON_SALE') return 'الصنف مش على الفاتورة الأصلية — المرتجع لم يُطبَّق.';
  if (code === 'OUTSIDE_BRANCH_HOURS') return 'المرتجع خارج ساعات عمل الفرع — لم يُطبَّق.';
  if (code === 'FORBIDDEN_BRANCH') return 'الفاتورة دي لفرع تاني — المرتجع لم يُطبَّق.';
  if (code === 'RETURN_WINDOW_EXPIRED') return 'فات الفترة المسموح بيها للاسترجاع — المرتجع لم يُطبَّق.';
  if (code === 'SALE_IS_VOID') return 'الفاتورة ملغاة — المرتجع لم يُطبَّق.';
  if (code === 'BRANCH_LOCATION_NOT_CONFIGURED') return 'موقع الفرع غير مضبوط على السحابة — العملية لم تُطبَّق.';
  if (code === 'CASHBOX_NOT_CONFIGURED') return 'الفرع ليس له خزينة مفعّلة — العملية لم تُسجَّل والفلوس ما اتحسبتش.';
  // 0271: the destination drawer for online money, or the drawer a void refunds from, is stopped. The money must not
  // land in a closed box, so the operation is refused until someone picks an open drawer.
  if (code === 'CASHBOX_NOT_ACTIVE') return 'الخزنة المختارة متوقفة — اختر خزنة مفعّلة، والعملية لسه ما اتسجلتش.';
  // One shift per branch per day (0147). The second till that opened its own drawer is refused by that index, and
  // the person at the counter has to be told what to do instead of reading a Postgres sentence about a constraint.
  if (code === 'SHIFT_ALREADY_OPEN') return 'الفرع عنده وردية مفتوحة على جهاز تاني. الجهاز ده يشتغل على وردية الفرع، أو المدير يقفلها من شاشة الورديات. العملية مش هتتكرر.';
  if (code === 'NOT_APPLIED') return 'السحابة لم تُطبّق العملية — لسه في طابور الجهاز.';
  return `السحابة رفضت العملية (${code}) — لسه في طابور الجهاز.`;
}
function normalizeDigits(value: string) {
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  const eastern = '۰۱۲۳۴۵۶۷۸۹';
  return value.replace(/[٠-٩]/g, x => String(arabic.indexOf(x))).replace(/[۰-۹]/g, x => String(eastern.indexOf(x))).replace(/\D/g, '');
}
function normalizeEgyptPhone(value: string) {
  let digits = normalizeDigits(value);
  if (digits.startsWith('0020')) digits = digits.slice(4);
  else if (digits.startsWith('20') && digits.length > 10) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return `+20${digits}`;
}
// The 27 governorates the checkout offers, and the spellings people arrive with. The order used to store whatever text
// the caller sent, so the same governorate was counted as three different places in the reports.
const GOVERNORATES = ['القاهرة', 'الجيزة', 'القليوبية', 'الإسكندرية', 'البحيرة', 'مطروح', 'الدقهلية', 'الغربية', 'كفر الشيخ', 'المنوفية',
  'الشرقية', 'دمياط', 'بورسعيد', 'الإسماعيلية', 'السويس', 'شمال سيناء', 'جنوب سيناء', 'الفيوم', 'بني سويف', 'المنيا',
  'أسيوط', 'سوهاج', 'قنا', 'الأقصر', 'أسوان', 'البحر الأحمر', 'الوادي الجديد'];
const GOVERNORATE_ALIASES: Record<string, string> = {
  cairo: 'القاهرة', giza: 'الجيزة', alexandria: 'الإسكندرية', dakahlia: 'الدقهلية', 'red sea': 'البحر الأحمر',
  behira: 'البحيرة', beheira: 'البحيرة', fayoum: 'الفيوم', gharbia: 'الغربية', ismailia: 'الإسماعيلية',
  menoufia: 'المنوفية', minya: 'المنيا', qaliubiya: 'القليوبية', 'new valley': 'الوادي الجديد', suez: 'السويس',
  aswan: 'أسوان', assiut: 'أسيوط', 'beni suef': 'بني سويف', 'port said': 'بورسعيد', damietta: 'دمياط', sharqia: 'الشرقية',
  'south sinai': 'جنوب سيناء', 'kafr el-sheikh': 'كفر الشيخ', matrouh: 'مطروح', luxor: 'الأقصر', qena: 'قنا',
  'north sinai': 'شمال سيناء', sohag: 'سوهاج',
};
const looseArabic = (text: string) => text.replace(/[أإآا]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
function normalizeGovernorate(value: string): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const exact = GOVERNORATES.find(item => item === raw);
  if (exact) return exact;
  const alias = GOVERNORATE_ALIASES[raw.toLowerCase().replace(/^el-|^al-/, '')];
  if (alias) return alias;
  const loose = looseArabic(raw);
  // A name that is not one of the 27 is kept as typed: refusing the order over a spelling is worse than a stray row.
  return GOVERNORATES.find(item => looseArabic(item) === loose) || raw.slice(0, 80);
}

// A number is only an Egyptian mobile if it starts like one: 20 then 10, 11, 12 or 15 and eight digits. The check used
// to be a length, so +20 999… and +20 123… were accepted and the shop got orders it could never call back.
function isEgyptMobile(normalized: string) {
  return /^20(10|11|12|15)\d{8}$/.test(normalizeDigits(normalized));
}
// The caller's address, as the edge recorded it. Only cf-connecting-ip is read: x-forwarded-for is a header the
// client writes, so a caller could send a different one per request and mint a fresh budget each time.
function clientIp(c: any): string {
  return c.req.header('cf-connecting-ip') || 'unknown';
}

// A setting that does not parse is the default, not "no limit": Number('abc') is NaN, and max(NaN) let an order carry
// any number of lines.
function maxOrderItems(env: Env): number {
  const configured = Number(env.STORE_MAX_ORDER_ITEMS);
  return Number.isInteger(configured) && configured >= 1 && configured <= 100 ? configured : 15;
}

// A device token is 32 random bytes in hex (branch-agent writes it), and it is also the per-device rate-limit key.
// A value that is not token-shaped is ignored rather than counted: an invented key would add a map entry per request.
const DEVICE_TOKEN = /^[A-Za-z0-9._:-]{6,128}$/;
function deviceKey(c: any): string {
  const raw = c.req.header('x-device-token') || c.req.query('deviceId') || '';
  return DEVICE_TOKEN.test(raw) ? raw : '';
}

async function fetchAllRows<T = any>(queryFactory: () => any, pageSize = 1000, maximum = 50_000): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; offset < maximum; offset += pageSize) {
    const { data, error } = await queryFactory().range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = (data || []) as T[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

app.use('*', cors({
  // Only the sites the suite runs on are answered. An unknown origin used to be echoed as the string 'null', which is
  // itself a real origin (any sandboxed iframe, any file:// page), so the API handed a stranger's page a pass it
  // could read with. Nothing is sent back for an origin that is not on the list.
  origin: (origin, c) => origin && ALLOWED_ORIGINS(c.env).includes(origin) ? origin : undefined,
  allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization', 'X-Device-Token', 'Idempotency-Key'],
  exposeHeaders: ['X-Request-Id'],
  maxAge: 86400,
}));
let storeInsightsRateSalt: string | undefined;

// This endpoint is deliberately best-effort and separate from the usual API limiter.
// Do not persist network addresses as part of analytics.
// The store reports a page view with a POST. A browser, a link checker or a monitoring probe that asks the same
// address with a GET is not an error and has nothing to record: answer it with an empty 204 instead of a 404 that
// reads like a broken shop in every network panel.
app.get('/v1/store/insights', c => c.body(null, 204));

app.post('/v1/store/insights', async c => {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  const origin = c.req.header('Origin');
  if (!origin || origin !== c.env.STORE_ORIGIN || c.req.header('Sec-GPC') === '1' || c.req.header('DNT') === '1') return c.body(null, 204);
  const ip = c.req.header('cf-connecting-ip') || 'local';
  storeInsightsRateSalt ??= crypto.randomUUID();
  const rateKey = await sha256Hex(`${storeInsightsRateSalt}:${ip}`);
  if (!(await hitRateLimit(`store-insights:${rateKey}`, 30, 60_000))) return c.body(null, 204);
  const event = await readStoreVisit(c.req.raw);
  if (!event) return c.body(null, 204);
  const write = async () => {
    try {
      const company = await resolveStoreCompany(c.env);
      if ('error' in company) return;
      await dbFor(c.env).rpc('record_store_visit_event', {
        p_company: company.id, p_id: event.id, p_visitor: event.visitor, p_visit: event.visit,
        p_entry: event.entry, p_path: event.path, p_product: event.product ?? null,
      });
    } catch { /* Do not make the store depend on analytics or log visitor data. */ }
  };
  // Cloudflare owns the write after the response. Hono's test adapter has no execution context.
  let execution: typeof c.executionCtx | undefined;
  try { execution = c.executionCtx; } catch { /* local request adapter */ }
  if (execution) execution.waitUntil(write()); else await write();
  return c.body(null, 204);
});

app.use('*', async (c, next) => {
  const requestId = crypto.randomUUID();
  c.header('X-Request-Id', requestId);
  // Every request is counted twice: once per caller address and once per device, so one noisy client
  // cannot spend the whole branch's budget. The store's public order endpoints get a tighter budget.
  // The counter is in memory inside this Worker instance and needs no storage binding.
  if (c.req.path.startsWith('/v1/')) {
    const limits = limitForPath(c.req.path);
    const ip = clientIp(c);
    const device = deviceKey(c);
    const ipOk = await hitRateLimit(`ip:${ip}:${c.req.path.split('/').slice(0, 4).join('/')}`, limits.perIp, limits.windowMs);
    const deviceOk = device ? await hitRateLimit(`dev:${device}:${c.req.path.split('/').slice(0, 4).join('/')}`, limits.perDevice, limits.windowMs) : true;
    if (!ipOk || !deviceOk) {
      c.header('Retry-After', String(Math.ceil(limits.windowMs / 1000)));
      return c.json(jsonError('RATE_LIMITED', 429, 'محاولات كتير في وقت قصير — استنى شوية وجرب تاني.'), 429);
    }
    const upload = isImageUpload(c.req.method, c.req.path, c.req.header('content-type'));
    const cap = bodyCapForRequest(c.req.method, c.req.path, c.req.header('content-type'));
    if (!upload && bodyTooLarge(c.req.header('content-length'), cap)) {
      return c.json(jsonError('PAYLOAD_TOO_LARGE', 413, `حجم الطلب أكبر من ${Math.round(cap / 1024)} كيلوبايت. قلّل الحجم ثم أعد المحاولة.`), 413);
    }
  }
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  // The API only ever returns JSON: nothing may be loaded from it, framed, or used as a base.
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  // The public catalogue is the same answer for everyone, so it is cached at the edge and served stale while it is
  // refreshed behind the request. Fifteen seconds meant the shop paid the full build several times a minute - the
  // catalogue is the slowest thing the store asks for and the one the customer waits on. A minute at the edge with five
  // minutes of stale-while-revalidate keeps the first paint fast, and the office's own save still purges it.
  // The product lookup and the sitemap are the same answer for everyone too: the storefront's own pages fetch them on
  // every revalidation, and each miss was a worker invocation plus a database round trip.
  const publicRead = c.req.method === 'GET'
    && ['/v1/store/catalog', '/v1/storefront/public', '/v1/store/product', '/v1/store/sitemap'].includes(c.req.path);
  // No browser cache: the office's save purges the edge, but nothing can purge a copy already in a customer's browser,
  // and a stale price on the card is a price the customer cannot buy at. The edge copy keeps the shop fast.
  c.header('Cache-Control', publicRead ? 'public, max-age=0, s-maxage=60, stale-while-revalidate=300' : 'no-store');
  if (publicRead) c.header('CDN-Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  if (isImageUpload(c.req.method, c.req.path, c.req.header('content-type'))) {
    return bodyLimit({ maxSize: bodyCapForRequest(c.req.method, c.req.path, c.req.header('content-type')),
      onError: () => c.json(jsonError('IMAGE_SIZE_INVALID', 413, 'حجم الملف أكبر من الحد الأقصى للرفع (10 ميجابايت). صغّر الصورة أو اختر صورة أصغر.'), 413),
    })(c, next);
  }
  await next();
});

app.get('/health', c => c.json({ ok: true, service: 'retail-suite-api', time: new Date().toISOString() }));


// A session that cannot be checked is not the same as a session that has ended. Supabase answers an expired or tampered
// token with 400/401; a timeout, a rate limit or an outage answers something else, and reading that as «انتهت جلسة
// الدخول» sends the person to the login screen while their token is still good. Only a real rejection is a 401.
function sessionFailure(authError: any) {
  const status = Number(authError?.status || authError?.statusCode || 0);
  return status && status !== 400 && status !== 401 && status !== 403 ? 'PERMISSION_CHECK_FAILED' as const : 'INVALID_SESSION' as const;
}

function base64UrlBytes(value: string) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// The worker asked Supabase who a token belongs to on every single call. That is one round trip to the auth service per
// request, it is rate limited, and when the limit answered 429 the worker told the person their session had ended while
// the token was still good for the better part of an hour. A token this project signed is checked here instead:
// signature, expiry, audience. When the project signs with the shared JWT secret that is the whole check; otherwise one
// answer per token is kept for a minute, so a burst of saves is one lookup rather than one per request.
const sessionCache = new Map<string, { id: string; until: number }>();

async function verifyLocalJwt(token: string, secret: string) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('HMAC', key, base64UrlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlBytes(parts[1])));
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && Number(payload.exp) + 30 < now) return null;
    if (payload.nbf && Number(payload.nbf) - 30 > now) return null;
    if (payload.aud && payload.aud !== 'authenticated') return null;
    if (typeof payload.sub !== 'string') return null;
    return { id: payload.sub as string, exp: Number(payload.exp || 0) };
  } catch { return null; }
}

// This project signs session tokens with ES256 and publishes the public key at the auth service's JWKS endpoint, so the
// worker can check a token without any shared secret at all: fetch the keys, keep them, and verify. The secret path
// below stays for a project that still signs symmetrically, and the auth service stays as the last resort.
type Jwk = JsonWebKey & { kid?: string };
let jwksCache: { keys: Jwk[]; at: number } | null = null;

async function projectJwks(env: Env, force = false) {
  if (!force && jwksCache && Date.now() - jwksCache.at < 10 * 60_000) return jwksCache.keys;
  try {
    const response = await fetch(`${String(env.SUPABASE_URL).replace(/\/$/, '')}/auth/v1/.well-known/jwks.json`);
    if (!response.ok) return jwksCache?.keys || [];
    const body: any = await response.json();
    const keys = Array.isArray(body?.keys) ? body.keys as Jwk[] : [];
    jwksCache = { keys, at: Date.now() };
    return keys;
  } catch { return jwksCache?.keys || []; }
}

async function verifyJwksJwt(env: Env, token: string) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header: any;
  try { header = JSON.parse(new TextDecoder().decode(base64UrlBytes(parts[0]))); } catch { return null; }
  if (!header?.kid || (header.alg !== 'ES256' && header.alg !== 'RS256')) return null;
  let keys = await projectJwks(env);
  let jwk = keys.find(key => key.kid === header.kid);
  if (!jwk) { keys = await projectJwks(env, true); jwk = keys.find(key => key.kid === header.kid); }
  if (!jwk) return null;
  try {
    const algorithm = header.alg === 'ES256' ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('jwk', jwk, algorithm as any, false, ['verify']);
    const valid = await crypto.subtle.verify(algorithm as any, key, base64UrlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlBytes(parts[1])));
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && Number(payload.exp) + 30 < now) return null;
    if (payload.nbf && Number(payload.nbf) - 30 > now) return null;
    if (payload.aud && payload.aud !== 'authenticated') return null;
    if (typeof payload.sub !== 'string') return null;
    return { id: payload.sub as string, exp: Number(payload.exp || 0) };
  } catch { return null; }
}

async function resolveSession(env: Env, db: any, token: string): Promise<{ id: string } | { error: 'INVALID_SESSION' | 'PERMISSION_CHECK_FAILED' }> {
  const cacheKey = await sha256Hex(token);
  const cached = sessionCache.get(cacheKey);
  if (cached && cached.until > Date.now()) return { id: cached.id };
  const published = await verifyJwksJwt(env, token);
  if (published) {
    const until = published.exp ? Math.min(published.exp * 1000 - 5_000, Date.now() + 5 * 60_000) : Date.now() + 60_000;
    if (sessionCache.size > 500) sessionCache.clear();
    sessionCache.set(cacheKey, { id: published.id, until });
    return { id: published.id };
  }
  if (env.SUPABASE_JWT_SECRET) {
    const local = await verifyLocalJwt(token, env.SUPABASE_JWT_SECRET);
    if (local) {
      const until = local.exp ? Math.min(local.exp * 1000 - 5_000, Date.now() + 5 * 60_000) : Date.now() + 60_000;
      if (sessionCache.size > 500) sessionCache.clear();
      sessionCache.set(cacheKey, { id: local.id, until });
      return { id: local.id };
    }
  }
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) return { error: sessionFailure(error) };
  if (sessionCache.size > 500) sessionCache.clear();
  sessionCache.set(cacheKey, { id: data.user.id, until: Date.now() + 60_000 });
  return { id: data.user.id };
}

async function authorizedCompanyAdmin(c: any) {
  const authorization = c.req.header('Authorization') || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return { error: 'AUTH_REQUIRED' as const };
  const db = dbFor(c.env);
  const session = await resolveSession(c.env, db, match[1]);
  if ('error' in session) return { error: session.error };
  const { data: profile, error: profileError } = await db.from('profiles')
    .select('id,company_id,branch_id,full_name,role,active')
    .eq('id', session.id).eq('active', true).maybeSingle();
  if (profileError || !profile || !['super_admin','admin'].includes(profile.role)) return { error: 'FORBIDDEN' as const };
  const typedProfile = profile as { id: string; company_id: string; branch_id: string | null; full_name: string; role: string; active: boolean };
  return { db, user: { id: session.id }, profile: typedProfile };
}

async function authorizedStorefrontEditor(c: any, settingKey: string) {
  const authorization = c.req.header('Authorization') || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return { error: 'AUTH_REQUIRED' as const };
  const db = dbFor(c.env);
  const session = await resolveSession(c.env, db, match[1]);
  if ('error' in session) return { error: session.error };
  const { data: profile, error: profileError } = await db.from('profiles')
    .select('id,company_id,branch_id,full_name,role,active')
    .eq('id', session.id).eq('active', true).maybeSingle();
  if (profileError) { logMediaFailure(c, 'editor_profile_lookup', profileError); return { error: 'PERMISSION_CHECK_FAILED' as const }; }
  if (!profile) return { error: 'FORBIDDEN' as const };
  // Single source of truth: the database decides (super admin | admin with permission and 'free' level | time-boxed grant).
  const { data: allowed, error: allowError } = await db.rpc('can_edit_storefront_setting_for', { p_user: profile.id, p_company: profile.company_id, p_key: settingKey });
  if (allowError) { logMediaFailure(c, 'catalog_permission_lookup', allowError); return { error: 'PERMISSION_CHECK_FAILED' as const }; }
  if (allowed !== true) return { error: 'FORBIDDEN' as const };
  return { db, user: { id: session.id }, profile };
}

const AUTH_MESSAGES: Record<string, string> = {
  AUTH_REQUIRED: 'سجّل الدخول من جديد ثم أعد المحاولة.',
  INVALID_SESSION: 'انتهت جلسة الدخول. سجّل الدخول من جديد.',
  // One message for every endpoint: the catalogue wording was shown even when a staff or finance call was refused.
  PERMISSION_CHECK_FAILED: 'تعذر التحقق من صلاحية الدخول الآن. أعد المحاولة، وإذا استمرت المشكلة تواصل مع مدير النظام.',
  FORBIDDEN: 'لا تملك صلاحية هذا الإجراء. اطلب من مدير النظام منحك الصلاحية من «الصلاحيات والتصاريح».',
};
function authFailure(c: any, code: string | undefined) {
  const status = code === 'PERMISSION_CHECK_FAILED' ? 503 : code === 'FORBIDDEN' ? 403 : 401;
  const key = code || 'AUTH_REQUIRED';
  return c.json(jsonError(key, status, AUTH_MESSAGES[key]), status);
}

app.get('/v1/admin/provider-usage', async c => {
  const auth = await authorizedCompanyAdmin(c);
  if ('error' in auth) return authFailure(c, auth.error);
  if (auth.profile.role !== 'super_admin') return authFailure(c, 'FORBIDDEN');
  const company = await resolveStoreCompany(c.env);
  if ('error' in company || auth.profile.company_id !== company.id) return authFailure(c, 'FORBIDDEN');
  return c.json({ providers: await readProviderUsage(c.env) });
});

// Delete a product. Children rows (images, variants, provenance) are removed first; when the product is
// already part of stock or sales history the delete is refused by the database and the product is archived instead.
app.delete('/v1/admin/models/:modelId', async c => {
  if (!isUuid(c.req.param('modelId'))) return c.json(jsonError('INVALID_ID', 400, 'المعرّف غير صالح.'), 400);
  const auth = await authorizedStorefrontEditor(c, 'catalog');
  if ('error' in auth) return authFailure(c, auth.error);
  const modelId = c.req.param('modelId');
  const { data: model } = await auth.db.from('models').select('id,code,name').eq('id', modelId).eq('company_id', auth.profile.company_id).maybeSingle();
  if (!model) return c.json(jsonError('MODEL_NOT_FOUND', 404, 'المنتج غير موجود أو تم حذفه بالفعل.'), 404);
  const { data: images } = await auth.db.from('model_images').select('id,storage_key,alt,sort_order').eq('model_id', modelId);
  // PostgREST cannot put two statements in one transaction, so a failure half way is undone here instead of left behind.
  // The sizes and the pictures are read before they are deleted and written back if the product row refuses to go: a
  // product that loses its sizes is invisible in the shop, unpriced in the cart and still listed in the console.
  const { data: variantRows, error: variantReadError } = await auth.db.from('variants').select('*').eq('model_id', modelId);
  if (variantReadError) return c.json(jsonError('DELETE_FAILED', 503, 'تعذر قراءة مقاسات المنتج. أعد المحاولة أو أبلغ مدير النظام.'), 503);
  const archive = async (reason: string) => {
    await auth.db.from('models').update({ active: false, published: false, featured: false }).eq('id', modelId).eq('company_id', auth.profile.company_id);
    await auth.db.from('audit_logs').insert({ company_id: auth.profile.company_id, actor_id: auth.profile.id, action: 'model.archived', entity: 'model', entity_id: modelId, after_data: { code: model.code, reason } });
    return c.json({ ok: true, archived: true, message: 'المنتج مرتبط بحركات مخزون أو مبيعات، فتمت أرشفته وإخفاؤه من المتجر بدل الحذف النهائي.' });
  };
  const { error: variantError } = await auth.db.from('variants').delete().eq('model_id', modelId);
  if (variantError) return archive('linked_history');
  const { error: imageError } = await auth.db.from('model_images').delete().eq('model_id', modelId);
  if (imageError) {
    if (variantRows?.length) await auth.db.from('variants').insert(variantRows);
    return c.json(jsonError('DELETE_FAILED', 422, 'تعذر حذف المنتج. أعد المحاولة أو أبلغ مدير النظام.'), 422);
  }
  const { error: modelError } = await auth.db.from('models').delete().eq('id', modelId).eq('company_id', auth.profile.company_id);
  if (modelError) {
    // Put the product back exactly as it was, then archive it: the caller asked for it gone, and a half-deleted product
    // is worse than one that is hidden.
    if (variantRows?.length) await auth.db.from('variants').insert(variantRows);
    if (images?.length) await auth.db.from('model_images').insert(images);
    return archive('delete_refused');
  }
  if (c.env.PRODUCT_MEDIA && Array.isArray(images)) {
    for (const image of images) {
      const key = String(image?.storage_key || '');
      if (key && !key.startsWith('http')) await c.env.PRODUCT_MEDIA.delete(key).catch(() => undefined);
    }
  }
  await auth.db.from('audit_logs').insert({ company_id: auth.profile.company_id, actor_id: auth.profile.id, action: 'model.deleted', entity: 'model', entity_id: modelId, before_data: { code: model.code, name: model.name } });
  return c.json({ ok: true, deleted: true, message: 'تم حذف المنتج نهائيًا.' });
});

// ---------------------------------------------------------------------------------------------
// Product import: fetch a public product page, return a normalised DRAFT, then record provenance on finalize.
// ---------------------------------------------------------------------------------------------
// The URL check reads the name, not what the name resolves to: a public-looking host that answers 127.0.0.1 or
// 169.254.169.254 would walk straight past it. Every hop is resolved through Cloudflare's DNS-over-HTTPS first, and a
// name that answers with a private, loopback, link-local or carrier-grade address is refused before it is fetched.
const PRIVATE_V4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^192\.0\.0\./, /^198\.(18|19)\./, /^22[3-9]\./, /^2[3-5]\d\./];
function privateV6(address: string): boolean {
  const value = address.toLowerCase();
  if (value === '::' || value === '::1') return true;
  if (/^f[cd][0-9a-f]{2}:/.test(value)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(value)) return true;
  if (value.startsWith('::ffff:')) return PRIVATE_V4.some((pattern) => pattern.test(value.slice(7)));
  return false;
}
async function assertPublicDns(url: URL): Promise<void> {
  for (const type of ['A', 'AAAA'] as const) {
    let answer: any;
    try {
      const response = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(url.hostname)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(4000) });
      if (!response.ok) throw new Error('DNS_LOOKUP_FAILED');
      answer = await response.json();
    } catch { throw new Error('DNS_LOOKUP_FAILED'); }
    const wanted = type === 'A' ? 1 : 28;
    for (const record of (answer?.Answer || []) as any[]) {
      if (Number(record?.type) !== wanted) continue;
      const address = String(record?.data || '');
      if (type === 'A' ? PRIVATE_V4.some((pattern) => pattern.test(address)) : privateV6(address)) throw new Error('PRIVATE_ADDRESS');
    }
  }
}

async function safeFetch(rawUrl: string, opts: { maxBytes: number; accept: string; timeoutMs?: number }) {
  let url = assertSafeImportUrl(rawUrl);
  for (let hop = 0; hop < 4; hop++) {
    await assertPublicDns(url);
    const res = await fetch(url.toString(), { redirect: 'manual', headers: { Accept: opts.accept, 'User-Agent': 'BIGGEST-Product-Importer/1.0 (+admin initiated)' }, signal: AbortSignal.timeout(opts.timeoutMs ?? 8000) });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('BAD_REDIRECT');
      url = assertSafeImportUrl(new URL(location, url).toString());
      continue;
    }
    if (!res.ok) throw new Error(`UPSTREAM_${res.status}`);
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > opts.maxBytes) throw new Error('RESPONSE_TOO_LARGE');
    const reader = res.body?.getReader();
    if (!reader) throw new Error('EMPTY_RESPONSE');
    const chunks: Uint8Array[] = []; let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > opts.maxBytes) { await reader.cancel(); throw new Error('RESPONSE_TOO_LARGE'); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total); let o = 0;
    for (const ch of chunks) { bytes.set(ch, o); o += ch.length; }
    return { bytes, contentType: (res.headers.get('content-type') || '').toLowerCase(), finalUrl: url.toString() };
  }
  throw new Error('TOO_MANY_REDIRECTS');
}

app.post('/v1/admin/import/preview', async c => {
  const auth = await authorizedStorefrontEditor(c, 'catalog');
  if ('error' in auth) return authFailure(c, auth.error);
  if (!(await hitRateLimit(`import:${auth.profile.id}`, 10, 60_000))) return c.json(jsonError('RATE_LIMITED', 429), 429);
  const body = await c.req.json().catch(() => ({}));
  let target: URL;
  try { target = assertSafeImportUrl(String(body.url || '')); } catch (e: any) { return c.json(jsonError('INVALID_IMPORT_URL', 422, 'الرابط غير صالح: يجب أن يكون HTTPS عامًا.'), 422); }
  try {
    let product: ImportedProduct | null = null;
    // Shopify-style stores expose structured JSON; try it first, then fall back to the page markup.
    if (/\/products\/[^/]+$/.test(target.pathname)) {
      try {
        const j = await safeFetch(`${target.origin}${target.pathname}.json`, { maxBytes: 1_000_000, accept: 'application/json', timeoutMs: 6000 });
        product = parseShopifyProduct(JSON.parse(new TextDecoder().decode(j.bytes)), target.toString());
      } catch { product = null; }
    }
    if (!product) {
      const page = await safeFetch(target.toString(), { maxBytes: 2_000_000, accept: 'text/html,application/xhtml+xml' });
      if (!page.contentType.includes('html')) return c.json(jsonError('NOT_A_WEB_PAGE', 422, 'الرابط لا يشير إلى صفحة ويب.'), 422);
      product = parseProductHtml(new TextDecoder().decode(page.bytes), page.finalUrl);
    }
    if (!product) return c.json(jsonError('NO_PRODUCT_DATA_FOUND', 422, 'لم نجد بيانات منتج منظمة في هذه الصفحة. أدخل البيانات يدويًا.'), 422);
    return c.json({ ok: true, product, notice: 'تأكد من امتلاكك حق استخدام النص والصور قبل الحفظ. يُحفظ المنتج كمسودة غير منشورة.' });
  } catch (e: any) {
    const code = String(e?.message || 'FETCH_FAILED');
    return c.json(jsonError('IMPORT_FETCH_FAILED', 422, `تعذر جلب الصفحة (${code}).`), 422);
  }
});

const finalizeSchema = z.object({
  modelId: z.string().uuid(),
  sourceUrl: z.string().url().max(2000),
  sourceTitle: z.string().max(200).optional(),
  rightsBasis: z.enum(['own_product', 'supplier_permission', 'licensed', 'public_domain']),
  rightsNote: z.string().max(500).optional(),
  imagesMode: z.enum(['none', 'copy', 'link']),
  images: z.array(z.string().url().max(1000)).max(8).default([]),
});

app.post('/v1/admin/import/finalize', async c => {
  const auth = await authorizedStorefrontEditor(c, 'catalog');
  if ('error' in auth) return authFailure(c, auth.error);
  const parsed = finalizeSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(jsonError('INVALID_IMPORT_RECORD', 422), 422);
  const input = parsed.data;
  let source: URL;
  try { source = assertSafeImportUrl(input.sourceUrl); } catch { return c.json(jsonError('INVALID_IMPORT_URL', 422), 422); }
  const { data: model } = await auth.db.from('models').select('id,name,published').eq('id', input.modelId).eq('company_id', auth.profile.company_id).maybeSingle();
  if (!model) return c.json(jsonError('MODEL_NOT_FOUND', 404), 404);
  if (model.published) return c.json(jsonError('MODEL_ALREADY_PUBLISHED', 409, 'الاستيراد يُسجَّل على مسودات غير منشورة فقط.'), 409);
  const publicBase = publicMediaBase(c.env.R2_PUBLIC_URL);
  if (input.imagesMode === 'copy' && (!c.env.PRODUCT_MEDIA || !publicBase)) return c.json(jsonError('PRODUCT_MEDIA_NOT_CONFIGURED', 503, 'تخزين الصور غير مهيأ. اختر ربط الصور أو بدون صور.'), 503);
  const { data: last } = await auth.db.from('model_images').select('sort_order').eq('model_id', input.modelId).order('sort_order', { ascending: false }).limit(1);
  let order = Number(last?.[0]?.sort_order ?? -1) + 1;
  const stored: string[] = []; const skipped: string[] = [];
  for (const imageUrl of input.imagesMode === 'none' ? [] : input.images) {
    try {
      assertSafeImportUrl(imageUrl);
      if (input.imagesMode === 'link') {
        if (!linkedImageAllowed(c.env, assertSafeImportUrl(imageUrl))) throw new Error('LINK_HOST_NOT_ALLOWED');
        const { error } = await auth.db.from('model_images').insert({ model_id: input.modelId, storage_key: imageUrl, alt: String(model.name).slice(0, 160), sort_order: order++, origin: 'external_link', source_url: imageUrl });
        if (error) throw error; stored.push(imageUrl); continue;
      }
      const img = await safeFetch(imageUrl, { maxBytes: 6 * 1024 * 1024, accept: 'image/jpeg,image/png,image/webp' });
      const kind = sniffImage(img.bytes);
      if (!kind) throw new Error('NOT_AN_IMAGE');
      const key = `${auth.profile.company_id}/${input.modelId}/${crypto.randomUUID()}.${kind === 'jpeg' ? 'jpg' : kind}`;
      await c.env.PRODUCT_MEDIA!.put(key, img.bytes.buffer.slice(img.bytes.byteOffset, img.bytes.byteOffset + img.bytes.byteLength) as ArrayBuffer, { httpMetadata: { contentType: `image/${kind}`, cacheControl: 'public, max-age=31536000, immutable' } });
      const { error } = await auth.db.from('model_images').insert({ model_id: input.modelId, storage_key: key, alt: String(model.name).slice(0, 160), sort_order: order++, origin: 'imported_copy', source_url: imageUrl });
      if (error) { await c.env.PRODUCT_MEDIA!.delete(key).catch(() => undefined); throw error; }
      stored.push(key);
    } catch { skipped.push(imageUrl); }
  }
  const { error: sourceError } = await auth.db.from('product_sources').upsert({
    company_id: auth.profile.company_id, model_id: input.modelId, source_url: source.toString(), source_host: source.hostname, source_title: input.sourceTitle || null,
    rights_basis: input.rightsBasis, rights_note: input.rightsNote || null, rights_confirmed_by: auth.profile.id,
    images_mode: input.imagesMode === 'copy' ? 'copied_to_storage' : input.imagesMode === 'link' ? 'linked_external' : 'none', raw: { storedImages: stored.length, skippedImages: skipped.length },
  }, { onConflict: 'model_id' });
  if (sourceError) return c.json(jsonError('SOURCE_RECORD_FAILED', 422), 422);
  await auth.db.from('audit_logs').insert({ company_id: auth.profile.company_id, actor_id: auth.profile.id, action: 'model.imported', entity: 'model', entity_id: input.modelId, after_data: { sourceHost: source.hostname, rightsBasis: input.rightsBasis, images: stored.length, skipped: skipped.length } });
  return c.json({ ok: true, storedImages: stored.length, skippedImages: skipped });
});

app.patch('/v1/admin/models/:modelId', async c => {
  const auth = await authorizedStorefrontEditor(c, 'catalog');
  if ('error' in auth) return authFailure(c, auth.error);
  const schema = z.object({
    name: z.string().trim().min(2).max(160),
    slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(180),
    description: z.string().max(5000).nullable(),
    category_id: z.string().uuid().nullable(),
    base_price_minor: z.number().int().min(0).max(1000000000),
    compare_at_minor: z.number().int().min(0).max(1000000000).nullable(),
    seo_title: z.string().max(70).nullable(),
    seo_description: z.string().max(170).nullable(),
    published: z.boolean(), featured: z.boolean(), is_new_arrival: z.boolean(), active: z.boolean(),
  }).strict();
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(jsonError('INVALID_PRODUCT_DETAILS', 400, 'راجع بيانات المنتج والرابط والسعر وبيانات SEO.'), 400);
  const value = parsed.data;
  if (value.compare_at_minor !== null && value.compare_at_minor < value.base_price_minor) return c.json(jsonError('INVALID_COMPARE_PRICE', 400, 'السعر قبل الخصم يجب ألا يقل عن سعر البيع.'), 400);
  if (value.base_price_minor < 1) return c.json(jsonError('INVALID_PRODUCT_PRICE', 422, 'سعر المنتج يجب أن يكون أكبر من صفر.'), 422);
  if (value.published && (typeof value.description !== 'string' || value.description.trim().length < 30)) return c.json(jsonError('PRODUCT_DESCRIPTION_REQUIRED', 422, 'أضف وصفًا واضحًا للمنتج لا يقل عن 30 حرفًا قبل النشر.'), 422);
  let category: any = null;
  if (value.category_id) {
    const { data, error } = await auth.db.from('categories').select('id,active,storefront_visible').eq('id', value.category_id).eq('company_id', auth.profile.company_id).maybeSingle();
    if (error) return c.json(jsonError('CATEGORY_LOOKUP_FAILED', 503), 503);
    category = data;
    if (!category) return c.json(jsonError('INVALID_CATEGORY', 422, 'التصنيف غير تابع للشركة.'), 422);
  }
  const modelId = c.req.param('modelId');
  // The row as it stands now: the audit trail needs the values before the save, and the price guard needs to know
  // whether this save is the one that moves money.
  const { data: model } = await auth.db.from('models')
    .select('id,name,slug,description,category_id,base_price_minor,compare_at_minor,seo_title,seo_description,published,featured,is_new_arrival,active,cost_minor')
    .eq('id', modelId).eq('company_id', auth.profile.company_id).maybeSingle();
  if (!model) return c.json(jsonError('MODEL_NOT_FOUND', 404), 404);
  // The price on the shelf is an admin's number: a social or catalogue editor writes the words, not the amount.
  const priceMoved = Number(model.base_price_minor) !== value.base_price_minor
    || (model.compare_at_minor === null ? value.compare_at_minor !== null : Number(model.compare_at_minor) !== value.compare_at_minor);
  if (priceMoved && !['super_admin', 'admin'].includes(String(auth.profile.role))) {
    return c.json(jsonError('PRICE_IS_ADMIN_WORK', 403, 'تعديل سعر المنتج من صلاحية المدير. اطلب من مدير النظام تعديل السعر.'), 403);
  }
  // The card price comes from the cheapest variant, so a base price below it is a number the store would never charge.
  const { data: cheapestVariant } = await auth.db.from('variants').select('price_minor,size')
    .eq('model_id', modelId).eq('active', true).not('price_minor', 'is', null).order('price_minor', { ascending: true }).limit(1).maybeSingle();
  if (cheapestVariant?.price_minor != null && value.base_price_minor < Number(cheapestVariant.price_minor)) {
    return c.json(jsonError('BASE_PRICE_BELOW_VARIANTS', 422,
      `سعر المنتج (${value.base_price_minor / 100}) أقل من أرخص مقاس (${Number(cheapestVariant.price_minor) / 100}). خلّي سعر المنتج مساويًا أو أعلى من أرخص مقاس، أو عدّل سعر المقاس.`), 422);
  }
  if (value.published) {
    if (!value.category_id || !category?.active || !category?.storefront_visible) return c.json(jsonError('PRODUCT_CATEGORY_REQUIRED', 422, 'اختر تصنيفًا نشطًا وظاهرًا قبل نشر المنتج.'), 422);
    // A piece that goes on sale without a cost sells at a price nobody can say whether it made money: 330 models were
    // published with no cost at all. The guard is on the moment of publishing, not on every later edit, so the pieces
    // already on the shelf keep their edits.
    if (!model.published && (model.cost_minor === null || model.cost_minor === undefined)) {
      return c.json(jsonError('PRODUCT_COST_REQUIRED', 422, 'أدخل تكلفة القطعة قبل نشرها — بدون تكلفة مفيش طريقة تعرف مكسبها.'), 422);
    }
    const [{ count: imageCount, error: imageError }, { count: variantCount, error: variantError }] = await Promise.all([
      auth.db.from('model_images').select('id', { count: 'exact', head: true }).eq('model_id', modelId),
      auth.db.from('variants').select('id', { count: 'exact', head: true }).eq('model_id', modelId).eq('active', true),
    ]);
    if (imageError || variantError) return c.json(jsonError('PRODUCT_READINESS_CHECK_FAILED', 503), 503);
    if (!imageCount || !variantCount) return c.json(jsonError('PRODUCT_NOT_READY', 422, 'أضف صورة واحدة ومتغير مقاس/لون نشطًا على الأقل قبل نشر المنتج.'), 422);
  }
  const { data, error } = await auth.db.from('models').update(value).eq('id', modelId).eq('company_id', auth.profile.company_id)
    .select('id,code,name,slug,published,featured,is_new_arrival,base_price_minor,compare_at_minor').single();
  if (error) return c.json(jsonError(error.code === '23505' ? 'PRODUCT_SLUG_EXISTS' : 'PRODUCT_UPDATE_FAILED', error.code === '23505' ? 409 : 422, error.code === '23505' ? 'هذا الرابط مستخدم لمنتج آخر.' : 'تعذر حفظ بيانات المنتج.'), error.code === '23505' ? 409 : 422);
  // Both sides of the change: the activity screen promises "the values before and after", and the before half was
  // missing on every product edit.
  await auth.db.from('audit_logs').insert({
    company_id: auth.profile.company_id, actor_id: auth.profile.id, action: 'storefront.product_updated', entity: 'model', entity_id: modelId,
    before_data: {
      name: model.name, slug: model.slug, description: model.description, category_id: model.category_id,
      base_price_minor: model.base_price_minor, compare_at_minor: model.compare_at_minor,
      seo_title: model.seo_title, seo_description: model.seo_description,
      published: model.published, featured: model.featured, is_new_arrival: model.is_new_arrival, active: model.active,
    },
    after_data: value,
  });
  return c.json({ ok: true, model: data });
});

app.post('/v1/admin/categories', async c => {
  const auth = await authorizedStorefrontEditor(c, 'catalog');
  if ('error' in auth) return authFailure(c, auth.error);
  const schema = z.object({ name: z.string().trim().min(2).max(100), slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(140), description: z.string().max(1000).optional().default(''), cover_image_url: z.string().url().max(1000).refine(value => value.startsWith('https://'), 'HTTPS_REQUIRED').or(z.literal('')).optional().default(''), storefront_visible: z.boolean().default(true), sort_order: z.number().int().min(0).max(10000).default(100), active: z.boolean().default(true) }).strict();
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(jsonError('INVALID_CATEGORY_DETAILS', 400, 'راجع اسم التصنيف والرابط والصورة.'), 400);
  const { data, error } = await auth.db.from('categories').insert({ ...parsed.data, company_id: auth.profile.company_id }).select('id,name,slug,description,cover_image_url,storefront_visible,sort_order,active').single();
  if (error) return c.json(jsonError(error.code === '23505' ? 'CATEGORY_SLUG_EXISTS' : 'CATEGORY_CREATE_FAILED', error.code === '23505' ? 409 : 422, error.code === '23505' ? 'رابط التصنيف مستخدم بالفعل.' : 'تعذر إنشاء التصنيف.'), error.code === '23505' ? 409 : 422);
  await auth.db.from('audit_logs').insert({ company_id: auth.profile.company_id, actor_id: auth.profile.id, action: 'storefront.category_created', entity: 'category', entity_id: data.id, after_data: parsed.data });
  return c.json({ ok: true, category: data }, 201);
});

app.patch('/v1/admin/categories/:categoryId', async c => {
  const auth = await authorizedStorefrontEditor(c, 'catalog');
  if ('error' in auth) return authFailure(c, auth.error);
  const schema = z.object({ name: z.string().trim().min(2).max(100), slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(140), description: z.string().max(1000).nullable(), cover_image_url: z.string().url().max(1000).refine(value => value.startsWith('https://'), 'HTTPS_REQUIRED').or(z.literal('')).nullable(), storefront_visible: z.boolean(), sort_order: z.number().int().min(0).max(10000), active: z.boolean() }).strict();
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(jsonError('INVALID_CATEGORY_DETAILS', 400), 400);
  const categoryId = c.req.param('categoryId');
  const { data, error } = await auth.db.from('categories').update(parsed.data).eq('id', categoryId).eq('company_id', auth.profile.company_id)
    .select('id,name,slug,description,cover_image_url,storefront_visible,sort_order,active').maybeSingle();
  if (error) return c.json(jsonError(error.code === '23505' ? 'CATEGORY_SLUG_EXISTS' : 'CATEGORY_UPDATE_FAILED', error.code === '23505' ? 409 : 422, error.code === '23505' ? 'رابط التصنيف مستخدم بالفعل.' : 'تعذر تحديث التصنيف.'), error.code === '23505' ? 409 : 422);
  if (!data) return c.json(jsonError('CATEGORY_NOT_FOUND', 404), 404);
  await auth.db.from('audit_logs').insert({ company_id: auth.profile.company_id, actor_id: auth.profile.id, action: 'storefront.category_updated', entity: 'category', entity_id: categoryId, after_data: parsed.data });
  return c.json({ ok: true, category: data });
});

app.post('/v1/admin/branches', async c => {
  const auth = await authorizedCompanyAdmin(c);
  if ('error' in auth) return authFailure(c, auth.error);
  const schema = z.object({ code: z.string().trim().min(2).max(20), name: z.string().trim().min(2).max(100) }).strict();
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(jsonError('INVALID_BRANCH_DETAILS', 400), 400);
  const { data, error } = await auth.db.rpc('create_company_branch', { p_code: parsed.data.code, p_name: parsed.data.name });
  if (error) return c.json(jsonError(error.message.includes('duplicate') ? 'BRANCH_CODE_EXISTS' : 'BRANCH_CREATE_FAILED', 422), 422);
  return c.json({ ok: true, branchId: data }, 201);
});

app.patch('/v1/admin/branches/:branchId', async c => {
  const auth = await authorizedStorefrontEditor(c, 'branches');
  if ('error' in auth) return authFailure(c, auth.error);
  // The branch day's window: the admin sets when the shift starts and ends. Empty clears it, which reads as
  // "no window yet" rather than as midnight.
  const clock = z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional();
  // The branch's own address and phone: the two lines the receipt and the A4 invoice print under the branch name.
  // Empty means "not filled in yet", which the paper reads as a line that is not printed at all.
  const contact = z.string().trim().max(200).nullable().optional();
  // Name and status are the branch record; the store editor owns the two printed lines and the day's window. So the
  // fields are optional here and an identity change is an admin's call, whichever screen sends it.
  const schema = z.object({ name: z.string().trim().min(2).max(100).optional(), active: z.boolean().optional(), shiftStart: clock, shiftEnd: clock, address: contact, phone: contact }).strict();
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(jsonError('INVALID_BRANCH_DETAILS', 400, 'راجع اسم الفرع وحالته ومواعيد الوردية.'), 400);
  const identity = parsed.data.name !== undefined || parsed.data.active !== undefined;
  if (identity && !['super_admin', 'admin'].includes(String(auth.profile.role))) {
    return c.json(jsonError('BRANCH_IDENTITY_IS_ADMIN_WORK', 403, 'اسم الفرع وحالته بيتعدلوا من «الفروع والموظفون».'), 403);
  }
  const branchId = c.req.param('branchId');
  const { data: before, error: readError } = await auth.db.from('branches')
    .select('id,code,name,active,shift_start_time,shift_end_time,address,phone').eq('id', branchId).eq('company_id', auth.profile.company_id).maybeSingle();
  if (readError) return c.json(jsonError('BRANCH_LOOKUP_FAILED', 503), 503);
  if (!before) return c.json(jsonError('BRANCH_NOT_FOUND', 404, 'الفرع غير موجود داخل الشركة.'), 404);
  const patch = {
    ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
    ...(parsed.data.active !== undefined ? { active: parsed.data.active } : {}),
    ...(parsed.data.shiftStart !== undefined ? { shift_start_time: parsed.data.shiftStart } : {}),
    ...(parsed.data.shiftEnd !== undefined ? { shift_end_time: parsed.data.shiftEnd } : {}),
    // An empty box is stored as null, never as '': the paper decides whether to print a line by whether there is one.
    ...(parsed.data.address !== undefined ? { address: parsed.data.address || null } : {}),
    ...(parsed.data.phone !== undefined ? { phone: parsed.data.phone || null } : {}),
  };
  if (Object.keys(patch).length === 0) return c.json(jsonError('NOTHING_TO_UPDATE', 400, 'مفيش حقل محدد يتعدل.'), 400);
  const { data, error } = await auth.db.from('branches').update(patch)
    .eq('id', branchId).eq('company_id', auth.profile.company_id)
    .select('id,code,name,active,shift_start_time,shift_end_time,address,phone').single();
  if (error) return c.json(jsonError('BRANCH_UPDATE_FAILED', 422, 'تعذر حفظ بيانات الفرع.'), 422);
  await auth.db.from('audit_logs').insert({
    company_id: auth.profile.company_id, actor_id: auth.profile.id,
    action: 'branch.updated', entity: 'branch', entity_id: branchId,
    before_data: before, after_data: data,
  });
  return c.json({ ok: true, branch: data });
});

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
function logMediaFailure(c: any, stage: string, error: unknown) {
  const detail = error instanceof Error ? { name: error.name, message: error.message } : error;
  console.error('[media]', { stage, path: c.req.path, requestId: c.res.headers.get('X-Request-Id'), detail });
}
async function effectiveUploadLimit(db: any, companyId: string): Promise<number> {
  const { data, error } = await db.rpc('get_catalog_upload_limit_internal', { p_company: companyId });
  if (error) throw error;
  if (!Number.isInteger(data) || data < 1 || data * 1024 * 1024 > MAX_IMAGE_BYTES) throw new Error('INVALID_STORED_IMAGE_LIMIT');
  return data;
}
function validateImageSize(c: any, fileSize: number, limitMiB: number) {
  if (fileSize < 1) return c.json(jsonError('IMAGE_EMPTY', 400, 'الصورة فارغة. اختر ملف صورة آخر.'), 400);
  if (fileSize > limitMiB * 1024 * 1024) return c.json(jsonError('IMAGE_SIZE_INVALID', 413,
    `حجم الصورة أكبر من ${limitMiB} ميجابايت. صغّرها أو اختر صورة أصغر ثم أعد الرفع.`), 413);
  return null;
}
async function uploadLimitOrError(c: any, auth: { db: any; profile: { company_id: string } }) {
  try { return await effectiveUploadLimit(auth.db, auth.profile.company_id); }
  catch (error) {
    logMediaFailure(c, 'image_limit_lookup', error);
    return c.json(jsonError('IMAGE_LIMIT_UNAVAILABLE', 503, 'تعذر التحقق من حجم الصورة المسموح. أعد المحاولة بعد قليل.'), 503);
  }
}

// The editor may check its own file metadata, not read or edit the private configuration.
app.post('/v1/admin/media/validate', async c => {
  const body = await c.req.json().catch(() => null);
  // Identity first: an anonymous caller learns nothing about the shape of the request, and a 400 is never the answer
  // to someone who has not been let in.
  const askedKey = typeof body?.settingKey === 'string' && ['catalog', 'brand', 'homepage', 'seo'].includes(body.settingKey) ? body.settingKey : 'catalog';
  const auth = await authorizedStorefrontEditor(c, askedKey);
  if ('error' in auth) return authFailure(c, auth.error);
  const parsed = z.object({ settingKey: z.enum(['catalog', 'brand', 'homepage', 'seo']), size: z.number().int().nonnegative(), type: z.string().max(100) }).strict()
    .safeParse(body);
  if (!parsed.success) return c.json(jsonError('IMAGE_REQUIRED', 400, 'اختر ملف صورة ثم أعد المحاولة.'), 400);
  if (!IMAGE_MIMES.has(parsed.data.type.toLowerCase())) return c.json(jsonError('IMAGE_TYPE_NOT_ALLOWED', 415, 'اختر صورة بصيغة JPG أو PNG أو WebP.'), 415);
  const limit = await uploadLimitOrError(c, auth);
  if (typeof limit !== 'number') return limit;
  const rejected = validateImageSize(c, parsed.data.size, limit);
  return rejected || c.json({ ok: true });
});

// The public catalogue is cached at the edge, so an office edit has to say "that answer is old now" or the shop keeps
// the previous layout until the cache expires. The console calls this after a successful save.
app.post('/v1/admin/storefront/purge', async c => {
  const auth = await authorizedCompanyAdmin(c);
  if ('error' in auth) return authFailure(c, auth.error);
  const origin = new URL(c.req.url).origin;
  const targets = ['/v1/store/catalog', '/v1/storefront/public'].map((path) => new Request(origin + path, { method: 'GET' }));
  let purged = 0;
  try {
    const cache = (caches as any).default;
    for (const request of targets) { if (await cache.delete(request)) purged += 1; }
  } catch { /* a runtime without the cache API still serves the fresh answer once the short max-age passes */ }
  return c.json({ ok: true, purged }, 200);
});

const MEDIA_SCOPES = ['brand', 'homepage', 'seo', 'catalog', 'branches'];

app.post('/v1/admin/storefront/media', async c => {
  const body = (await c.req.parseBody().catch(() => ({}))) as Record<string, string | File>;
  const file = body.file;
  const settingKey = String(body.settingKey || '');
  // 'catalog' and 'branches' are the scopes the console uploads category covers and branch photos under; they were
  // missing from this list, so those two uploads were refused with INVALID_MEDIA_SCOPE every time.
  if (!MEDIA_SCOPES.includes(settingKey)) return c.json(jsonError('INVALID_MEDIA_SCOPE', 400), 400);
  const auth = await authorizedStorefrontEditor(c, settingKey);
  if ('error' in auth) return authFailure(c, auth.error);
  const publicBase = publicMediaBase(c.env.R2_PUBLIC_URL);
  if (!c.env.PRODUCT_MEDIA || !publicBase) return c.json(jsonError('STOREFRONT_MEDIA_NOT_CONFIGURED', 503, 'تخزين صور المتجر غير مهيأ أو أن رابط الصور العام ليس HTTPS.'), 503);
  if (!(file instanceof File)) return c.json(jsonError('IMAGE_REQUIRED', 400), 400);
  const limit = await uploadLimitOrError(c, auth);
  if (typeof limit !== 'number') return limit;
  const rejected = validateImageSize(c, file.size, limit);
  if (rejected) return rejected;
  const mime = file.type.toLowerCase();
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) return c.json(jsonError('IMAGE_TYPE_NOT_ALLOWED', 415, 'الصيغ المسموحة JPG وPNG وWebP فقط.'), 415);
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const jpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  const webp = bytes.length > 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  if (!(jpeg || png || webp)) return c.json(jsonError('IMAGE_CONTENT_INVALID', 415, 'محتوى الملف لا يطابق صيغة صورة مدعومة.'), 415);
  const extension = mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : 'webp';
  const storageKey = `${auth.profile.company_id}/storefront/${settingKey}/${crypto.randomUUID()}.${extension}`;
  try {
    await c.env.PRODUCT_MEDIA.put(storageKey, buffer, { httpMetadata: { contentType: mime, cacheControl: 'public, max-age=31536000, immutable' } });
    const url = `${publicBase}/${storageKey}`;
    await auth.db.from('audit_logs').insert({ company_id: auth.profile.company_id, actor_id: auth.profile.id, action: 'storefront.media_uploaded', entity: 'storefront_setting', entity_id: settingKey, after_data: { storageKey, url, mime, size: file.size } });
    return c.json({ ok: true, url, storageKey }, 201);
  } catch (error) {
    logMediaFailure(c, 'storefront_upload', error);
    return c.json(jsonError('STOREFRONT_MEDIA_UPLOAD_FAILED', 503, 'تعذر رفع الصورة إلى التخزين. حاول مرة أخرى.'), 503);
  }
});

// Removing a storefront picture that was replaced. The object lives in the bucket under
// <company>/storefront/<scope>/<name>, so the key itself says which company and which permission it belongs to: a key
// from another company, another prefix or a traversing name is refused before the bucket is touched, and a picture the
// console still points at is refused too, because deleting it would blank the shop rather than tidy it.
app.delete('/v1/admin/storefront/media', async c => {
  const key = String(c.req.query('key') || '').trim();
  const match = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/storefront\/([a-z_]+)\/([A-Za-z0-9-]{8,64})\.(jpg|png|webp)$/.exec(key);
  if (!match) return c.json(jsonError('INVALID_MEDIA_KEY', 400, 'مفتاح الصورة غير صالح.'), 400);
  const [, companyId, scope] = match;
  if (!MEDIA_SCOPES.includes(scope)) return c.json(jsonError('INVALID_MEDIA_KEY', 400, 'مفتاح الصورة غير صالح.'), 400);
  const auth = await authorizedStorefrontEditor(c, scope);
  if ('error' in auth) return authFailure(c, auth.error);
  if (companyId !== auth.profile.company_id) return c.json(jsonError('FORBIDDEN', 403, 'هذه الصورة ليست من صور متجرك.'), 403);
  if (!c.env.PRODUCT_MEDIA) return c.json(jsonError('STOREFRONT_MEDIA_NOT_CONFIGURED', 503, 'تخزين صور المتجر غير مهيأ.'), 503);
  const publicBase = publicMediaBase(c.env.R2_PUBLIC_URL);
  const url = publicBase ? `${publicBase}/${key}` : '';
  const [{ data: categories }, { data: settings }] = await Promise.all([
    auth.db.from('categories').select('id,cover_image_url').eq('company_id', auth.profile.company_id).eq('cover_image_url', url).limit(1),
    auth.db.from('storefront_settings').select('setting_key,value').eq('company_id', auth.profile.company_id),
  ]);
  const usedBySetting = (settings || []).find(row => JSON.stringify(row.value || {}).includes(key));
  if ((categories || []).length || usedBySetting) {
    return c.json(jsonError('MEDIA_IN_USE', 409, 'الصورة لسه مستخدمة في المتجر. استبدلها في مكانها الأول ثم احذفها.'), 409);
  }
  try {
    await c.env.PRODUCT_MEDIA.delete(key);
    await auth.db.from('audit_logs').insert({ company_id: auth.profile.company_id, actor_id: auth.profile.id, action: 'storefront.media_deleted', entity: 'storefront_media', entity_id: key, before_data: { storageKey: key, scope } });
    return c.json({ ok: true, deleted: true, storageKey: key });
  } catch (error) {
    logMediaFailure(c, 'storefront_media_delete', error);
    return c.json(jsonError('STOREFRONT_MEDIA_DELETE_FAILED', 503, 'تعذر حذف الصورة من التخزين. حاول مرة أخرى.'), 503);
  }
});

app.post('/v1/admin/models/:modelId/images', async c => {
  const auth = await authorizedStorefrontEditor(c, 'catalog');
  if ('error' in auth) return authFailure(c, auth.error);
  const publicBase = publicMediaBase(c.env.R2_PUBLIC_URL);
  if (!c.env.PRODUCT_MEDIA || !publicBase) return c.json(jsonError('PRODUCT_MEDIA_NOT_CONFIGURED', 503, 'تخزين صور المنتجات غير مهيأ أو أن رابط الصور العام ليس HTTPS.'), 503);
  const modelId = c.req.param('modelId');
  const { data: model } = await auth.db.from('models').select('id,company_id,name').eq('id', modelId).eq('company_id', auth.profile.company_id).maybeSingle();
  if (!model) return c.json(jsonError('MODEL_NOT_FOUND', 404), 404);
  const body = (await c.req.parseBody().catch(() => ({}))) as Record<string, string | File>;
  const file = body.file;
  if (!(file instanceof File)) return c.json(jsonError('IMAGE_REQUIRED', 400), 400);
  const limit = await uploadLimitOrError(c, auth);
  if (typeof limit !== 'number') return limit;
  const rejected = validateImageSize(c, file.size, limit);
  if (rejected) return rejected;
  const mime = file.type.toLowerCase();
  if (!['image/jpeg','image/png','image/webp'].includes(mime)) return c.json(jsonError('IMAGE_TYPE_NOT_ALLOWED', 415, 'الصيغ المسموحة JPG وPNG وWebP فقط.'), 415);
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const jpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  const webp = bytes.length > 12 && String.fromCharCode(...bytes.slice(0,4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8,12)) === 'WEBP';
  if (!(jpeg || png || webp)) return c.json(jsonError('IMAGE_CONTENT_INVALID', 415, 'محتوى الملف لا يطابق صيغة صورة مدعومة.'), 415);
  const extension = mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : 'webp';
  const storageKey = `${auth.profile.company_id}/${modelId}/${crypto.randomUUID()}.${extension}`;
  try {
    await c.env.PRODUCT_MEDIA.put(storageKey, buffer, { httpMetadata: { contentType: mime, cacheControl: 'public, max-age=31536000, immutable' } });
    const { data: currentImages } = await auth.db.from('model_images').select('sort_order').eq('model_id', modelId).order('sort_order', { ascending: false }).limit(1);
    const { data: imageRow, error: insertError } = await auth.db.from('model_images').insert({ model_id: modelId, storage_key: storageKey, alt: `${model.name} - ${file.name.replace(/\.[^.]+$/, '')}`.slice(0, 160), sort_order: Number(currentImages?.[0]?.sort_order || 0) + 1 }).select('id,storage_key,sort_order').single();
    if (insertError) {
      logMediaFailure(c, 'product_image_record', insertError);
      await c.env.PRODUCT_MEDIA.delete(storageKey).catch(() => undefined);
      return c.json(jsonError('IMAGE_RECORD_FAILED', 422), 422);
    }
    await auth.db.from('audit_logs').insert({ company_id: auth.profile.company_id, actor_id: auth.profile.id, action: 'model.image_uploaded', entity: 'model', entity_id: modelId, after_data: { imageId: imageRow.id, storageKey } });
    return c.json({ ok: true, image: { ...imageRow, url: `${publicBase}/${storageKey}` } }, 201);
  } catch (error) {
    logMediaFailure(c, 'product_upload', error);
    return c.json(jsonError('IMAGE_UPLOAD_FAILED', 503, 'تعذر رفع الصورة إلى التخزين.'), 503);
  }
});

app.delete('/v1/admin/models/:modelId/images/:imageId', async c => {
  if (!isUuid(c.req.param('imageId'))) return c.json(jsonError('INVALID_ID', 400, 'المعرّف غير صالح.'), 400);
  const auth = await authorizedStorefrontEditor(c, 'catalog');
  if ('error' in auth) return authFailure(c, auth.error);
  if (!c.env.PRODUCT_MEDIA) return c.json(jsonError('PRODUCT_MEDIA_NOT_CONFIGURED', 503), 503);
  const modelId = c.req.param('modelId');
  const imageId = c.req.param('imageId');
  const { data: model } = await auth.db.from('models').select('id').eq('id', modelId).eq('company_id', auth.profile.company_id).maybeSingle();
  if (!model) return c.json(jsonError('MODEL_NOT_FOUND', 404), 404);
  const { data: imageRow } = await auth.db.from('model_images').select('id,storage_key').eq('id', imageId).eq('model_id', modelId).maybeSingle();
  if (!imageRow) return c.json(jsonError('IMAGE_NOT_FOUND', 404), 404);
  try { await c.env.PRODUCT_MEDIA.delete(imageRow.storage_key); } catch { return c.json(jsonError('IMAGE_DELETE_FAILED', 503), 503); }
  const { error } = await auth.db.from('model_images').delete().eq('id', imageId).eq('model_id', modelId);
  if (error) return c.json(jsonError('IMAGE_RECORD_DELETE_FAILED', 422), 422);
  await auth.db.from('audit_logs').insert({ company_id: auth.profile.company_id, actor_id: auth.profile.id, action: 'model.image_deleted', entity: 'model', entity_id: modelId, before_data: { imageId, storageKey: imageRow.storage_key } });
  return c.json({ ok: true });
});

app.post('/v1/admin/staff/create', async c => {
  const auth = await authorizedCompanyAdmin(c);
  if ('error' in auth) return authFailure(c, auth.error);
  const schema = z.object({
    email: z.string().trim().email().max(254),
    fullName: z.string().trim().min(2).max(100),
    password: z.string().min(10).max(128),
    role: z.enum(['admin','branch','stock_keeper','online_manager']),
    branchId: z.string().uuid().nullable().optional(),
  }).strict();
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(jsonError('INVALID_STAFF_DETAILS', 400, 'راجع الاسم والبريد وكلمة المرور والدور.'), 400);
  if (parsed.data.role === 'admin' && auth.profile.role !== 'super_admin') return c.json(jsonError('ROLE_ESCALATION_FORBIDDEN', 403, 'إنشاء مدير نظام جديد متاح للسوبر أدمن فقط.'), 403);
  const branchId = parsed.data.branchId || null;
  if (!['admin','online_manager'].includes(parsed.data.role) && !branchId) return c.json(jsonError('BRANCH_REQUIRED', 400, 'يجب تحديد الفرع لهذا الدور.'), 400);
  if (branchId) {
    const { data: branch, error: branchError } = await auth.db.from('branches').select('id').eq('id', branchId).eq('company_id', auth.profile.company_id).maybeSingle();
    if (branchError || !branch) return c.json(jsonError('INVALID_BRANCH', 422, 'الفرع غير موجود داخل شركتك.'), 422);
  }
  const { data: created, error: createError } = await auth.db.auth.admin.createUser({
    email: parsed.data.email.toLowerCase(),
    password: parsed.data.password,
    email_confirm: true,
    user_metadata: { full_name: parsed.data.fullName },
  });
  const userId = created.user?.id;
  if (createError || !userId) {
    const message = createError?.message || 'تعذر إنشاء مستخدم Auth.';
    const duplicate = /already|registered|exists/i.test(message);
    return c.json(jsonError(duplicate ? 'ACCOUNT_ALREADY_EXISTS' : 'ACCOUNT_CREATE_FAILED', duplicate ? 409 : 422, duplicate ? 'هذا البريد مرتبط بحساب موجود بالفعل.' : message), duplicate ? 409 : 422);
  }
  const { error: profileError } = await auth.db.from('profiles').insert({
    id: userId,
    company_id: auth.profile.company_id,
    branch_id: branchId,
    full_name: parsed.data.fullName,
    role: parsed.data.role,
    active: true,
  });
  if (profileError) {
    await auth.db.auth.admin.deleteUser(userId);
    return c.json(jsonError('PROFILE_CREATE_FAILED', 422, profileError.message), 422);
  }
  await auth.db.from('audit_logs').insert({
    company_id: auth.profile.company_id,
    actor_id: auth.profile.id,
    branch_id: branchId,
    action: 'staff.created_without_email',
    entity: 'profile',
    entity_id: userId,
    after_data: { email: parsed.data.email.toLowerCase(), fullName: parsed.data.fullName, role: parsed.data.role, emailConfirmed: true },
  });
  return c.json({ ok: true, userId, email: parsed.data.email.toLowerCase(), role: parsed.data.role, emailSent: false }, 201);
});

// Removing an account: the profile row goes first, and the login follows.
//
// It used to be the other way round, and that never worked: profiles.id references auth.users on delete restrict
// (0001_core.sql), so deleting the login while the profile still points at it fails inside the database and the route
// answered LOGIN_DELETE_FAILED for every account. With the profile gone the account has no role, no company and no
// screen, so it cannot be used even in the moment before its login is removed. A profile that owns rows elsewhere
// (a transfer, a shift, an attendance record) is refused by the same foreign keys, and the route says which way.
// Stopping an account without deleting it.
//
// Deleting is refused while the account owns anything in the system - a device it registered, a sale, a shift - and the
// message that refusal gives sent the office to a control that never existed. This is that control: the account keeps
// its rows and its history, loses its sessions everywhere, and cannot sign in again until it is turned back on.
app.patch('/v1/admin/staff/:id', async c => {
  const auth = await authorizedCompanyAdmin(c);
  if ('error' in auth) return authFailure(c, auth.error);
  const userId = c.req.param('id');
  if (!/^[0-9a-f-]{36}$/i.test(userId || '')) return c.json(jsonError('INVALID_USER', 400, 'معرّف الحساب غير صحيح.'), 400);
  const schema = z.object({ active: z.boolean() }).strict();
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(jsonError('INVALID_ACTIVE_STATE', 400, 'حدّد الحالة المطلوبة: تنشيط أو إيقاف.'), 400);
  if (userId === auth.profile.id && !parsed.data.active) return c.json(jsonError('CANNOT_STOP_SELF', 403, 'لا يمكنك إيقاف حسابك أنت. اطلب من مدير آخر إيقافه.'), 403);
  const { data: target, error: targetError } = await auth.db.from('profiles')
    .select('id,role,company_id,full_name,active').eq('id', userId).eq('company_id', auth.profile.company_id).maybeSingle();
  if (targetError || !target) return c.json(jsonError('USER_NOT_FOUND', 404, 'الحساب غير موجود داخل شركتك.'), 404);
  if (['super_admin','admin'].includes(target.role) && auth.profile.role !== 'super_admin') {
    return c.json(jsonError('SUPER_ADMIN_REQUIRED', 403, 'إيقاف أو تنشيط حساب مدير نظام متاح للسوبر أدمن فقط.'), 403);
  }
  const { error: writeError } = await auth.db.from('profiles').update({ active: parsed.data.active }).eq('id', userId);
  if (writeError) return c.json(jsonError('ACCOUNT_STATE_FAILED', 422, 'تعذر تغيير حالة الحساب: ' + writeError.message), 422);
  // The row is read back before the answer is sent: a screen that says «متوقف» over a row that still says active is
  // worse than an error, because the office stops looking.
  const { data: after, error: readError } = await auth.db.from('profiles').select('id,active').eq('id', userId).maybeSingle();
  if (readError || !after || after.active !== parsed.data.active) {
    return c.json(jsonError('ACCOUNT_STATE_UNCONFIRMED', 500, 'الحالة مااتغيرتش زي ما اتطلبت. راجع الصف قبل إعادة المحاولة.'), 500);
  }
  let sessionsRevoked = 0;
  if (!parsed.data.active) {
    // A stopped account that still holds a live session is a stopped account that keeps working until it signs out.
    const { data: revoked, error: revokeError } = await auth.db.rpc('revoke_user_sessions', { p_user: userId });
    sessionsRevoked = typeof revoked === 'number' ? revoked : 0;
    if (revokeError) console.error('[staff] session revoke failed', revokeError.message);
  }
  await auth.db.from('audit_logs').insert({
    company_id: auth.profile.company_id,
    actor_id: auth.profile.id,
    branch_id: null,
    action: parsed.data.active ? 'staff.activated' : 'staff.stopped',
    entity: 'profile',
    entity_id: userId,
    before_data: { active: target.active === true },
    after_data: { active: parsed.data.active, sessionsRevoked, by: auth.profile.id, at: new Date().toISOString() },
  });
  return c.json({ ok: true, userId, active: parsed.data.active, sessionsRevoked });
});

app.delete('/v1/admin/staff/:id', async c => {
  const auth = await authorizedCompanyAdmin(c);
  if ('error' in auth) return authFailure(c, auth.error);
  const userId = c.req.param('id');
  if (!/^[0-9a-f-]{36}$/i.test(userId || '')) return c.json(jsonError('INVALID_USER', 400, 'معرّف الحساب غير صحيح.'), 400);
  if (userId === auth.profile.id) return c.json(jsonError('CANNOT_DELETE_SELF', 403, 'لا يمكنك حذف حسابك أنت. اطلب من مدير آخر حذفه.'), 403);
  const { data: target, error: targetError } = await auth.db.from('profiles')
    .select('id,role,company_id,full_name').eq('id', userId).eq('company_id', auth.profile.company_id).maybeSingle();
  if (targetError || !target) return c.json(jsonError('USER_NOT_FOUND', 404, 'الحساب غير موجود داخل شركتك.'), 404);
  if (['super_admin','admin'].includes(target.role) && auth.profile.role !== 'super_admin') {
    return c.json(jsonError('SUPER_ADMIN_REQUIRED', 403, 'حذف حساب مدير نظام أو سوبر أدمن متاح للسوبر أدمن فقط.'), 403);
  }
  const { error: profileError } = await auth.db.from('profiles').delete().eq('id', userId);
  if (profileError) {
    return c.json(jsonError('PROFILE_DELETE_FAILED', 409,
      'الحساب مااتحذفش: سجل الموظف لسه مربوط بشغل عمله في النظام (' + profileError.message + '). راجع الشغل المربوط بيه، أو استخدم «إيقاف» في شاشة الموظفين — الحساب بيسيب شغله وبيتوقف عن الدخول فورًا.'), 409);
  }
  const { error: loginError } = await auth.db.auth.admin.deleteUser(userId);
  // A login that was already gone is not a failure: the outcome the caller asked for is that it cannot sign in.
  const loginGone = !loginError || /not found|does not exist/i.test(loginError.message || '');
  if (!loginGone) {
    return c.json(jsonError('LOGIN_DELETE_FAILED', 422,
      'سجل الموظف اتشال ومابقاش له أي صلاحية، لكن بيانات الدخول نفسها لسه في Auth: ' + loginError.message), 422);
  }
  await auth.db.from('audit_logs').insert({
    company_id: auth.profile.company_id,
    actor_id: auth.profile.id,
    branch_id: null,
    action: 'staff.deleted',
    entity: 'profile',
    entity_id: userId,
    after_data: { fullName: target.full_name, role: target.role },
  });
  return c.json({ ok: true, userId, removed: true }, 200);
});

// Staff accounts: the email lives only in Supabase Auth, so the console needs this route to show it and
// to change it. Never returns a password, never logs one.
app.get('/v1/admin/staff/accounts', async c => {
  const auth = await authorizedCompanyAdmin(c);
  if ('error' in auth) return authFailure(c, auth.error);
  const { data: profiles, error: listError } = await auth.db.from('profiles')
    .select('id,full_name,role,branch_id,active,custom_role_id')
    .eq('company_id', auth.profile.company_id)
    .order('full_name');
  if (listError) return c.json(jsonError('STAFF_LIST_FAILED', 422, listError.message), 422);
  // One read per account this company owns. The screen used to page through every login in the project - up to 5,000
  // users, most of them belonging to somebody else - every time an admin opened it.
  const auth_users = new Map<string, { email: string; confirmed: string | null; lastSignIn: string | null }>();
  const wanted = (profiles || []).slice(0, 500).map(p => p.id);
  for (let i = 0; i < wanted.length; i += 10) {
    const batch = wanted.slice(i, i + 10);
    const answers = await Promise.all(batch.map(async id => {
      const { data, error } = await auth.db.auth.admin.getUserById(id);
      return [id, error || !data?.user ? null : { email: data.user.email || '', confirmed: data.user.email_confirmed_at || null, lastSignIn: data.user.last_sign_in_at || null }] as const;
    }));
    for (const [id, value] of answers) if (value) auth_users.set(id, value);
  }
  const rows = (profiles || [])
    .filter(p => (auth.profile.role === 'super_admin' || p.role !== 'server_operator')
              && (auth.profile.role === 'super_admin' || p.role !== 'super_admin'))
    .map(p => ({
      id: p.id, fullName: p.full_name, role: p.role, branchId: p.branch_id, active: p.active, customRoleId: p.custom_role_id,
      email: auth_users.get(p.id)?.email || null,
      emailConfirmedAt: auth_users.get(p.id)?.confirmed || null,
      lastSignInAt: auth_users.get(p.id)?.lastSignIn || null,
    }));
  return c.json({ ok: true, rows });
});

// Change an account's email or password. Authority: super admin for anyone; admin only for the roles
// below it (never a super admin, never another admin). Changing your own needs your current password,
// and a new email typed twice. A password change logs that account out of every device.
app.post('/v1/admin/staff/credentials', async c => {
  const auth = await authorizedCompanyAdmin(c);
  if ('error' in auth) return authFailure(c, auth.error);
  const schema = z.object({
    userId: z.string().uuid(),
    email: z.string().trim().email().max(254).optional(),
    password: z.string().min(10).max(128).optional(),
    confirmEmail: z.string().trim().email().max(254).optional(),
    currentPassword: z.string().min(1).max(128).optional(),
  }).strict();
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(jsonError('INVALID_CREDENTIAL_REQUEST', 400, 'راجع البريد الإلكتروني (صيغة صحيحة) وكلمة المرور (١٠ أحرف على الأقل).'), 400);
  const { userId, password, confirmEmail, currentPassword } = parsed.data;
  const email = parsed.data.email?.toLowerCase();
  if (!email && !password) return c.json(jsonError('NOTHING_TO_CHANGE', 400, 'لم يتم إدخال بريد أو كلمة مرور جديدة.'), 400);

  const { data: target, error: targetError } = await auth.db.from('profiles')
    .select('id,role,company_id,active,full_name')
    .eq('id', userId).eq('company_id', auth.profile.company_id).maybeSingle();
  if (targetError || !target) return c.json(jsonError('USER_NOT_FOUND', 404, 'الحساب غير موجود داخل شركتك.'), 404);

  const me = auth.profile.role;
  const isSelf = userId === auth.profile.id;
  if (target.role === 'super_admin' && me !== 'super_admin') return c.json(jsonError('SUPER_ADMIN_REQUIRED', 403, 'تعديل حساب سوبر أدمن متاح للسوبر أدمن فقط.'), 403);
  if (target.role === 'admin' && me !== 'super_admin') return c.json(jsonError('SUPER_ADMIN_REQUIRED', 403, 'تعديل حساب مدير نظام آخر متاح للسوبر أدمن فقط.'), 403);
  if (email && target.role === 'server_operator' && me !== 'super_admin') return c.json(jsonError('SUPER_ADMIN_REQUIRED', 403, 'تغيير بريد مسؤول السيرفر متاح للسوبر أدمن فقط.'), 403);

  const { data: currentUser } = await auth.db.auth.admin.getUserById(userId);
  const currentEmail = currentUser?.user?.email || '';
  if (!currentEmail) return c.json(jsonError('ACCOUNT_EMAIL_MISSING', 422, 'لا يوجد بريد مسجل لهذا الحساب في نظام الدخول.'), 422);

  if (isSelf) {
    if (!currentPassword) return c.json(jsonError('CURRENT_PASSWORD_REQUIRED', 403, 'لتغيير بيانات دخولك اكتب كلمة المرور الحالية أولًا.'), 403);
    if (email && confirmEmail !== email) return c.json(jsonError('EMAIL_CONFIRM_MISMATCH', 400, 'اكتب البريد الجديد مرتين متطابقتين.'), 400);
    const secret = c.env.SUPABASE_SECRET_KEY || c.env.SUPABASE_SERVICE_ROLE_KEY || '';
    const verify = await fetch(`${c.env.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: currentEmail, password: currentPassword }),
    });
    if (!verify.ok) return c.json(jsonError('CURRENT_PASSWORD_INVALID', 403, 'كلمة المرور الحالية غير صحيحة.'), 403);
  }

  let emailChanged = false;
  let passwordChanged = false;
  let sessionsRevoked = 0;
  if (email) {
    const { error } = await auth.db.auth.admin.updateUserById(userId, { email, email_confirm: true });
    if (error) {
      // Supabase answers a taken address with the generic "Error updating user", so look for the owner instead.
      let duplicate = /already|registered|exists|duplicate/i.test(error.message || '');
      if (!duplicate) {
        for (let page = 1; page <= 25 && !duplicate; page += 1) {
          const { data, error: listError } = await auth.db.auth.admin.listUsers({ page, perPage: 200 });
          if (listError) break;
          duplicate = data.users.some((u) => (u.email || '').toLowerCase() === email && u.id !== userId);
          if (data.users.length < 200) break;
        }
      }
      const message = duplicate ? 'هذا البريد مرتبط بحساب آخر بالفعل.' : (error.message || 'تعذر تحديث البريد.');
      return c.json(jsonError(duplicate ? 'ACCOUNT_ALREADY_EXISTS' : 'EMAIL_UPDATE_FAILED', duplicate ? 409 : 422, message), duplicate ? 409 : 422);
    }
    emailChanged = true;
    await auth.db.from('audit_logs').insert({
      company_id: auth.profile.company_id, actor_id: auth.profile.id, action: 'staff.email_changed', entity: 'profile', entity_id: userId,
      before_data: { email: currentEmail }, after_data: { email, by: auth.profile.id, at: new Date().toISOString() },
    });
  }
  if (password) {
    const { error } = await auth.db.auth.admin.updateUserById(userId, { password });
    if (error) {
      const message = error.message || 'تعذر تحديث كلمة المرور.';
      const weak = /weak|short|least|pwned/i.test(message);
      return c.json(jsonError(weak ? 'PASSWORD_TOO_WEAK' : 'PASSWORD_UPDATE_FAILED', weak ? 422 : 500, weak ? 'كلمة المرور ضعيفة. اختر كلمة أقوى.' : message), weak ? 422 : 500);
    }
    passwordChanged = true;
    const { data: revoked, error: revokeError } = await auth.db.rpc('revoke_user_sessions', { p_user: userId });
    sessionsRevoked = typeof revoked === 'number' ? revoked : 0;
    // A failed revoke must not hide behind a 0: the password is already changed at this point.
    if (revokeError) console.error('[staff] session revoke failed', revokeError.message);
    await auth.db.from('audit_logs').insert({
      company_id: auth.profile.company_id, actor_id: auth.profile.id, action: 'staff.password_changed', entity: 'profile', entity_id: userId,
      after_data: { by: auth.profile.id, at: new Date().toISOString(), sessionsRevoked },
    });
  }
  return c.json({ ok: true, emailChanged, passwordChanged, sessionsRevoked, email: email || null }, 200);
});

// Local-server account: an admin sets a new password for a server_operator. The password is never
// logged, never returned, and the action is written to the audit trail naming both people.
app.post('/v1/server-operator/reset-password', async c => {
  const auth = await authorizedCompanyAdmin(c);
  if ('error' in auth) return authFailure(c, auth.error);
  if (!['super_admin','admin'].includes(auth.profile.role)) {
    return c.json(jsonError('FORBIDDEN', 403, 'تغيير كلمة مرور مسؤول السيرفر متاح للأدمن فقط.'), 403);
  }
  const schema = z.object({
    userId: z.string().uuid(),
    newPassword: z.string().min(12).max(128),
  }).strict();
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(jsonError('INVALID_RESET_DETAILS', 400, 'كلمة المرور الجديدة لازم تكون ١٢ حرف على الأقل.'), 400);
  }
  const { data: target, error: targetError } = await auth.db.from('profiles')
    .select('id,role,company_id,active')
    .eq('id', parsed.data.userId)
    .eq('company_id', auth.profile.company_id)
    .maybeSingle();
  if (targetError || !target) return c.json(jsonError('USER_NOT_FOUND', 404, 'الحساب غير موجود داخل شركتك.'), 404);
  if (target.role !== 'server_operator') return c.json(jsonError('NOT_A_SERVER_OPERATOR', 422, 'الحساب ده مش مسؤول سيرفر.'), 422);

  const { error: updateError } = await auth.db.auth.admin.updateUserById(parsed.data.userId, { password: parsed.data.newPassword });
  if (updateError) {
    const message = updateError.message || 'تعذر تحديث كلمة المرور.';
    const weak = /weak|short|least/i.test(message);
    return c.json(jsonError(weak ? 'PASSWORD_TOO_WEAK' : 'PASSWORD_RESET_FAILED', weak ? 422 : 500, weak ? 'كلمة المرور ضعيفة، اختر كلمة أقوى.' : message), weak ? 422 : 500);
  }
  await auth.db.from('audit_logs').insert({
    company_id: auth.profile.company_id,
    actor_id: auth.profile.id,
    action: 'server.password_reset',
    entity: 'profile',
    entity_id: parsed.data.userId,
    after_data: { by: auth.profile.id, at: new Date().toISOString() },
  });
  return c.json({ ok: true, userId: parsed.data.userId }, 200);
});

// Public diagnostics: says what is misconfigured without leaking secrets. Use it when the store shows 503.
app.get('/v1/health', async c => {
  // The detailed checks name internal tables, the company id and the configured key type, so they are
  // only for an operator holding the server token. Anyone else gets a liveness answer and nothing more.
  const serverToken = c.env.SERVER_API_TOKEN || '';
  const provided = c.req.header('x-server-token') || '';
  const detailed = serverToken.length >= 32 && provided.length === serverToken.length && constantTimeEqual(await sha256Hex(provided), await sha256Hex(serverToken));
  if (!detailed) return c.json({ ok: true, service: 'retail-suite-api', time: new Date().toISOString() });
  const checks: Record<string, { ok: boolean; detail?: string }> = {};
  const problem = keyProblem(c.env);
  checks.supabase_key_type = { ok: !problem, detail: problem || 'service_role' };
  checks.supabase_env = { ok: Boolean(c.env.SUPABASE_URL && (c.env.SUPABASE_SECRET_KEY || c.env.SUPABASE_SERVICE_ROLE_KEY)), detail: 'SUPABASE_URL + SUPABASE_SECRET_KEY' };
  if (checks.supabase_env.ok) {
    const company = await resolveStoreCompany(c.env);
    checks.store_company = 'error' in company ? { ok: false, detail: company.message } : { ok: true, detail: company.id };
    if ('id' in company) {
      const db = dbFor(c.env);
      const [policy, settings, models, locs] = await Promise.all([
        db.from('inventory_policy').select('mode').eq('company_id', company.id).maybeSingle(),
        db.from('storefront_settings').select('setting_key', { count: 'exact', head: true }).eq('company_id', company.id).eq('published', true),
        db.from('models').select('id', { count: 'exact', head: true }).eq('company_id', company.id).eq('published', true).eq('active', true),
        db.from('locations').select('id', { count: 'exact', head: true }).eq('company_id', company.id).eq('active', true),
      ]);
      checks.inventory_policy = policy.error ? { ok: false, detail: policy.error.message } : { ok: Boolean(policy.data), detail: policy.data ? `mode ${policy.data.mode}` : 'لا توجد سياسة مخزون' };
      checks.storefront_settings = settings.error ? { ok: false, detail: settings.error.message + ' (طبّق migrations حتى 0024)' } : { ok: (settings.count ?? 0) > 0, detail: `${settings.count ?? 0} مجموعة منشورة` };
      checks.published_models = models.error ? { ok: false, detail: models.error.message } : { ok: (models.count ?? 0) > 0, detail: `${models.count ?? 0} موديل منشور` };
      checks.locations = locs.error ? { ok: false, detail: locs.error.message } : { ok: (locs.count ?? 0) > 0, detail: `${locs.count ?? 0} موقع مخزون` };
    }
  }
  checks.media_storage = { ok: Boolean(c.env.PRODUCT_MEDIA && publicMediaBase(c.env.R2_PUBLIC_URL)), detail: 'اختياري محليًا؛ مطلوب لرفع الصور' };
  const ok = ['supabase_env', 'supabase_key_type', 'store_company', 'inventory_policy', 'storefront_settings'].every(k => checks[k]?.ok);
  return c.json({ ok, checks }, ok ? 200 : 503);
});

app.get('/v1/storefront/public', async c => {
  const company = await resolveStoreCompany(c.env);
  if ('error' in company) return c.json(jsonError(company.error, 503, company.message), 503);
  const storeCompanyId = company.id;
  try {
    const db = dbFor(c.env);
    const [{ data: settings, error: settingsError }, { data: branches, error: branchesError }] = await Promise.all([
      db.from('storefront_settings').select('setting_key,value,version,updated_at').eq('company_id', storeCompanyId).eq('published', true),
      db.from('branches').select('id,code,name').eq('company_id', storeCompanyId).eq('active', true).order('name'),
    ]);
    // The return window the office sets is the one number the store prints, so it is read here, from the same settings
    // table the admin edits, and handed to the pages. A store that cannot read it shows its own default rather than a
    // second place for someone to edit.
    const [{ data: windowValue }, { data: windowDefault }] = await Promise.all([
      db.from('settings_versions').select('value').eq('company_id', storeCompanyId).eq('key', 'returns.window_days').order('version', { ascending: false }).limit(1).maybeSingle(),
      db.from('setting_definitions').select('default_value').eq('company_id', storeCompanyId).eq('key', 'returns.window_days').maybeSingle(),
    ]);
    const returnsWindowDays = Math.max(0, Math.floor(Number(windowValue?.value ?? windowDefault?.default_value ?? 14)));
    if (settingsError || branchesError) { console.error('[store] storefront config failed', settingsError?.message, branchesError?.message); return c.json(jsonError('STOREFRONT_CONFIG_UNAVAILABLE', 503, 'تعذر تحميل إعدادات المتجر: ' + withHint(String(settingsError?.message || branchesError?.message), c.env) + ' — تأكد من تطبيق كل migrations حتى 0028.'), 503); }
    const config: Record<string, any> = {};
    for (const item of settings || []) config[item.setting_key] = item.value;
    const branchDetails = Array.isArray(config.branches?.items) ? config.branches.items : [];
    const detailsByCode = new Map(branchDetails.filter((item: any) => item && typeof item.code === 'string').map((item: any) => [item.code, item]));
    const publicBranches = config.branches?.showBranches === false ? [] : (branches || []).flatMap((branch: any) => {
      const details: any = detailsByCode.get(branch.code);
      if (!details || details.visible === false) return [];
      return [{ ...branch, address: String(details.address || ''), phone: String(details.phone || ''), whatsapp_number: String(details.whatsappNumber || ''), maps_url: String(details.mapsUrl || ''), image_url: String(details.imageUrl || ''), opening_hours: details.openingHours || {} }];
    });
    return c.json({ ok: true, config, branches: publicBranches, returnsWindowDays, version: Math.max(0, ...(settings || []).map((x: any) => Number(x.version || 0))), updatedAt: new Date().toISOString() });
  } catch (e) {
    console.error('[store] storefront config threw', e instanceof Error ? e.message : e);
    return c.json(jsonError('STOREFRONT_CONFIG_UNAVAILABLE', 503, 'تعذر الاتصال بقاعدة البيانات. راجع SUPABASE_URL والمفتاح السري.'), 503);
  }
});

// One entry per company: the store's inventory policy and the locations it reads from. Twenty seconds is short enough
// that an office edit shows without a purge, and long enough that a busy minute pays for it once.
const storeScopeCache = new Map<string, { at: number; policy: any; locationIds: string[] }>();
type StoreScopeError = { code: string; status: number; message: string };
async function resolveStoreScope(db: ReturnType<typeof dbFor>, companyId: string, env: any): Promise<{ policy: any; locationIds: string[] } | { error: StoreScopeError }> {
  const cached = storeScopeCache.get(companyId);
  if (cached && Date.now() - cached.at < 20_000) return { policy: cached.policy, locationIds: cached.locationIds };
  const { data: policy, error: policyError } = await db.from('inventory_policy')
    .select('mode,included_locations,safety_stock,hide_unavailable,allow_preorder')
    .eq('company_id', companyId).maybeSingle();
  if (policyError) console.error('[store] inventory_policy failed', withHint(policyError.message, env));
  if (policyError || !policy) {
    return { error: { code: 'INVENTORY_POLICY_NOT_CONFIGURED', status: 503, message: policyError ? 'تعذر قراءة سياسة المخزون: ' + withHint(policyError.message, env) : 'سياسة مخزون المتجر غير مهيأة.' } };
  }
  let locationIds: string[] = [];
  if ([1, 2, 3, 4, 5].includes(Number(policy.mode))) {
    let locationQuery = db.from('locations').select('id').eq('company_id', companyId).eq('active', true);
    if (policy.mode === 1) locationQuery = locationQuery.eq('kind', 'main_warehouse');
    if (policy.mode === 2) locationQuery = locationQuery.in('id', (policy.included_locations || []).filter((id: unknown) => typeof id === 'string'));
    if (policy.mode === 5) locationQuery = locationQuery.eq('kind', 'branch');
    if (policy.mode === 4) {
      const selected = env.STORE_LOCATION_ID || policy.included_locations?.[0];
      if (!selected || (policy.included_locations?.length && !policy.included_locations.includes(selected))) {
        return { error: { code: 'STORE_LOCATION_NOT_CONFIGURED', status: 503, message: 'لم يتم تحديد الموقع الذي يمد المتجر بالمخزون.' } };
      }
      locationQuery = locationQuery.eq('id', selected);
    }
    const { data: locations, error: locationsError } = await locationQuery;
    if (locationsError) return { error: { code: 'INVENTORY_LOCATIONS_UNAVAILABLE', status: 503, message: 'تعذر التحقق من مواقع المخزون.' } };
    locationIds = (locations || []).map((location: any) => location.id);
  }
  locationIds = [...new Set(locationIds)];
  if (!locationIds.length) return { error: { code: 'INVENTORY_LOCATIONS_NOT_CONFIGURED', status: 503, message: 'لا توجد مواقع مخزون نشطة مرتبطة بسياسة المتجر.' } };
  storeScopeCache.set(companyId, { at: Date.now(), policy, locationIds });
  return { policy, locationIds };
}

// One definition of what the store can sell, so the product page and the checkout cannot disagree: the balance the
// database keeps (on hand minus live holds) less the company's safety stock, which exists to keep pieces for the shop.
// A branch account and the till read the same balance without the safety stock, because a piece in the shop is theirs
// to sell; the two numbers answer two different questions and each screen now says which one it shows.
// The one definition of what the shop can sell: available_quantity (on hand minus live holds) minus the policy's
// safety stock. apps/admin/src/lib/availability.ts carries the same function so the console shows the shop's number
// instead of a second definition that reads 1 where the shop reads sold out. Change one, change both.

// The page the shop draws is decided in the database (store_catalog_page): which models belong on it, how many there
// are, and which sizes and colours the filter panel should offer. This side reads those models with their variants and
// images, and reads stock for the variants on this page only - not for the whole catalogue on every request.
type StoreFilters = { fit: string | null; category: string | null; color: string | null; q: string | null; min: number | null; max: number | null; offers: boolean; newOnly: boolean; sort: string; page: number; size: number };
const STORE_PAGE_MAX = 60;
const STORE_SORTS = ['featured', 'price-low', 'price-high', 'name'];

function storeFilters(c: any): StoreFilters {
  const text = (key: string) => String(c.req.query(key) || '').trim();
  const fit = text('fit').toUpperCase();
  const min = Number(c.req.query('min'));
  const max = Number(c.req.query('max'));
  const page = Number(c.req.query('page'));
  const size = Number(c.req.query('size'));
  const sort = text('sort').toLowerCase();
  return {
    fit: fit || null,
    category: text('category') || null,
    color: text('color') || null,
    q: text('q').toLowerCase() || null,
    min: Number.isFinite(min) && min > 0 ? Math.round(min) : null,
    max: Number.isFinite(max) && max > 0 ? Math.round(max) : null,
    offers: ['1', 'true', 'yes'].includes(text('offers').toLowerCase()),
    newOnly: ['1', 'true', 'yes'].includes(text('new').toLowerCase()),
    sort: STORE_SORTS.includes(sort) ? sort : 'featured',
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    size: Number.isInteger(size) && size >= 1 ? Math.min(size, STORE_PAGE_MAX) : 24,
  };
}

// One product out of the rows the catalogue already reads, so the product page and the grid cannot describe the same
// piece differently.
function storeProduct(model: any, stockByVariant: Map<string, number>, policy: any, base: string) {
  const images = [...(model.model_images || [])].sort((a: any, b: any) => a.sort_order - b.sort_order).map((x: any) => resolveImageUrl(base, String(x.storage_key || ''))).filter(Boolean);
  // A size with no price is not a size anybody can buy: it is hidden rather than priced by guesswork, and it comes back
  // the moment the office sets a price.
  const variants = (model.variants || []).filter((v: any) => v.active && v.price_minor != null).map((v: any) => ({
    id: v.id, sku: v.sku, size: v.size, color: v.color_name, colorCode: v.color_code,
    available: sellableOnline(stockByVariant.get(v.id) || 0, policy?.safety_stock),
    ...(v.price_minor == null ? {} : { priceMinor: Number(v.price_minor) }),
  })).filter((v: any) => !policy?.hide_unavailable || v.available > 0);
  if (!variants.length || !images.length) return null;
  // The price a customer is shown has to be a price a customer can pay: the cheapest active variant, and the model
  // price only as the fallback for a model with no priced variant at all.
  const priced = variants.map((v: any) => v.priceMinor).filter((n: any) => typeof n === 'number' && n > 0) as number[];
  const priceMinor = priced.length ? Math.min(...priced) : Number(model.base_price_minor || 0);
  return {
    id: model.id, slug: model.slug || model.code?.toLowerCase(), code: model.code, name: model.name,
    category: model.categories?.name || 'ملابس رجالي', categorySlug: model.categories?.slug || '',
    categoryDescription: model.categories?.description || '', priceMinor,
    compareAtMinor: model.compare_at_minor == null ? undefined : Number(model.compare_at_minor),
    description: model.description || '', seoTitle: model.seo_title || undefined, seoDescription: model.seo_description || undefined,
    featured: !!model.featured, isNewArrival: !!model.is_new_arrival, createdAt: model.created_at, updatedAt: model.updated_at || model.created_at,
    images: images.filter(Boolean), badge: model.is_new_arrival ? 'وصل حديثًا' : undefined, variants,
  };
}

const STORE_MODEL_COLUMNS = 'id,slug,code,name,description,base_price_minor,compare_at_minor,created_at,updated_at,featured,is_new_arrival,seo_title,seo_description,audience,fit_segment,categories(name,slug,description,cover_image_url,sort_order,active,storefront_visible,updated_at),model_images(id,storage_key,alt,sort_order),variants(id,sku,size,color_code,color_name,barcode,active,price_minor)';

async function loadStoreProducts(db: ReturnType<typeof dbFor>, companyId: string, locationIds: string[], policy: any, ids: string[], env: any) {
  if (!ids.length) return [];
  const { data: models, error } = await db.from('models').select(STORE_MODEL_COLUMNS).in('id', ids);
  if (error) throw error;
  const variantIds = (models || []).flatMap((model: any) => (model.variants || []).filter((v: any) => v.active).map((v: any) => v.id));
  const stockByVariant = new Map<string, number>();
  if (variantIds.length && locationIds.length) {
    // Only this page's variants, and in batches: the catalogue once carried 1,071 ids in one query string and the edge
    // refused it as "Request headers too large". Bounding the list by the page size was not enough - a full page of 60
    // models is about 1,260 variants, so the request line still overflowed and the page answered CATALOG_UNAVAILABLE.
    for (const batch of batches(variantIds)) {
      const { data: balances, error: balanceError } = await db.from('stock_balances')
        .select('variant_id,location_id,available_quantity').eq('company_id', companyId)
        .in('location_id', locationIds).in('variant_id', batch);
      if (balanceError) throw balanceError;
      for (const balance of balances || []) {
        stockByVariant.set(balance.variant_id, (stockByVariant.get(balance.variant_id) || 0) + Number(balance.available_quantity || 0));
      }
    }
  }
  const base = publicMediaBase(env.R2_PUBLIC_URL);
  const byId = new Map((models || []).map((model: any) => [model.id, model]));
  return ids.map(id => byId.get(id)).filter(Boolean).map((model: any) => storeProduct(model, stockByVariant, policy, base)).filter(Boolean);
}

// The catalogue is the shop's most requested page and its most expensive answer: six round trips before it can say
// anything. A fifteen-second copy means a busy minute pays for it once, and an office edit still shows within fifteen
// seconds - short enough that nobody waiting for their change thinks the console is broken. The copy lives in the
// isolate's memory, so a different isolate answering at the same moment has its own and both expire on the same rule.
const catalogCache = new Map<string, { at: number; body: any }>();
const CATALOG_CACHE_MS = 15_000;

app.get('/v1/store/catalog', async c => {
  const cacheKey = new URL(c.req.url).pathname + new URL(c.req.url).search;
  const cached = catalogCache.get(cacheKey);
  if (cached && Date.now() - cached.at < CATALOG_CACHE_MS) return c.json(cached.body);
  const company = await resolveStoreCompany(c.env);
  if ('error' in company) return c.json(jsonError(company.error, 503, company.message), 503);
  let db: ReturnType<typeof dbFor>;
  try { db = dbFor(c.env); } catch { return c.json(jsonError('SUPABASE_NOT_CONFIGURED', 503, 'SUPABASE_URL أو المفتاح السري غير مضبوط في .dev.vars.'), 503); }
  const companyId = company.id;
  // The policy and the store's locations are two small reads that change only when the office edits them, and they were
  // two of the five round trips this endpoint paid on every request. They are resolved once and held for twenty seconds.
  const scope = await resolveStoreScope(db, companyId, c.env);
  if ('error' in scope) return c.json(jsonError(scope.error.code, scope.error.status as any, scope.error.message), scope.error.status as any);
  const policy = scope.policy;
  const filters = storeFilters(c);
  const categoriesPromise = fetchAllRows<any>(() => db.from('categories')
    .select('id,name,slug,description,cover_image_url,sort_order,updated_at')
    .eq('company_id', companyId).eq('active', true).eq('storefront_visible', true)
    .order('sort_order', { ascending: true }).order('name', { ascending: true }));

  const { data: page, error: pageError } = await db.rpc('store_catalog_page', {
    p_company: companyId,
    p_locations: scope.locationIds,
    p_fit: filters.fit,
    p_category: filters.category,
    p_color: filters.color,
    p_q: filters.q,
    p_min: filters.min,
    p_max: filters.max,
    p_offers: filters.offers,
    p_hide_unavailable: !!policy?.hide_unavailable,
    p_safety: policy?.safety_stock ?? 0,
    p_sort: filters.sort,
    p_new: filters.newOnly,
    p_page: filters.page,
    p_size: filters.size,
  });
  if (pageError) {
    console.error('[store] catalog page failed', withHint(pageError.message, c.env));
    return c.json(jsonError('CATALOG_UNAVAILABLE', 500), 500);
  }
  const ids: string[] = Array.isArray(page?.ids) ? page.ids : [];
  const total = Number(page?.total || 0);
  let products: any[];
  let publicCategories: any[];
  try {
    [products, publicCategories] = await Promise.all([loadStoreProducts(db, companyId, scope.locationIds, policy, ids, c.env), categoriesPromise]);
  } catch {
    return c.json(jsonError('CATALOG_UNAVAILABLE', 500), 500);
  }
  const categories = publicCategories.map(category => ({
    slug: category.slug, name: category.name, description: category.description || '',
    imageUrl: category.cover_image_url || '', updatedAt: category.updated_at || null,
  }));
  // Filtering and paging both run in the database now, so the numbers the pager draws and the cards it shows come from
  // the same answer. `sizes` and `colors` are the facets of the filtered set, which is what the filter panel offers.
  const body = {
    version: Date.now(), products, categories, inventoryMode: policy?.mode || null, updatedAt: new Date().toISOString(),
    page: filters.page, size: filters.size, total, pages: Math.max(1, Math.ceil(total / filters.size)),
    sizes: Array.isArray(page?.sizes) ? page.sizes : [], colors: Array.isArray(page?.colors) ? page.colors : [],
  };
  if (catalogCache.size > 200) catalogCache.clear();
  catalogCache.set(cacheKey, { at: Date.now(), body });
  return c.json(body);
});

// One product, for the product page. The page used to read the whole catalogue to find one slug, which is the entire
// document again on every product view; this answers with the piece and nothing else.
app.get('/v1/store/product', async c => {
  const company = await resolveStoreCompany(c.env);
  if ('error' in company) return c.json(jsonError(company.error, 503, company.message), 503);
  let db: ReturnType<typeof dbFor>;
  try { db = dbFor(c.env); } catch { return c.json(jsonError('SUPABASE_NOT_CONFIGURED', 503), 503); }
  const slug = String(c.req.query('slug') || '').trim();
  if (!slug || slug.length > 200) return c.json(jsonError('INVALID_SLUG', 400), 400);
  const scope = await resolveStoreScope(db, company.id, c.env);
  if ('error' in scope) return c.json(jsonError(scope.error.code, scope.error.status as any, scope.error.message), scope.error.status as any);
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slug);
  // The slug comes from the address bar: strip the characters that would end the filter expression early.
  const safe = slug.replace(/[,()*]/g, ' ').trim();
  let lookup = db.from('models').select('id').eq('company_id', company.id).eq('active', true).eq('published', true);
  lookup = isUuid ? lookup.eq('id', slug) : lookup.or(`slug.eq.${safe},code.ilike.${safe}`);
  const { data: found, error: lookupError } = await lookup.limit(1);
  if (lookupError) return c.json(jsonError('PRODUCT_UNAVAILABLE', 500), 500);
  const id = (found || [])[0]?.id;
  if (!id) return c.json(jsonError('PRODUCT_NOT_FOUND', 404), 404);
  try {
    const [product] = await loadStoreProducts(db, company.id, scope.locationIds, scope.policy, [id], c.env);
    if (!product) return c.json(jsonError('PRODUCT_NOT_FOUND', 404), 404);
    return c.json({ version: Date.now(), product, inventoryMode: scope.policy?.mode || null, updatedAt: new Date().toISOString() });
  } catch {
    return c.json(jsonError('PRODUCT_UNAVAILABLE', 500), 500);
  }
});

// What the sitemap needs: one line per published piece, no variants, no stock, no images.
app.get('/v1/store/sitemap', async c => {
  const company = await resolveStoreCompany(c.env);
  if ('error' in company) return c.json(jsonError(company.error, 503, company.message), 503);
  let db: ReturnType<typeof dbFor>;
  try { db = dbFor(c.env); } catch { return c.json(jsonError('SUPABASE_NOT_CONFIGURED', 503), 503); }
  try {
    const rows = await fetchAllRows<any>(() => db.from('models')
      .select('id,slug,code,updated_at,created_at').eq('company_id', company.id)
      .eq('active', true).eq('published', true)
      .order('created_at', { ascending: false }));
    return c.json({ version: Date.now(), products: rows.map((row: any) => ({ slug: row.slug || String(row.code || '').toLowerCase(), updatedAt: row.updated_at || row.created_at || null })) });
  } catch {
    return c.json(jsonError('SITEMAP_UNAVAILABLE', 500), 500);
  }
});

app.get('/v1/store/availability', async c => {
  const company = await resolveStoreCompany(c.env);
  if ('error' in company) return c.json(jsonError(company.error, 503, company.message), 503);
  const requested = String(c.req.query('variant') || '').split(',').map(value => value.trim()).filter(value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value));
  const unique = [...new Set(requested)];
  if (!unique.length) return c.json(jsonError('INVALID_VARIANTS', 400, 'لم يتم تحديد قطع للتحقق من توفرها.'), 400);
  if (unique.length > 20) return c.json(jsonError('TOO_MANY_VARIANTS', 400, 'التحقق يقبل حتى 20 قطعة في الطلب الواحد.'), 400);
  let db: ReturnType<typeof dbFor>;
  try { db = dbFor(c.env); } catch { return c.json(jsonError('SUPABASE_NOT_CONFIGURED', 503, 'SUPABASE_URL أو المفتاح السري غير مضبوط في .dev.vars.'), 503); }
  const companyId = company.id;
  // The same rule the catalogue uses for "what the shop sells": one copy of it, so a mode added there is answered
  // here too instead of quietly disagreeing.
  const scope = await resolveStoreScope(db, companyId, c.env);
  if ('error' in scope) return c.json(jsonError(scope.error.code, scope.error.status as any, scope.error.message), scope.error.status as any);
  const policy = scope.policy;
  const locationIds = scope.locationIds;
  if (!locationIds.length) return c.json(jsonError('INVENTORY_LOCATIONS_NOT_CONFIGURED', 503, 'لا توجد مواقع مخزون نشطة مرتبطة بسياسة المتجر.'), 503);
  const { data: balances, error: balancesError } = await db.from('stock_balances')
    .select('variant_id,available_quantity').eq('company_id', companyId)
    .in('location_id', locationIds).in('variant_id', unique);
  if (balancesError) return c.json(jsonError('INVENTORY_UNAVAILABLE', 503, 'تعذر التحقق من المخزون.'), 503);
  const stock = new Map<string, number>();
  for (const balance of balances || []) stock.set(balance.variant_id, (stock.get(balance.variant_id) || 0) + Number(balance.available_quantity || 0));
  return c.json({ ok: true, items: unique.map(variantId => ({ variantId, available: sellableOnline(stock.get(variantId) || 0, policy.safety_stock) })) });
});


app.post('/v1/store/items', async c => {
  const company = await resolveStoreCompany(c.env);
  if ('error' in company) return c.json(jsonError(company.error, 503, company.message), 503);
  const body = await c.req.json().catch(() => ({} as any));
  const requested = Array.isArray(body?.variantIds) ? body.variantIds : [];
  const unique = [...new Set(requested.filter((value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)))] as string[];
  if (!unique.length) return c.json(jsonError('INVALID_VARIANTS', 400, 'لم يتم تحديد قطع للتحقق من توفرها.'), 400);
  if (unique.length > 20) return c.json(jsonError('TOO_MANY_VARIANTS', 400, 'التحقق يقبل حتى 20 قطعة في الطلب الواحد.'), 400);
  let db: ReturnType<typeof dbFor>;
  try { db = dbFor(c.env); } catch { return c.json(jsonError('SUPABASE_NOT_CONFIGURED', 503), 503); }
  const companyId = company.id;
  const scope = await resolveStoreScope(db, companyId, c.env);
  if ('error' in scope) return c.json(jsonError(scope.error.code, scope.error.status as any, scope.error.message), scope.error.status as any);
  const policy = scope.policy;
  const locationIds = scope.locationIds;
  if (!locationIds.length) return c.json(jsonError('INVENTORY_LOCATIONS_NOT_CONFIGURED', 503, 'لا توجد مواقع مخزون نشطة مرتبطة بسياسة المتجر.'), 503);
  const { data: variants, error: variantsError } = await db.from('variants')
    .select('id,model_id,sku,size,color_code,color_name,active,price_minor').in('id', unique);
  if (variantsError) return c.json(jsonError('CATALOG_UNAVAILABLE', 503, 'تعذر قراءة القطع المطلوبة.'), 503);
  const modelIds = [...new Set((variants || []).map((variant: any) => variant.model_id).filter(Boolean))];
  const { data: models, error: modelsError } = modelIds.length
    ? await db.from('models').select(STORE_MODEL_COLUMNS).in('id', modelIds).eq('company_id', companyId).eq('active', true).eq('published', true)
    : { data: [], error: null } as any;
  if (modelsError) return c.json(jsonError('CATALOG_UNAVAILABLE', 503, 'تعذر قراءة القطع المطلوبة.'), 503);
  const { data: balances, error: balancesError } = await db.from('stock_balances')
    .select('variant_id,available_quantity').eq('company_id', companyId)
    .in('location_id', locationIds).in('variant_id', unique);
  if (balancesError) return c.json(jsonError('INVENTORY_UNAVAILABLE', 503, 'تعذر التحقق من المخزون.'), 503);
  const stockByVariant = new Map<string, number>();
  for (const balance of balances || []) stockByVariant.set(balance.variant_id, (stockByVariant.get(balance.variant_id) || 0) + Number(balance.available_quantity || 0));
  const byModel = new Map((models || []).map((model: any) => [model.id, model]));
  const byVariant = new Map((variants || []).map((variant: any) => [variant.id, variant]));
  const base = publicMediaBase(c.env.R2_PUBLIC_URL);
  const items = unique.map(variantId => {
    const variant: any = byVariant.get(variantId);
    if (!variant || !variant.active || variant.price_minor == null) return null;
    const model: any = byModel.get(variant.model_id);
    if (!model) return null;
    return storeItemLine(model, variant, stockByVariant, policy, base, resolveImageUrl);
  }).filter(Boolean);
  return c.json({ ok: true, items });
});

app.post('/v1/store/orders', async c => {
  const ip = clientIp(c);
  if (!(await hitRateLimit(`store:${ip}`, 5, 60_000))) return c.json(jsonError('RATE_LIMITED', 429, 'محاولات كثيرة. برجاء الانتظار قليلًا.'), 429);
  const idempotencyKey = c.req.header('Idempotency-Key');
  if (!idempotencyKey || !/^[0-9a-f-]{36}$/i.test(idempotencyKey)) return c.json(jsonError('IDEMPOTENCY_KEY_REQUIRED', 400), 400);
  const orderCompany = await resolveStoreCompany(c.env);
  if ('error' in orderCompany) return c.json(jsonError(orderCompany.error, 503, orderCompany.message), 503);
  const schema = z.object({
    customer: z.object({ name: z.string().trim().min(2).max(100), phone: z.string().min(8).max(30), address: z.string().trim().min(5).max(500), governorate: z.string().max(80).optional().default('') }),
    items: z.array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().positive().max(10), priceMinor: z.number().int().nonnegative().optional() })).min(1).max(maxOrderItems(c.env)),
    source: z.string().max(80).optional().default('direct'), campaign: z.string().max(120).optional(), website: z.string().max(0).optional(),
  }).strict();
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(jsonError('INVALID_ORDER', 400, 'راجع بيانات الطلب والكميات.'), 400);
  if (parsed.data.website) return c.json(jsonError('ORDER_REJECTED', 400), 400);
  const phone = normalizeEgyptPhone(parsed.data.customer.phone);
  if (!isEgyptMobile(phone)) return c.json(jsonError('INVALID_PHONE', 400, 'رقم الهاتف غير صحيح.'), 400);
  const db = dbFor(c.env);
  const items = parsed.data.items.map(item => ({ variantId: item.variantId, quantity: item.quantity }));
  // The price the customer was shown, per line. create_store_order compares it with the catalogue row it is about to
  // price from; a difference refuses the whole order, because the catalogue the browser reads comes through a cache and
  // cannot be trusted to notice a change made seconds ago.
  const expectedPrices = parsed.data.items.filter(item => typeof item.priceMinor === 'number').map(item => ({ variantId: item.variantId, priceMinor: item.priceMinor }));
  const { data, error } = await db.rpc('create_store_order', {
    p_company: orderCompany.id,
    p_location: c.env.STORE_LOCATION_ID || null,
    p_customer_name: parsed.data.customer.name,
    p_phone_normalized: phone,
    p_address: parsed.data.customer.address,
    p_governorate: normalizeGovernorate(parsed.data.customer.governorate),
    p_items: items,
    p_idempotency_key: idempotencyKey,
    p_source: parsed.data.source,
    p_campaign: parsed.data.campaign || null,
    p_expected_prices: expectedPrices.length ? expectedPrices : null,
  });
  if (error) {
    const message = error.message || '';
    if (message.includes('INSUFFICIENT_STOCK')) {
      // create_store_order raises INSUFFICIENT_STOCK:<size>|<colour> so the customer is told which size went.
      const detail = message.split('INSUFFICIENT_STOCK:')[1] || '';
      const [size, color] = detail.split('|');
      const label = [size, color].map(value => String(value || '').trim()).filter(Boolean).join(' ');
      const text = label
        ? `مقاس ${label} لم يعد متاحًا بالكمية المطلوبة. اختر مقاسًا آخر أو كمية أقل.`
        : 'بعض القطع لم تعد متاحة بالكمية المطلوبة.';
      return c.json(jsonError('INSUFFICIENT_STOCK', 409, text), 409);
    }
    // A product priced at zero would make the order worth nothing; the database refuses it, and the customer must be
    // told why rather than asked to try again, which would never work.
    if (message.includes('PRICE_CHANGED')) {
      // Every changed line comes back in one refusal, so the customer sees all of them at once rather than one per try.
      const payload = message.split('PRICE_CHANGED:')[1] || '[]';
      let changes: unknown = [];
      try { changes = JSON.parse(payload); } catch { changes = []; }
      return c.json({ ok: false, error: 'PRICE_CHANGED', message: 'تغيّر سعر بعض القطع منذ عرضها. راجع الأسعار الجديدة وأكّد الطلب.', changes }, 409);
    }
    if (message.includes('ORDER_TOTAL_INVALID')) return c.json(jsonError('ORDER_NOT_PRICED', 409, 'أحد المنتجات غير مسعّر حاليًا. تواصل معنا لإتمام الطلب.'), 409);
    if (message.includes('UNKNOWN_VARIANT')) return c.json(jsonError('PRODUCT_NOT_FOUND', 409, 'أحد المنتجات لم يعد متاحًا.'), 409);
    if (message.includes('IDEMPOTENCY_CONFLICT')) return c.json(jsonError('DUPLICATE_ORDER', 409, 'تم استلام هذا الطلب بالفعل.'), 409);
    // The customer gets one sentence, the operator gets the database's own words in the worker log. Without this the
    // only trace of a refused order was that sentence: a constraint nobody mapped, a missing profile row, a fixture
    // the test stack never made - all of them read the same from outside, and nothing said which one it was.
    console.error('[store] create_store_order refused:', message || error);
    return c.json(jsonError('ORDER_FAILED', 422, 'تعذر تسجيل الطلب. حاول مرة أخرى.'), 422);
  }
  const order = Array.isArray(data) ? data[0] : data;
  // The number that receives website orders is the storefront contact the admin edits (whatsapp, else phone).
  // The environment variable stays as a fallback for deployments that have not set the contact yet.
  let ordersNumber = '';
  try {
    const { data: contactRow } = await db.from('storefront_settings').select('value').eq('company_id', orderCompany.id).eq('setting_key', 'contact').eq('published', true).maybeSingle();
    const contact = (contactRow?.value || {}) as { whatsapp?: string; phone?: string };
    ordersNumber = String(contact.whatsapp || contact.phone || '');
  } catch { /* fall through to the environment variable */ }
  if (!ordersNumber) ordersNumber = String(c.env.STORE_WHATSAPP_NUMBER || '');
  // wa.me only opens a chat for an international number. An admin who types the shop's number the way it is written
  // on the sign (01061219234) would otherwise produce a link that opens nothing, so a local Egyptian number is lifted
  // to its country code here. Anything already international is left exactly as stored.
  let waDigits = normalizeDigits(ordersNumber);
  if (/^0\d{10}$/.test(waDigits)) waDigits = `20${waDigits.slice(1)}`;
  else if (waDigits.startsWith('00')) waDigits = waDigits.slice(2);
  let whatsappUrl: string | undefined;
  if (waDigits.length >= 10) {
    const text = `مرحبًا BIGGEST، أرسلت طلبًا جديدًا رقم ${order.order_no}. الاسم: ${parsed.data.customer.name}. الهاتف: ${parsed.data.customer.phone}. برجاء تأكيد الطلب.`;
    whatsappUrl = `https://wa.me/${waDigits}?text=${encodeURIComponent(text)}`;
  }
  return c.json({ ok: true, orderId: order.id, orderNo: order.order_no, totalMinor: Number(order.total_minor), status: order.status, whatsappUrl }, 201);
});

// Guest order tracking: possession of both the order number and the normalized customer phone is required, and the
// answer carries no address or other PII. This is the only implementation: the storefront kept a second copy of the
// same reads in a Next route, which needed the Supabase secret on a second host and drifted from this one.
app.post('/v1/store/order-status', async c => {
  const ip = clientIp(c);
  if (!(await hitRateLimit(`order-track:${ip}`, 8, 60_000))) return c.json(jsonError('RATE_LIMITED', 429, 'محاولات كثيرة. انتظر قليلًا ثم حاول مرة أخرى.'), 429);
  const trackCompany = await resolveStoreCompany(c.env);
  if ('error' in trackCompany) return c.json(jsonError(trackCompany.error, 503, trackCompany.message), 503);
  const schema = z.object({ orderNo: z.string().trim().min(6).max(40), phone: z.string().trim().min(8).max(30) }).strict();
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(trackingMiss('INVALID_TRACKING_REQUEST'));
  const phone = normalizeEgyptPhone(parsed.data.phone);
  if (!isEgyptMobile(phone)) return c.json(trackingMiss('INVALID_PHONE'));
  const db = dbFor(c.env);
  const { data, error } = await db.from('online_orders')
    .select('id,order_no,status,payment_status,shipping_status,total_minor,created_at,reserved_until,customers!inner(phone_normalized)')
    .eq('company_id', trackCompany.id)
    .eq('order_no', parsed.data.orderNo.trim().toUpperCase())
    .eq('customers.phone_normalized', phone)
    .maybeSingle();
  if (error) return c.json(jsonError('TRACKING_UNAVAILABLE', 503, 'تعذر الوصول إلى بيانات الطلب الآن.'), 503);
  if (!data) return c.json(trackingMiss('ORDER_NOT_FOUND'));
  // The lines the customer ordered, and whether the shop is still holding them: the pieces go back on sale the moment a
  // hold lapses, so a customer looking at «قيد الانتظار» with no word about it is the call this answer is here to stop.
  const [linesResult, holdsResult] = await Promise.all([
    db.from('online_order_lines').select('quantity,unit_price_minor,variants(size,color_name,sku,models(name,code))').eq('order_id', data.id),
    db.from('stock_reservations').select('expires_at,quantity').eq('order_id', data.id).eq('status', 'active'),
  ]);
  if (linesResult.error) console.error('[tracking] lines unavailable', linesResult.error.message);
  const items = ((linesResult.data || []) as any[]).map(line => ({
    name: line.variants?.models?.name || 'قطعة',
    code: line.variants?.models?.code || line.variants?.sku || '',
    color: line.variants?.color_name || '',
    size: line.variants?.size || '',
    quantity: Number(line.quantity || 0),
    unitPriceMinor: Number(line.unit_price_minor || 0),
  }));
  // A hold stored as 'infinity' parses to an invalid date, which would have read as "no hold" for every order.
  const liveHolds = ((holdsResult.data || []) as any[]).filter(hold => {
    const raw = String(hold?.expires_at ?? '');
    if (raw.startsWith('infinity') || raw.startsWith('9999')) return true;
    const at = new Date(raw).getTime();
    return Number.isFinite(at) ? at > Date.now() : true;
  });
  const waiting = ['pending', 'confirmed', 'preparing'].includes(String(data.status));
  return c.json({
    ok: true,
    orderNo: data.order_no,
    status: data.status,
    paymentStatus: data.payment_status,
    shippingStatus: data.shipping_status,
    totalMinor: Number(data.total_minor),
    createdAt: data.created_at,
    reservedUntil: data.reserved_until,
    hold: !waiting ? 'none' : liveHolds.length ? 'live' : 'ended',
    needsReReserve: waiting && liveHolds.length === 0,
    items,
  });
});

// ---------------------------------------------------------------------------------------------
// Branch bootstrap (v2.10): resumable, keyset-paginated, verified.
//   1. GET  /v1/sync/bootstrap/start     -> manifest: snapshot cursor + exact record counts (no data)
//   2. GET  /v1/sync/bootstrap/page      -> one page of one entity, ordered by a unique key (never skips/duplicates rows)
//   3. POST /v1/sync/bootstrap/complete  -> the agent confirms every page was stored; only now does the server move last_cursor
// The snapshot cursor is read BEFORE any data page, so every change made while the download runs is replayed by /v1/sync/pull afterwards
// (all branch-side writes are idempotent upserts). The legacy single-shot endpoint silently truncated at 2000/3000/10000/20000 rows and is retired.
// ---------------------------------------------------------------------------------------------
const BOOTSTRAP_PAGE_MAX = 1000;
// The snapshot a till takes at first boot. Settings belong in it: a till that bootstraps after the office has changed a
// setting used to receive nothing, because the settings rows fell before the snapshot cursor, so it ran on defaults with
// nothing on screen saying so. The definition travels with the value, because the till needs the default for a key it
// has never been given a value for.
// cashboxes travel here too: a till learns them from the change feed, but the feed starts at the snapshot cursor,
// so a cashbox created before the till's first bootstrap never reached it and the return screen refused every
// refund with CASHBOX_REQUIRED (a branch account cannot read cashboxes directly - RLS keeps them for the office).
const BOOTSTRAP_ENTITIES = ['models', 'variants', 'customers', 'quotas', 'setting_definitions', 'settings_versions', 'cashboxes'] as const;
type BootstrapEntity = (typeof BOOTSTRAP_ENTITIES)[number];

async function authorizedDevice(c: any, deviceId: string | undefined, branchId: string | undefined) {
  const token = c.req.header('X-Device-Token') || '';
  if (!deviceId || !branchId || !token) return { error: jsonError('BOOTSTRAP_PARAMETERS_REQUIRED', 400), status: 400 as const };
  const db = dbFor(c.env);
  const { data: device, error } = await db.from('sync_devices').select('id,company_id,branch_id,active,token_hash').eq('id', deviceId).maybeSingle();
  if (error || !device || !device.active || device.branch_id !== branchId) return { error: jsonError('DEVICE_NOT_AUTHORIZED', 403), status: 403 as const };
  if (!constantTimeEqual(await sha256Hex(token), device.token_hash)) return { error: jsonError('DEVICE_TOKEN_INVALID', 403), status: 403 as const };
  return { db, device: device as { id: string; company_id: string; branch_id: string } };
}

// The till's heartbeat, in the shape the till sends: token in a header, ids in the body, and a `keys` array that lists
// every key the till reads even when nothing arrived for it. That array is why this exists: a list built only from what
// arrived cannot tell "the office never set this" from "this till never heard it". A 404 here is meaningful to the till
// (it logs once and stops retrying), so this route must exist on any cloud new enough to be asked.
app.post('/v1/device/heartbeat', async c => {
  const token = c.req.header('x-device-token') || '';
  const keyShape = z.object({
    key: z.string().min(1).max(120),
    valueType: z.enum(['boolean', 'number', 'text']).nullable().optional(),
    effective: z.string().nullable().optional(),
    source: z.enum(['office_value', 'office_default', 'never_received']),
    version: z.number().int().nullable().optional(),
    receivedAt: z.string().nullable().optional(),
  });
  const schema = z.object({
    deviceId: z.string().min(1).max(120),
    branchId: z.string().uuid().nullable().optional(),
    sentAt: z.string().optional(),
    appVersion: z.string().nullable().optional(),
    settings: z.object({
      lastSyncAt: z.string().nullable().optional(),
      lastBootstrapAt: z.string().nullable().optional(),
      fromBootstrap: z.boolean().optional(),
      silentKeys: z.array(z.string()).default([]),
      keys: z.array(keyShape).default([]),
    }),
  });
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(jsonError('INVALID_HEARTBEAT', 400, 'صيغة بلاغ الجهاز غير صحيحة.'), 400);
  const body = parsed.data;
  if (!token) return c.json(jsonError('BOOTSTRAP_PARAMETERS_REQUIRED', 400), 400);
  const db = dbFor(c.env);
  const { data: device, error: deviceError } = await db.from('sync_devices')
    .select('id,company_id,branch_id,active,token_hash').eq('id', body.deviceId).maybeSingle();
  if (deviceError) return c.json(jsonError('HEARTBEAT_FAILED', 503), 503);
  if (!device || !device.active) return c.json(jsonError('DEVICE_NOT_AUTHORIZED', 403), 403);
  if (device.branch_id !== (body.branchId || device.branch_id)) return c.json(jsonError('DEVICE_NOT_AUTHORIZED', 403), 403);
  if (!constantTimeEqual(await sha256Hex(token), device.token_hash)) return c.json(jsonError('DEVICE_TOKEN_INVALID', 403), 403);
  const silent = body.settings.silentKeys.length
    ? body.settings.silentKeys
    : body.settings.keys.filter(k => k.source === 'never_received').map(k => k.key);
  const { error } = await db.from('device_heartbeats').upsert({
    device_id: device.id, company_id: device.company_id, branch_id: device.branch_id,
    sent_at: body.sentAt || null, received_at: new Date().toISOString(), app_version: body.appVersion || null,
    last_sync_at: body.settings.lastSyncAt || null, last_bootstrap_at: body.settings.lastBootstrapAt || null,
    from_bootstrap: Boolean(body.settings.fromBootstrap), silent_keys: silent, keys: body.settings.keys,
  }, { onConflict: 'device_id' });
  if (error) return c.json(jsonError('HEARTBEAT_FAILED', 503), 503);
  return c.json({ ok: true, keys: body.settings.keys.length, silent: silent.length });
});

app.get('/v1/sync/bootstrap', c => c.json(jsonError('BOOTSTRAP_PAGED_REQUIRED', 426, 'هذا الإصدار من برنامج الفرع قديم. حدّث البرنامج لإكمال تحميل البيانات كاملة.'), 426));

app.get('/v1/sync/bootstrap/start', async c => {
  const auth = await authorizedDevice(c, c.req.query('deviceId'), c.req.query('branchId'));
  if ('error' in auth) return c.json(auth.error, auth.status);
  const { db, device } = auth;
  const branchId = device.branch_id;
  // The snapshot cursor MUST be read first (see the note above).
  const { data: cursorRows, error: cursorError } = await db.from('change_log').select('seq').eq('company_id', device.company_id).order('seq', { ascending: false }).limit(1);
  if (cursorError) return c.json(jsonError('BOOTSTRAP_DATA_UNAVAILABLE', 503), 503);
  const asOf = new Date().toISOString();
  const [branch, location, models, variants, customers, quotas, settingDefs, settingVals, cashboxes] = await Promise.all([
    db.from('branches').select('id,code,name,active').eq('id', branchId).eq('company_id', device.company_id).single(),
    db.from('locations').select('id,name').eq('branch_id', branchId).eq('company_id', device.company_id).eq('kind', 'branch').eq('active', true).limit(1).maybeSingle(),
    db.from('models').select('id', { count: 'exact', head: true }).eq('company_id', device.company_id),
    db.from('variants').select('id,models!inner(company_id)', { count: 'exact', head: true }).eq('models.company_id', device.company_id),
    db.from('customers').select('id', { count: 'exact', head: true }).eq('company_id', device.company_id).is('merged_into', null),
    db.from('branch_offline_quotas').select('variant_id', { count: 'exact', head: true }).eq('branch_id', branchId).gt('valid_until', asOf),
    db.from('setting_definitions').select('key', { count: 'exact', head: true }).eq('company_id', device.company_id),
    db.from('settings_versions').select('id', { count: 'exact', head: true }).eq('company_id', device.company_id),
    db.from('cashboxes').select('id', { count: 'exact', head: true }).eq('company_id', device.company_id).eq('branch_id', branchId),
  ]);
  if (!branch.data || branch.error || models.error || variants.error || customers.error || quotas.error || settingDefs.error || settingVals.error || cashboxes.error) return c.json(jsonError('BOOTSTRAP_DATA_UNAVAILABLE', 503), 503);
  if (!location.data) return c.json(jsonError('BRANCH_LOCATION_NOT_CONFIGURED', 409), 409);
  return c.json({
    ok: true, branch: branch.data, location: location.data,
    snapshotCursor: Number(cursorRows?.[0]?.seq || 0), asOf, pageMax: BOOTSTRAP_PAGE_MAX,
    counts: { models: models.count ?? 0, variants: variants.count ?? 0, customers: customers.count ?? 0, quotas: quotas.count ?? 0,
              setting_definitions: settingDefs.count ?? 0, settings_versions: settingVals.count ?? 0, cashboxes: cashboxes.count ?? 0 },
  });
});

app.get('/v1/sync/bootstrap/page', async c => {
  const auth = await authorizedDevice(c, c.req.query('deviceId'), c.req.query('branchId'));
  if ('error' in auth) return c.json(auth.error, auth.status);
  const { db, device } = auth;
  const entity = c.req.query('entity') as BootstrapEntity;
  if (!BOOTSTRAP_ENTITIES.includes(entity)) return c.json(jsonError('INVALID_BOOTSTRAP_ENTITY', 400), 400);
  const after = c.req.query('after') || '';
  if (after && !/^[0-9a-f-]{36}$/i.test(after)) return c.json(jsonError('INVALID_CURSOR', 400), 400);
  const asOf = c.req.query('asOf') || new Date().toISOString();
  if (Number.isNaN(Date.parse(asOf))) return c.json(jsonError('INVALID_CURSOR', 400), 400);
  const limit = Math.max(1, Math.min(BOOTSTRAP_PAGE_MAX, Number(c.req.query('limit')) || 500));
  // fetch one extra row to know whether another page exists without a second count query
  let query: any; let keyColumn = 'id';
  if (entity === 'models') {
    query = db.from('models').select('id,code,name,base_price_minor,active,created_at').eq('company_id', device.company_id);
  } else if (entity === 'variants') {
    query = db.from('variants').select('id,model_id,sku,size,color_name,barcode,active,price_minor,models!inner(company_id)').eq('models.company_id', device.company_id);
  } else if (entity === 'customers') {
    query = db.from('customers').select('id,name,phone_normalized,phone_last4,updated_at').eq('company_id', device.company_id).is('merged_into', null);
  } else if (entity === 'setting_definitions') {
    // The definition carries the default the till uses for a key nobody has set, so it has to travel with the value.
    query = db.from('setting_definitions').select('company_id,key,label,value_type,min_value,max_value,default_value').eq('company_id', device.company_id);
    keyColumn = 'key';
  } else if (entity === 'settings_versions') {
    query = db.from('settings_versions').select('id,company_id,key,value,version,change_level,created_at').eq('company_id', device.company_id);
  } else if (entity === 'cashboxes') {
    query = db.from('cashboxes').select('id,name,branch_id,active').eq('company_id', device.company_id).eq('branch_id', device.branch_id);
  } else {
    keyColumn = 'variant_id';
    query = db.from('branch_offline_quotas').select('variant_id,allocated,consumed,valid_until,version').eq('branch_id', device.branch_id).gt('valid_until', asOf);
  }
  if (after) query = query.gt(keyColumn, after);
  const { data, error } = await query.order(keyColumn, { ascending: true }).limit(limit + 1);
  if (error) return c.json(jsonError('BOOTSTRAP_PAGE_FAILED', 503), 503);
  const hasMore = (data?.length || 0) > limit;
  const rows = (hasMore ? data!.slice(0, limit) : data || []).map((row: any) => { if (entity === 'variants') { const { models: _models, ...rest } = row; return { ...rest, priceMinor: rest.price_minor == null ? null : Number(rest.price_minor) }; } return row; });
  const items = entity === 'quotas'
    ? rows.map((q: any) => ({ variantId: q.variant_id, quantity: Math.max(0, Number(q.allocated) - Number(q.consumed)), validUntil: q.valid_until, version: q.version }))
    : rows;
  const last = rows.at(-1) as any;
  return c.json({ ok: true, entity, items, nextAfter: hasMore && last ? last[keyColumn] : null, done: !hasMore });
});

app.post('/v1/sync/bootstrap/complete', async c => {
  const counts = z.object({ models: z.number().int().nonnegative(), variants: z.number().int().nonnegative(), customers: z.number().int().nonnegative(), quotas: z.number().int().nonnegative() });
  const body = z.object({ deviceId: z.string().min(4).max(100), branchId: z.string().uuid(), snapshotCursor: z.number().int().nonnegative(), expected: counts, received: counts }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json(jsonError('INVALID_BOOTSTRAP_COMPLETION', 400), 400);
  const auth = await authorizedDevice(c, body.data.deviceId, body.data.branchId);
  if ('error' in auth) return c.json(auth.error, auth.status);
  const { db, device } = auth;
  const { expected, received } = body.data;
  const mismatch = (Object.keys(expected) as Array<keyof typeof expected>).filter(key => expected[key] !== received[key]);
  let changesSinceSnapshot = 0;
  if (mismatch.length) {
    // A difference is legitimate only if the data really changed while the download was running; those changes are replayed by /sync/pull.
    const { count, error: driftError } = await db.from('change_log').select('seq', { count: 'exact', head: true })
      .eq('company_id', device.company_id).gt('seq', body.data.snapshotCursor).in('entity', ['models', 'variants', 'customers', 'branch_offline_quotas']);
    if (driftError) return c.json(jsonError('BOOTSTRAP_COMPLETION_FAILED', 503), 503);
    changesSinceSnapshot = count ?? 0;
    if (changesSinceSnapshot === 0) return c.json({ ...jsonError('BOOTSTRAP_COUNT_MISMATCH', 409, 'عدد السجلات المحمّلة لا يطابق عدد سجلات الخادم. سيُعاد التحميل من البداية.'), mismatch, expected, received }, 409);
  }
  const { error } = await db.from('sync_devices').update({ last_cursor: body.data.snapshotCursor, last_seen_at: new Date().toISOString() }).eq('id', body.data.deviceId);
  if (error) return c.json(jsonError('BOOTSTRAP_COMPLETION_FAILED', 503), 503);
  return c.json({ ok: true, changesSinceSnapshot });
});

// The local server agent reports every backup / restore test here so admins see failures and a stopped schedule in the dashboard.
app.post('/v1/backup/report', async c => {
  const expected = c.env.BACKUP_REPORT_TOKEN || '';
  if (expected.length < 32) return c.json(jsonError('BACKUP_REPORTING_NOT_CONFIGURED', 503), 503);
  if (!constantTimeEqual(await sha256Hex(c.req.header('X-Backup-Token') || ''), await sha256Hex(expected))) return c.json(jsonError('UNAUTHORIZED', 401), 401);
  const schema = z.object({ status: z.enum(['ok', 'failed', 'restore_tested']), label: z.string().max(20).optional(), file: z.string().max(200).optional(), bytes: z.number().int().nonnegative().optional(), startedAt: z.string().datetime(), finishedAt: z.string().datetime().optional(), verified: z.boolean().optional(), error: z.string().max(1000).optional() });
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(jsonError('INVALID_BACKUP_REPORT', 400), 400);
  const r = parsed.data;
  const { error } = await dbFor(c.env).from('backup_runs').insert({
    started_at: r.startedAt, finished_at: r.finishedAt ?? new Date().toISOString(), status: r.status,
    backup_path: r.file ? r.file.replace(/^.*[\\/]/, '') : null, bytes: r.bytes ?? null, error: r.error ? r.error.slice(0, 500) : null,
    verified_restore_at: r.status === 'restore_tested' || r.verified ? new Date().toISOString() : null,
  });
  if (error) return c.json(jsonError('BACKUP_REPORT_REJECTED', 500), 500);
  return c.json({ ok: true });
});

app.post('/v1/sync/push', async c => {
  const token = c.req.header('X-Device-Token');
  if (!token) return c.json(jsonError('DEVICE_TOKEN_REQUIRED', 401), 401);
  const schema = z.object({ deviceId: z.string().min(4).max(100), branchId: z.string().uuid(), events: z.array(z.object({ id: z.string().uuid(), type: z.string().min(3).max(80), payload: z.unknown(), createdAt: z.string().datetime() })).max(100) });
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(jsonError('INVALID_BATCH', 400), 400);
  const db = dbFor(c.env);
  const { data: device, error: deviceError } = await db.from('sync_devices').select('id,company_id,branch_id,active,token_hash').eq('id', parsed.data.deviceId).maybeSingle();
  if (deviceError || !device || !device.active || device.branch_id !== parsed.data.branchId) return c.json(jsonError('DEVICE_NOT_AUTHORIZED', 403), 403);
  if (!constantTimeEqual(await sha256Hex(token), device.token_hash)) return c.json(jsonError('DEVICE_TOKEN_INVALID', 403), 403);
  // The event's own time travels with it: the dispatcher applies a batch in the order things happened, and
  // without this every event in a batch shares the moment the batch arrived and sorts by a random uuid - a return
  // can then be applied before the sale it returns (0118). The shop server already sends it.
  const events = parsed.data.events.map(e => ({ id: e.id, company_id: device.company_id, branch_id: parsed.data.branchId, device_id: parsed.data.deviceId, event_type: e.type, payload: e.payload, createdAt: e.createdAt }));
  const { data, error } = await db.rpc('ingest_outbox_batch', { events });
  if (error) return c.json(jsonError('SYNC_REJECTED', 422), 422);
  const { data: processed, error: processError } = await db.rpc('process_branch_outbox', { p_branch: parsed.data.branchId, p_device: parsed.data.deviceId });
  if (processError) return c.json({ ...jsonError('SYNC_PROCESSING_FAILED', 422), accepted: data }, 422);
  // The till has to learn, in the same response, that a sale it just pushed was recorded but overran its quota.
  // The conflict rows the sync writes carry a stable reason code (quota_exceeded, quota_not_configured) and the id of
  // the outbox event that raised them; the invoice number comes from the event payload the till itself sent. Nothing
  // here reads the notification's Arabic body: that text changes with copy, and a parse of it would fail silently
  // while the conflict stayed real. One flag per event, so a batch that raised two lines of the same sale reports once.
  const conflictEventIds = parsed.data.events.map(e => e.id);
  const invoiceByEvent = new Map(parsed.data.events.map(e => {
    const invoiceNo = (e.payload as { invoiceNo?: unknown } | null)?.invoiceNo;
    return [e.id, typeof invoiceNo === 'string' ? invoiceNo : ''] as const;
  }));
  // The sentence the cashier sees on the till, in the same answer that carries the refusal. A conflict the till is
  // told about without a reason reads as a generic stock conflict, and the person at the counter cannot tell whether
  // the shelf went negative, the quota ran out, or the piece was held for someone else.
  const REASON_TEXT: Record<string, string> = {
    quota_exceeded: 'بيع أكثر من الحصة المتبقية',
    quota_not_configured: 'لا توجد حصة صالحة وقت البيع',
    // The other two kinds sync_conflicts allows (0228 CHECK).
    stock_short: 'رصيد الفرع بالسالب بعد البيع',
    sold_held_stock: 'بيع صنف محجوز لطلب تاني',
  };
  const reasonText = (kind: string): string => REASON_TEXT[kind] || 'تعارض مخزون من بيع دون اتصال';
  let conflicts: { invoiceNo: string; reason: string }[] = [];
  if (conflictEventIds.length > 0) {
    const { data: conflictRows, error: conflictError } = await db.from('sync_conflicts')
      .select('event_id,kind')
      .eq('branch_id', parsed.data.branchId)
      .in('event_id', conflictEventIds);
    if (!conflictError) {
      const seen = new Set<string>();
      for (const row of conflictRows || []) {
        if (seen.has(row.event_id)) continue;
        seen.add(row.event_id);
        conflicts.push({ invoiceNo: invoiceByEvent.get(row.event_id) || '', reason: reasonText(row.kind) });
      }
    }
  }
  // What the database could not apply is named in the same answer, the way the shop server names it. The dispatcher
  // quarantines a bad event instead of failing the batch (one sale must not block the branch queue), so an answer of
  // "accepted" alone reads to the till as "delivered": it marks the event synced and never sends it again.
  const batchIds = parsed.data.events.map(e => e.id);
  const { data: batchRows, error: batchError } = await db.from('outbox')
    .select('id,error,quarantined_at,processed_at')
    .in('id', batchIds);
  // A read that failed is not a batch that was applied. Answering with an empty list here told the till «nothing was
  // refused», which it reads as «everything landed» - so up to a hundred sales left its queue on the strength of a
  // failed SELECT. The till treats 5xx as «try again», and the ingest is idempotent by event id, so a retry is safe.
  if (batchError) return c.json(jsonError('SYNC_STATE_UNAVAILABLE', 503, 'تعذر التأكد من نتيجة الدفعة. أعد الإرسال.'), 503);
  const refused = (batchRows || [])
    .filter(row => row.quarantined_at !== null || row.processed_at === null)
    .map(row => {
      const raw = String(row.error || 'NOT_APPLIED');
      // The branch already has its one shift of the day open: 0147's unique index refused this device's own drawer.
      // Named as its own code so the till can stop retrying it instead of pushing it every hour forever.
      const code = /cash_shifts_one_per_branch_day/i.test(raw) ? 'SHIFT_ALREADY_OPEN' : raw;
      return { eventId: row.id, code, reason: refusalReason(code) };
    });
  return c.json({ ok: refused.length === 0, result: data, processed, conflicts, refused, serverTime: new Date().toISOString() });
});

app.get('/v1/sync/pull', async c => {
  const deviceId = c.req.query('deviceId');
  const cursor = Number(c.req.query('cursor') || 0);
  if (!deviceId || !Number.isSafeInteger(cursor) || cursor < 0) return c.json(jsonError('INVALID_CURSOR', 400), 400);
  const db = dbFor(c.env);
  const { data: device } = await db.from('sync_devices').select('company_id,branch_id,active,token_hash').eq('id', deviceId).maybeSingle();
  if (!device?.active) return c.json(jsonError('DEVICE_NOT_AUTHORIZED', 403), 403);
  const suppliedHash = await sha256Hex(c.req.header('X-Device-Token') || '');
  if (!constantTimeEqual(suppliedHash, device.token_hash)) return c.json(jsonError('DEVICE_TOKEN_INVALID', 403), 403);
  const { data, error } = await db.from('change_log').select('seq,entity,entity_id,operation,payload,created_at').eq('company_id', device.company_id).gt('seq', cursor).order('seq').limit(500);
  if (error) return c.json(jsonError('SYNC_PULL_FAILED', 500), 500);
  const nextCursor = data?.at(-1)?.seq ?? cursor;
  await db.from('sync_devices').update({ last_cursor: nextCursor, last_seen_at: new Date().toISOString() }).eq('id', deviceId);
  return c.json({ changes: data || [], nextCursor });
});

app.notFound(c => c.json(jsonError('NOT_FOUND', 404), 404));
app.onError((error, c) => {
  console.error(JSON.stringify({ level: 'error', message: error.message, path: c.req.path }));
  return c.json(jsonError('INTERNAL_ERROR', 500), 500);
});
// The Worker is the piece that is always up, so the daily housekeeping runs here rather than on somebody's laptop:
// a held return whose invoice never arrived has to give up on its own (0132 sets the window, 0134 gives the cron a
// service-role door). Each company is expired separately because the window is a company setting.
const scheduled = async (_event: unknown, env: Env): Promise<void> => {
  const db = dbFor(env);
  const expiry = await db.rpc('expire_store_visit_events');
  if (expiry.error) console.error('store insight retention failed', expiry.error.code);
  // The companies are read from companies, not from branches: a company whose branches are all closed still has held
  // returns to give up on, and reading branches skipped it entirely.
  const { data: companies, error } = await db.from('companies').select('id');
  if (error) { console.error('held-return expiry: cannot read companies', error.message); return; }
  const ids = Array.from(new Set((companies ?? []).map((r: { id: string }) => r.id)));
  for (const company of ids) {
    const { data, error: rpcError } = await db.rpc('expire_held_returns_for', { p_company: company });
    if (rpcError) console.error('held-return expiry failed', company, rpcError.message);
    else if ((data as { expired?: number } | null)?.expired) console.log('held returns expired', company, data);
  }
};

export default { fetch: app.fetch, scheduled };
