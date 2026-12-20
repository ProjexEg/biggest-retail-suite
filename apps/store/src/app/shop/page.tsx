import { connection } from 'next/server';
import type { Metadata } from 'next';
import { CatalogView } from '@/components/catalog-view';
import { getServerStoreData, getServerStorefront } from '@/lib/store-api';
export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  return { title: `ملابس رجالي بمقاسات كبيرة`, description: config.seo?.description || 'تصفح ملابس رجالي Big & Tall بمقاسات كبيرة. اختر المقاس واللون وشاهد التوفر الفعلي قبل الطلب.', alternates: { canonical: '/shop' } };
}
// The middleware generates a fresh CSP nonce per document. Only the data fetches are cached.
export default async function ShopPage({ searchParams }: { searchParams?: Promise<{ page?: string; size?: string }> }) {
  await connection();
  const params = (await searchParams) || {};
  const size = [20, 30, 50].includes(Number(params.size)) ? Number(params.size) : 20;
  const requested = Math.max(1, Math.floor(Number(params.page) || 1));
  let page = requested;
  let initial = await getServerStoreData({ page, size });
  // A page number past the end shows the last page instead of an empty shop under a heading that says page 999.
  if (initial.pages && requested > initial.pages) {
    page = initial.pages;
    initial = await getServerStoreData({ page, size });
  }
  return <CatalogView title="كل المنتجات الرجالي" subtitle="تصفح تشكيلة BIG & TALL، واختار المقاس واللون المناسبين." initialQuery="" initial={initial} initialPage={page} initialSize={size}/>;
}
