import { NextResponse } from 'next/server';

/**
 * Guest order tracking for the storefront.
 *
 * The Cloudflare API worker only returns the order header, so the storefront needs its own
 * server-side read to show the items, sizes and colours the customer ordered. This route runs on
 * the server only: the Supabase secret key never reaches the browser.
 *
 * Possession of both the order number and the phone number used at checkout is required, and the
 * response carries no address or other PII.
 */

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY || '';
const digits = (value: unknown) => String(value ?? '').replace(/\D/g, '');
const tail = (value: unknown) => { const d = digits(value); return d.length > 10 ? d.slice(-10) : d; };

type OrderLine = { quantity: number; unit_price_minor: number; variants?: { size?: string; color_name?: string; sku?: string; models?: { name?: string; code?: string } } };

// One counter per caller, bounded: the map used to grow for the life of the instance, and a caller who tried a fresh
// address every time grew it by one entry per request. Past the ceiling the keys that went longest without a hit go.
const hits = new Map<string, number[]>();
const HITS_MAX_KEYS = 5_000;
function rateLimited(key: string) {
  const now = Date.now();
  const recent = (hits.get(key) || []).filter(t => now - t < 60_000);
  recent.push(now);
  hits.delete(key);
  hits.set(key, recent);
  if (hits.size > HITS_MAX_KEYS) {
    for (const oldest of hits.keys()) {
      if (hits.size <= HITS_MAX_KEYS) break;
      hits.delete(oldest);
    }
  }
  return recent.length > 20;
}

// The address the platform saw. x-forwarded-for is a header the caller can write, so only its last value (the one the
// proxy in front of us appended) is used, and cf-connecting-ip / x-real-ip win when they are there.
function clientIp(request: Request) {
  const forwarded = (request.headers.get('x-forwarded-for') || '').split(',').map(value => value.trim()).filter(Boolean);
  return request.headers.get('cf-connecting-ip') || request.headers.get('x-real-ip') || forwarded.at(-1) || 'unknown';
}

export async function POST(request: Request) {
  if (!SUPABASE_URL || !SUPABASE_SECRET) return NextResponse.json({ error: 'TRACKING_UNAVAILABLE', message: 'خدمة متابعة الطلب غير متصلة حاليًا.' }, { status: 503 });
  const ip = clientIp(request);
  if (rateLimited(`track:${ip}`)) return NextResponse.json({ error: 'RATE_LIMITED', message: 'محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى.' }, { status: 429 });

  let body: { orderNo?: string; phone?: string } = {};
  try { body = await request.json(); } catch { /* handled below */ }
  const orderNo = String(body.orderNo || '').trim().toUpperCase();
  const phone = tail(body.phone);
  // The order number is the only part of this request that reaches the database query, so it is pinned to the shape the
  // system issues (WEB-YYMMDD-XXXXXX). Without that, a value carrying a comma or a PostgREST operator would be read as
  // extra query conditions instead of a number.
  if (!/^WEB-\d{6}-[A-Z0-9]{4,12}$/.test(orderNo) || phone.length < 9) return NextResponse.json({ error: 'INVALID_TRACKING_REQUEST', message: 'أدخل رقم الطلب ورقم الموبايل بشكل صحيح.' }, { status: 400 });

  const query = new URLSearchParams({
    order_no: `eq.${orderNo}`,
    select: 'id,order_no,status,payment_status,shipping_status,total_minor,created_at,reserved_until,customers!inner(phone_normalized,name),online_order_lines(quantity,unit_price_minor,variants(size,color_name,sku,models(name,code)))',
    limit: '1',
  });
  const response = await fetch(`${SUPABASE_URL}/rest/v1/online_orders?${query.toString()}`, {
    headers: { apikey: SUPABASE_SECRET, Authorization: `Bearer ${SUPABASE_SECRET}`, accept: 'application/json' },
    cache: 'no-store',
  });
  if (!response.ok) return NextResponse.json({ error: 'TRACKING_UNAVAILABLE', message: 'تعذر الوصول إلى بيانات الطلب الآن.' }, { status: 503 });
  const rows = await response.json().catch(() => []);
  const order = Array.isArray(rows) ? rows[0] : null;
  if (!order || tail(order.customers?.phone_normalized) !== phone) {
    return NextResponse.json({ error: 'ORDER_NOT_FOUND', message: 'لم يتم العثور على طلب يطابق رقم الطلب ورقم الموبايل.' }, { status: 404 });
  }
  const items = (order.online_order_lines || []).map((line: OrderLine) => ({
    name: line.variants?.models?.name || 'قطعة',
    code: line.variants?.models?.code || line.variants?.sku || '',
    color: line.variants?.color_name || '',
    size: line.variants?.size || '',
    quantity: Number(line.quantity || 0),
    unitPriceMinor: Number(line.unit_price_minor || 0),
  }));
  // Whether the shop still holds these pieces for the customer. The pieces go back on sale the moment a hold lapses, so a
  // customer looking at «قيد الانتظار» with no word about it is the call we are trying to prevent.
  // The holds are read separately: an embedded select returns nothing without a foreign key to embed through, and a hold
  // stored as 'infinity' parses to an invalid date, which would have read as "no hold" for every order.
  const holdsResponse = await fetch(`${SUPABASE_URL}/rest/v1/stock_reservations?order_id=eq.${encodeURIComponent(String(order.id))}&status=eq.active&select=expires_at,quantity`, {
    headers: { apikey: SUPABASE_SECRET, Authorization: `Bearer ${SUPABASE_SECRET}`, accept: 'application/json' },
    cache: 'no-store',
  });
  const holdRows = holdsResponse.ok ? await holdsResponse.json().catch(() => []) : [];
  const liveHolds = (Array.isArray(holdRows) ? holdRows : []).filter((hold: any) => {
    const raw = String(hold?.expires_at ?? '');
    if (raw.startsWith('infinity') || raw.startsWith('9999')) return true;
    const at = new Date(raw).getTime();
    return Number.isFinite(at) ? at > Date.now() : true;
  });
  const waiting = ['pending', 'confirmed', 'preparing'].includes(String(order.status));
  const holdEnded = waiting && liveHolds.length === 0;
  return NextResponse.json({
    ok: true,
    orderNo: order.order_no,
    hold: !waiting ? 'none' : liveHolds.length ? 'live' : 'ended',
    needsReReserve: holdEnded,
    status: order.status,
    paymentStatus: order.payment_status,
    shippingStatus: order.shipping_status,
    totalMinor: Number(order.total_minor || 0),
    createdAt: order.created_at,
    reservedUntil: order.reserved_until,
    items,
  });
}
