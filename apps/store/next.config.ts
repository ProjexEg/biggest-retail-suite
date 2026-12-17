import type {NextConfig} from 'next';

const securityHeaders = [
  {key: 'X-Content-Type-Options', value: 'nosniff'},
  {key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin'},
  {key: 'X-Frame-Options', value: 'SAMEORIGIN'},
  {key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()'},
];

const config: NextConfig = {
  images: {
    // Product and hero photography lives in the storage bucket; the optimizer serves it right-sized as AVIF/WebP.
    // AVIF first: it is roughly a third smaller than the JPEG the bucket holds, and the optimizer falls back to
    // WebP and then to the original for browsers that ask for neither.
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [{ protocol: 'https', hostname: 'pub-d2261e5d24b44836b200c522409791d7.r2.dev' }],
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
