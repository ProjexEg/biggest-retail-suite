import { NextResponse, type NextRequest } from 'next/server';

// Dynamic routes are rendered per request, so a nonce is the right tool there: it is fresh for every
// document and needs no build-time hash. Prerendered pages are excluded by the matcher below and carry
// their own hash-based policy written at build time; the home page is ISR, so its document is cached and
// a per-request nonce could never match it, which is why it is deliberately left out of both.
export function middleware(request: NextRequest) {
  const devEvalHome = process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'";
  // The home page is the one document a nonce cannot protect. It is regenerated in the background, and its HTML carries
  // an inline flight script whose content (and a cache token inside it) changes with every render, so neither a hash
  // taken at build time nor a nonce issued per request can ever match it. It gets its own policy instead: scripts stay
  // limited to this origin and the one third party the shop loads, which stops an injected external script, and the
  // inline allowance is the price of keeping the page cached.
  // The catalogue pages are generated once and served from the edge (see revalidate in products/ and collections/),
  // so they are in the same position as the home page: a document that was built earlier cannot carry a nonce
  // minted for this request. They take the same policy the home page has carried since it became ISR.
  const path = request.nextUrl.pathname;
  // Every document that is built once and served from the edge is listed here: a cached copy cannot carry a nonce
  // minted for the request that happens to read it. The content pages joined them when they stopped rendering per
  // request - the nonce was what forced that render, and it cost a function invocation per view.
  const cachedDocument = path === '/' || path === '/shop' || path === '/search' || path === '/offers'
    || path === '/collections' || path.startsWith('/collections/') || path.startsWith('/products/')
    || path === '/branches' || path === '/contact' || path === '/about' || path === '/size-guide'
    || path === '/shipping-returns' || path === '/new-arrivals';
  if (cachedDocument) {
    const homeCsp = [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline' https://connect.facebook.net${devEvalHome}`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      `img-src 'self' data: blob: https://www.facebook.com https://pub-d2261e5d24b44836b200c522409791d7.r2.dev ${process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://xegpvzfdrcreufgkuzzg.supabase.co'}`,
      "font-src 'self' data: https://fonts.gstatic.com",
      `connect-src 'self' ${process.env.NEXT_PUBLIC_API_URL || 'https://retail-suite-api.biggest.workers.dev'} ${process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://xegpvzfdrcreufgkuzzg.supabase.co'} https://www.facebook.com https://connect.facebook.net`,
      "frame-src https://www.facebook.com",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
      'upgrade-insecure-requests',
    ].join('; ');
    const home = NextResponse.next();
    home.headers.set('content-security-policy', homeCsp);
    // /shop is the only document in this list that Next still renders per request: it reads the page and the size from
    // the address bar, and Next answers a per-request render with `private, no-store`. A header set in next.config
    // loses to that one, so the catalogue was rebuilt for every visitor while every other page was served from the edge.
    // The document is the same for everyone and its address carries the page and the size, so a minute at the edge is
    // safe, and the stale copy keeps answering for ten more minutes while a fresh one is fetched.
    if (path === '/shop') {
      home.headers.set('cache-control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=600');
      // Next writes its own `cache-control: private, no-store` on a per-request render and it lands after this one, so the
      // header above never reached the browser. CDN-Cache-Control is the one Next leaves alone, and the edge reads it
      // first: the page is still built per request, but the edge keeps the answer for a minute and serves the stale copy
      // for ten more while a fresh one is fetched.
      home.headers.set('cdn-cache-control', 'public, s-maxage=60, stale-while-revalidate=600');
    }
    return home;
  }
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
    `img-src 'self' data: blob: https://www.facebook.com https://pub-d2261e5d24b44836b200c522409791d7.r2.dev ${supabase}`,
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
    '/', '/shop/:path*', '/products/:path*', '/search/:path*', '/collections', '/collections/:slug+',
    '/offers', '/checkout',
    '/about', '/contact', '/size-guide', '/cart', '/branches', '/shipping-returns', '/account', '/wishlist',
  ],
};
