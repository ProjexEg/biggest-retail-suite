import type { MetadataRoute } from 'next';
import { getStoreBaseUrl } from '@/lib/store-api';
export default function robots(): MetadataRoute.Robots {
  const base = getStoreBaseUrl();
  return {
    rules: [{ userAgent: '*', allow: ['/'], disallow: ['/api/'] }],
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
