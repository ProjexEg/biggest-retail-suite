import { NextResponse, type NextRequest } from 'next/server';

/**
 * The console answers with a content policy header, not only the one inside the page.
 *
 * The build already writes a hash-based policy into every prerendered document (`scripts/csp-hashes.mjs`), and that is
 * the layer that actually forbids inline scripts: each page lists the hashes it needs. What was missing is the header,
 * so anything the console serves that the build did not prerender - a route rendered on demand, an error page, a file
 * the matcher does not know about - arrived with no policy at all.
 *
 * The header repeats the same origins. Its script-src keeps 'unsafe-inline' on purpose: a header cannot carry the
 * per-page hashes the build computes, and a policy without them would block Next's own bootstrap on a page whose meta
 * tag was never written. Two policies are enforced together, so the page's hash list still decides what inline script
 * may run; this layer closes the origins.
 */
export function middleware(_request: NextRequest) {
  const api = process.env.NEXT_PUBLIC_API_URL || 'https://retail-suite-api.biggest.workers.dev';
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://xegpvzfdrcreufgkuzzg.supabase.co';
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${supabase} https://pub-d2261e5d24b44836b200c522409791d7.r2.dev`,
    "font-src 'self' data:",
    `connect-src 'self' ${api} ${supabase}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    'upgrade-insecure-requests',
  ].join('; ');
  const response = NextResponse.next();
  response.headers.set('content-security-policy', csp);
  return response;
}

export const config = {
  // Every page the console serves; build output and the brand files never change under the same name.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icons/|brand/|fonts/).*)'],
};
