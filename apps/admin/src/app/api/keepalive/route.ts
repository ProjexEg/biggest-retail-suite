import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// The Supabase free plan pauses a project after a week without API activity, which would
// take the whole suite down while nobody is using it (a holiday week, a quiet branch).
// This route makes one cheap call a day so the project never goes idle. It calls the API
// health endpoint because that reads the database with the service key: the publishable
// key the browser uses is not granted SELECT on the catalogue tables, so pinging those
// would come back 401 even though the project is healthy.
//
// The route is not a public read of the database's state. Vercel's cron sends
// `Authorization: Bearer $CRON_SECRET` when that variable is set, so a scheduled call is the
// only caller that gets an answer; while it is unset, the Vercel cron user agent is the only
// accepted caller, which keeps the daily ping working on a deployment nobody has configured
// yet without leaving the health of the database readable by anyone who asks for it.
const isCronCaller = (request: Request) => {
  const secret = (process.env.CRON_SECRET || '').trim();
  const authorization = request.headers.get('authorization') || '';
  if (secret) return authorization === `Bearer ${secret}`;
  return (request.headers.get('user-agent') || '').includes('vercel-cron');
};

export async function GET(request: Request) {
  if (!isCronCaller(request)) return NextResponse.json({ ok: false, reason: 'not a scheduled call' }, { status: 401 });
  const apiUrl = (process.env.NEXT_PUBLIC_API_URL || '').trim().replace(/\/+$/, '');
  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const started = Date.now();

  if (apiUrl) {
    try {
      const res = await fetch(`${apiUrl}/v1/health`, { cache: 'no-store' });
      const body = await res.json().catch(() => null);
      return NextResponse.json({
        ok: res.ok,
        via: 'api',
        status: res.status,
        database: Boolean((body as any)?.ok),
        ms: Date.now() - started,
      });
    } catch {
      // fall through to the direct ping below
    }
  }

  if (!supabaseUrl) {
    return NextResponse.json({ ok: false, reason: 'no api or supabase url configured' }, { status: 500 });
  }
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/`, { cache: 'no-store' });
    return NextResponse.json({ ok: res.ok, via: 'supabase', status: res.status, ms: Date.now() - started });
  } catch {
    // The reason stays in the server log: an unreachable database is not something to describe to a caller.
    return NextResponse.json({ ok: false, reason: 'database unreachable' }, { status: 502 });
  }
}
