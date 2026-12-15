import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath, revalidateTag } from 'next/cache';

// Publishing a setting in the console used to leave the storefront serving its cached copy until the
// 15 second window happened to expire, and the request that landed right after the window still served
// the old page while it rebuilt behind it. This endpoint lets the console clear that cache at the moment
// it publishes, so the next visitor sees the new value.
//
// It is not open: the caller has to present a Supabase access token that the database accepts as someone
// who may publish storefront settings for that company.

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
// The console lives on its own origin, so the browser sends a preflight for this POST. Without these
// headers the request never leaves the admin and the editor falls back to "it will show up soon".
const ADMIN_ORIGIN = process.env.ADMIN_ORIGIN || 'https://biggest-admin.vercel.app';
const CORS = {
  'Access-Control-Allow-Origin': ADMIN_ORIGIN,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Max-Age': '86400',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '';

export async function POST(request: NextRequest) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return NextResponse.json({ ok: false, error: 'missing_token' }, { status: 401, headers: CORS });
  if (!SUPABASE_URL || !SUPABASE_KEY) return NextResponse.json({ ok: false, error: 'not_configured' }, { status: 503, headers: CORS });

  const body = await request.json().catch(() => ({} as { companyId?: string }));
  const companyId = typeof body?.companyId === 'string' ? body.companyId : '';
  if (!companyId) return NextResponse.json({ ok: false, error: 'missing_company' }, { status: 400, headers: CORS });

  let allowed = false;
  try {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/can_edit_storefront_setting`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_company: companyId, p_key: 'catalog' }),
      cache: 'no-store',
    });
    allowed = response.ok ? (await response.json().catch(() => false)) === true : false;
  } catch {
    allowed = false;
  }
  if (!allowed) return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403, headers: CORS });

  revalidateTag('storefront');
  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true, revalidatedAt: new Date().toISOString() }, { headers: CORS });
}
