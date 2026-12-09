import type { Metadata } from 'next';
import { CatalogView } from '@/components/catalog-view';
import { getServerStoreData, getServerStorefront } from '@/lib/store-api';
export async function generateMetadata(): Promise<Metadata> { const { config } = await getServerStorefront(); const brand = config.brand?.name || 'BIGGEST'; return { title: `وصل حديثًا | ${brand} للملابس الرجالي الكبيرة`, description: `أحدث موديلات الملابس الرجالي ذات المقاسات الكبيرة المتاحة من ${brand}.`, alternates: { canonical: '/new-arrivals' } }; }
export default async function NewArrivalsPage() {
  const [initial, { config }] = await Promise.all([getServerStoreData(), getServerStorefront()]);
  const brand = config.brand?.name || 'BIGGEST';
  return <CatalogView title="وصل حديثًا" subtitle={`أحدث موديلات الملابس الرجالي الكبيرة المنشورة في كتالوج ${brand}.`} mode="new" initial={initial}/>;
}
