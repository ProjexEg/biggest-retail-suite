import type {NextConfig} from 'next';

const securityHeaders = [
  {key: 'X-Content-Type-Options', value: 'nosniff'},
  {key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin'},
  {key: 'X-Frame-Options', value: 'SAMEORIGIN'},
  {key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()'},
];

const config: NextConfig = {
  images: {
    // The sizes the shop needs are made once and kept in the bucket next to the original (see lib/media-loader.ts),
    // so every picture is served from Cloudflare's cache as a file that already exists. The optimiser is never
    // called: it was re-cutting the same photographs per request and per size, and that quota was the first thing
    // to run out. Only the widths the loader prepares are asked for, so the srcset it builds stays honest.
    loader: 'custom',
    loaderFile: './src/lib/media-loader.ts',
    deviceSizes: [400, 800, 1200],
    imageSizes: [400],
  },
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
