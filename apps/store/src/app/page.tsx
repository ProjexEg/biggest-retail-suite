import type { Metadata } from 'next';
import HomePageClient from '@/components/home-page-client';
import { getServerStoreData, getServerStorefront } from '@/lib/store-api';
import { homeCatalogSlice } from '@/lib/catalog';
export const revalidate = 15;
export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  const description = config.seo?.description || config.brand?.description || 'ملابس رجالي بمقاسات كبيرة من BIGGEST.';
  // A page that declares its own openGraph replaces the layout's, so the home page names the image and the
  // canonical URL itself; without them a shared link had no picture and no og:url.
  const candidate = config.seo?.ogImageUrl || config.brand?.logoUrl || '';
  const image = candidate.startsWith('https://') || (candidate.startsWith('/') && !candidate.startsWith('//')) ? candidate : '/brand/logo-black.png';
  const title = config.seo?.siteTitle || `${brand} | ملابس رجالي بمقاسات كبيرة`;
  return { title, description, alternates: { canonical: '/' }, openGraph: { title, description, type: 'website', locale: 'ar_EG', siteName: brand, url: '/', images: [{ url: image, alt: brand }] }, twitter: { card: 'summary_large_image', title, description, images: [image] } };
}
export default async function HomePage() {
  const initial = await getServerStoreData({ page: 1, size: 60 });
  // Only the products the home page draws go into the HTML; the rest belongs to /shop.
  return <HomePageClient initial={{ ...initial, products: homeCatalogSlice(initial.products) }}/>;
}
