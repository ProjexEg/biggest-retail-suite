import type { MetadataRoute } from 'next';

// Admin pages are authenticated operational screens, never public search content.
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', disallow: '/' }] };
}
