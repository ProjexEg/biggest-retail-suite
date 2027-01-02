import Link from 'next/link';
import type { Metadata } from 'next';
import { ArrowLeft } from 'lucide-react';
import { getServerStoreData, getServerStorefront } from '@/lib/store-api';
// Built once and served from the edge for five minutes: the page lists collections, and a collection that appears a
// few minutes after the office publishes it costs far less than rendering this document for every visitor. A
// per-request render was one function invocation and one full catalogue read per view of a page that barely changes.
export const revalidate = 300;
export async function generateMetadata(): Promise<Metadata> { const { config } = await getServerStorefront(); const brand = config.brand?.name || 'BIGGEST'; return { title: config.seo?.pages?.collections?.title || 'مجموعات الملابس الرجالي الكبيرة', description: config.seo?.pages?.collections?.description || `تصفح تصنيفات ${brand} للملابس الرجالي بمقاسات كبيرة واكتشف الموديلات المتاحة.`, alternates: { canonical: '/collections' } }; }
export default async function CollectionsPage() {
  const [{ categories, products }, { config }] = await Promise.all([getServerStoreData(), getServerStorefront()]);
  const brand = config.brand?.name || 'BIGGEST';
  const imageFor = (slug: string, cover?: string) => cover || products.find(product => product.categorySlug === slug && product.images.length)?.images[0] || products.find(product => product.images.length)?.images[0] || '';
  // Only collections a customer can actually browse: an empty collection is a dead end, and its
  // cover would otherwise fall back to a photo from a different category.
  const browsable = categories.filter(category => products.some(product => product.categorySlug === category.slug || product.category === category.name));
  return <main className="content-page collections-page" dir="rtl"><div className="content-title"><span className="fashion-kicker">BIG & TALL MENSWEAR</span><h1>{config.homepage?.collectionsPageTitle || 'مجموعات الملابس الرجالي'}</h1><p>{config.homepage?.collectionsPageIntro || `اختار النوع اللي يناسبك من تصنيفات ${brand}.`}</p></div><div className="collections-grid">{browsable.map((category,index)=><Link key={category.slug} href={`/collections/${encodeURIComponent(category.slug)}`} className="collection-tile">{imageFor(category.slug, category.imageUrl) ? <img src={imageFor(category.slug, category.imageUrl)} alt={category.name} loading="lazy"/> : <div className="collection-tile-no-image">BIG &amp; TALL</div>}<small>{String(index+1).padStart(2,'0')} · {brand} MEN</small><h2>{category.name}</h2><p>{category.description||'ملابس رجالي بمقاسات كبيرة.'}</p><span>تصفح المجموعة <ArrowLeft size={16}/></span></Link>)}</div>{!browsable.length&&<p className="catalog-empty">لا توجد تصنيفات منشورة حاليًا. أضف تصنيفات وموديلات رجالي بمقاسات كبيرة من لوحة الإدارة.</p>}</main>;
}
