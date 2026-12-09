import type { Metadata } from 'next';
import { CatalogView } from '@/components/catalog-view';
import { getServerStoreData, getServerStorefront } from '@/lib/store-api';
export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  return { title: `ملابس رجالي بمقاسات كبيرة | ${brand}`, description: config.seo?.description || 'تصفح ملابس رجالي Big & Tall بمقاسات كبيرة. اختر المقاس واللون وشاهد التوفر الفعلي قبل الطلب.', alternates: { canonical: '/shop' } };
}
export default async function ShopPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const [params, initial] = await Promise.all([searchParams, getServerStoreData()]);
  return <CatalogView title="كل المنتجات الرجالي" subtitle="تصفح موديلات BIG & TALL المنشورة، واختر المقاس واللون المناسبين." initialQuery={params.q || ''} initial={initial}/>;
}
