import type { Metadata } from 'next';
import { CatalogView } from '@/components/catalog-view';
import { getServerStoreData, getServerStorefront } from '@/lib/store-api';
export async function generateMetadata(): Promise<Metadata> { const { config } = await getServerStorefront(); const brand = config.brand?.name || 'BIGGEST'; return { title: config.seo?.pages?.newArrivals?.title || 'وصل حديثًا للملابس الرجالي الكبيرة', description: config.seo?.pages?.newArrivals?.description || `أحدث موديلات الملابس الرجالي ذات المقاسات الكبيرة المتاحة من ${brand}.`, alternates: { canonical: '/new-arrivals' } }; }
export default async function NewArrivalsPage() {
  const [initial, { config }] = await Promise.all([getServerStoreData({ page: 1, size: 20, newOnly: true }), getServerStorefront()]);
  const brand = config.brand?.name || 'BIGGEST';
  return <CatalogView title="وصل حديثًا" subtitle={`أحدث قطع الملابس الرجالي الكبيرة اللي وصلت ${brand}.`} mode="new" initial={initial} initialPage={1} initialSize={20}/>;
}
