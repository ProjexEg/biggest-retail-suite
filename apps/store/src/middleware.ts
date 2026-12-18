import { NextResponse, type NextRequest } from 'next/server';

// Dynamic routes are rendered per request, so a nonce is the right tool there: it is fresh for every
// document and needs no build-time hash. Prerendered pages are excluded by the matcher below and carry
// their own hash-based policy written at build time; the home page is ISR, so its document is cached and
// a per-request nonce could never match it, which is why it is deliberately left out of both.
export function middleware(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const api = process.env.NEXT_PUBLIC_API_URL || 'https://retail-suite-api.biggest.workers.dev';
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://xegpvzfdrcreufgkuzzg.supabase.co';
  // Next's dev runtime compiles modules with eval, so a nonce-only script-src stops the dev bundle from
  // hydrating: buttons render but nothing responds. The production build never needs eval, so the exception
  // is limited to development and the deployed policy is unchanged.
  const devEval = process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://connect.facebook.net${devEval}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    `img-src 'self' data: blob: https://pub-d2261e5d24b44836b200c522409791d7.r2.dev ${supabase}`,
    "font-src 'self' data: https://fonts.gstatic.com",
    `connect-src 'self' ${api} ${supabase} https://www.facebook.com https://connect.facebook.net`,
    "frame-src https://www.facebook.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    'upgrade-insecure-requests',
  ].join('; ');
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('content-security-policy', csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('content-security-policy', csp);
  return response;
}

export const config = {
  // /collections itself is prerendered and carries build-time hashes; only its sub-pages are dynamic, so
  // the nonce policy must not be attached to the index (two policies would fight and block the chunks).
  // The dynamic store routes plus the eight light pages that render per request for the nonce.
  // /offers, /collections and /checkout render per request like the rest of these, and they were the only dynamic
  // pages left out: they answered with no Content-Security-Policy at all.
  matcher: [
    '/shop/:path*', '/products/:path*', '/search/:path*', '/collections', '/collections/:slug+',
    '/offers', '/checkout',
    '/about', '/contact', '/size-guide', '/cart', '/branches', '/shipping-returns', '/account', '/wishlist',
  ],
};
