import type {NextConfig} from 'next';
import {execSync} from 'node:child_process';

// The build stamps itself, so anyone looking at the console can say which build is live without guessing. It comes from
// the commit this build was made from plus the moment it was built, both read at build time, never typed by hand.
function buildId(): string {
  // Vercel builds from a copy without .git, so the platform's own commit variable comes first; git is the local fallback.
  let sha = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7);
  if (!sha) { try { sha = execSync('git rev-parse --short HEAD', {encoding: 'utf8'}).trim(); } catch { sha = 'nogit'; } }
  return `${sha}-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
}

const securityHeaders = [
  {key: 'X-Content-Type-Options', value: 'nosniff'},
  {key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin'},
  {key: 'X-Frame-Options', value: 'SAMEORIGIN'},
  {key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()'},
];

const config: NextConfig = {
  env: {NEXT_PUBLIC_BUILD_ID: buildId()},
  // The dev overlay's corner badge is a development aid, not part of the console. It sat on every screenshot of every
  // screen and read as an error in the product, so it stays off in development; production never had it.
  devIndicators: false,
  async headers() {
    // Build output and the brand/icon files never change under the same name, so they are cached for a year.
    // Everything else stays revalidated, which keeps the storefront content fresh.
    return [
      {source: '/_next/static/:path*', headers: [{key: 'Cache-Control', value: 'public, max-age=31536000, immutable'}]},
      {source: '/icons/:path*', headers: [{key: 'Cache-Control', value: 'public, max-age=604800'}]},
      {source: '/brand/:path*', headers: [{key: 'Cache-Control', value: 'public, max-age=604800'}]},
      {source: '/fonts/:path*', headers: [{key: 'Cache-Control', value: 'public, max-age=31536000, immutable'}]},
      {source: '/:path*', headers: securityHeaders},
    ];
  },
};

export default config;
