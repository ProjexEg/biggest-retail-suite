import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// The Supabase free plan pauses a project after a week without API activity, which would
// take the whole suite down while nobody is using it (a holiday week, a quiet branch).
// This route makes one cheap read a day so the project never goes idle.
export async function GET() {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const key = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!url || !key) {
    return NextResponse.json({ ok: false, reason: 'supabase env missing' }, { status: 500 });
  }
  const started = Date.now();
  try {
    // The publishable key is not a JWT, so it goes in apikey only; older anon keys also
    // need the Authorization header.
    const headers: Record<string, string> = { apikey: key };
    if (!key.startsWith('sb_publishable_')) headers.Authorization = `Bearer ${key}`;
    const res = await fetch(`${url}/rest/v1/feature_flags?select=key&limit=1`, {
      headers,
      cache: 'no-store',
    });
    return NextResponse.json({ ok: res.ok, status: res.status, ms: Date.now() - started });
  } catch (error) {
    return NextResponse.json({ ok: false, reason: (error as Error).message }, { status: 502 });
  }
}
