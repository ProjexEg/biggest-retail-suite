import type { Metadata } from 'next';
import { CatalogView } from '@/components/catalog-view';
import { getServerStoreData, getServerStorefront } from '@/lib/store-api';
export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  return { title: `ملابس رجالي بمقاسات كبيرة`, description: config.seo?.description || 'تصفح ملابس رجالي Big & Tall بمقاسات كبيرة. اختر المقاس واللون وشاهد التوفر الفعلي قبل الطلب.', alternates: { canonical: '/shop' } };
}
export const revalidate = 60;
export default async function ShopPage() {
  const initial = await getServerStoreData();
  return <CatalogView title="كل المنتجات الرجالي" subtitle="تصفح تشكيلة BIG & TALL، واختار المقاس واللون المناسبين." initialQuery="" initial={initial}/>;
}
