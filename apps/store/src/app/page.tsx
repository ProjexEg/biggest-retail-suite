import type { Metadata } from 'next';
import HomePageClient from '@/components/home-page-client';
import { getServerStoreData, getServerStorefront } from '@/lib/store-api';
export const revalidate = 15;
export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  const description = config.seo?.description || config.brand?.description || 'ملابس رجالي بمقاسات كبيرة من BIGGEST.';
  return { title: config.seo?.siteTitle || `${brand} | ملابس رجالي بمقاسات كبيرة`, description, alternates: { canonical: '/' }, openGraph: { title: config.seo?.siteTitle || `${brand} | ملابس رجالي بمقاسات كبيرة`, description, type: 'website' } };
}
export default async function HomePage() {
  const initial = await getServerStoreData();
  return <HomePageClient initial={initial}/>;
}
