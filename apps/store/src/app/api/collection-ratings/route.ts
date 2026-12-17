import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';

/**
 * Collection ratings for the storefront.
 *
 * Reads and writes run on the server only, with the Supabase secret key, so the browser never holds
 * a key that can write. The rules are enforced here and again in the database (one rating per
 * visitor per collection, 1-5 stars, short comment, ten ratings per visitor per hour).
 * Ratings show immediately: there is no moderation queue. An admin can hide one from the admin app.
 */

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY || '';
const VISITOR_COOKIE = 'bg_visitor';
const MAX_COMMENT = 280;
const MAX_NAME = 40;

const hits = new Map<string, number[]>();
function rateLimited(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > limit;
}

function headers(extra: Record<string, string> = {}) {
  return { apikey: SUPABASE_SECRET, Authorization: `Bearer ${SUPABASE_SECRET}`, 'Content-Type': 'application/json', ...extra };
}

function visitorKey(request: Request): { key: string; setCookie: string | null } {
  const cookie = request.headers.get('cookie') || '';
  const match = cookie.match(new RegExp(`${VISITOR_COOKIE}=([A-Za-z0-9-]{8,64})`));
  if (match) return { key: match[1], setCookie: null };
  const key = crypto.randomUUID();
  return { key, setCookie: `${VISITOR_COOKIE}=${key}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly` };
}

async function resolveCollection(slug: string) {
  const url = `${SUPABASE_URL}/rest/v1/categories?select=id,slug,name,company_id&slug=eq.${encodeURIComponent(slug)}&active=eq.true&storefront_visible=eq.true&limit=1`;
  const response = await fetch(url, { headers: headers(), cache: 'no-store' });
  if (!response.ok) return null;
  const rows = (await response.json()) as Array<{ id: string; slug: string; name: string; company_id: string }>;
  return rows[0] || null;
}

export async function GET(request: Request) {
  if (!SUPABASE_URL || !SUPABASE_SECRET) return NextResponse.json({ error: 'RATINGS_UNAVAILABLE' }, { status: 503 });
  const slug = new URL(request.url).searchParams.get('slug') || '';
  if (!slug) return NextResponse.json({ error: 'SLUG_REQUIRED' }, { status: 400 });
  const collection = await resolveCollection(slug);
  if (!collection) return NextResponse.json({ error: 'COLLECTION_NOT_FOUND' }, { status: 404 });

  const listUrl = `${SUPABASE_URL}/rest/v1/collection_ratings?select=rating,comment,display_name,created_at&category_id=eq.${collection.id}&hidden=eq.false&order=created_at.desc&limit=30`;
  const response = await fetch(listUrl, { headers: headers(), cache: 'no-store' });
  if (!response.ok) return NextResponse.json({ error: 'RATINGS_UNAVAILABLE' }, { status: 503 });
  const items = (await response.json()) as Array<{ rating: number; comment: string | null; display_name: string | null; created_at: string }>;
  const count = items.length;
  const average = count ? Math.round((items.reduce((sum, item) => sum + item.rating, 0) / count) * 10) / 10 : 0;
  return NextResponse.json({ collection: collection.slug, count, average, items });
}

export async function POST(request: Request) {
  if (!SUPABASE_URL || !SUPABASE_SECRET) return NextResponse.json({ error: 'RATINGS_UNAVAILABLE', message: 'خدمة التقييمات غير متصلة حاليًا.' }, { status: 503 });
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';
  if (rateLimited(`rate:${ip}`, 10, 60 * 60 * 1000)) return NextResponse.json({ error: 'RATE_LIMITED', message: 'محاولات كثيرة. جرّب بعد شوية.' }, { status: 429 });

  let body: { slug?: string; rating?: unknown; comment?: unknown; name?: unknown } = {};
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400 }); }
  const slug = String(body.slug || '').trim();
  const rating = Number(body.rating);
  const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, MAX_COMMENT) : null;
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, MAX_NAME) : null;
  if (!slug) return NextResponse.json({ error: 'SLUG_REQUIRED' }, { status: 400 });
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return NextResponse.json({ error: 'INVALID_RATING', message: 'اختار من نجمة لخمس نجوم.' }, { status: 400 });

  const collection = await resolveCollection(slug);
  if (!collection) return NextResponse.json({ error: 'COLLECTION_NOT_FOUND', message: 'التجميعة دي مش موجودة.' }, { status: 404 });

  const visitor = visitorKey(request);
  const upsert = await fetch(`${SUPABASE_URL}/rest/v1/collection_ratings?on_conflict=category_id,customer_key`, {
    method: 'POST',
    headers: headers({ Prefer: 'resolution=merge-duplicates,return=representation' }),
    body: JSON.stringify([{ company_id: collection.company_id, category_id: collection.id, customer_key: visitor.key, rating, comment: comment || null, display_name: name || null }]),
  });
  if (!upsert.ok) {
    const text = await upsert.text();
    if (text.includes('RATING_RATE_LIMITED')) return NextResponse.json({ error: 'RATE_LIMITED', message: 'محاولات كثيرة. جرّب بعد شوية.' }, { status: 429 });
    return NextResponse.json({ error: 'RATING_FAILED', message: 'التقييم مترحش. جرّب تاني.' }, { status: 502 });
  }
  // The collection page now keeps its ratings for a minute; a new rating is the moment that copy is wrong.
  revalidateTag('ratings');
  const response = NextResponse.json({ ok: true }, { status: 201 });
  if (visitor.setCookie) response.headers.append('Set-Cookie', visitor.setCookie);
  return response;
}
