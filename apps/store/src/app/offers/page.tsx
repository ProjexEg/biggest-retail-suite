import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Tag } from 'lucide-react';
import { ProductCard } from '@/components/product-card';
import { EmptyState } from '@/components/empty-state';
import { getServerStoreData, getServerStorefront } from '@/lib/store-api';
import { discountPercent, formatNumber, savingMinor } from '@/lib/catalog';
import styles from '@/components/offers.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  return {
    title: 'العروض والتخفيضات',
    description: `القطع اللي عليها خصم دلوقتي من ${brand}: السعر قبل الخصم وبعده، ونسبة الخصم على كل قطعة.`,
    alternates: { canonical: '/offers' },
  };
}

/**
 * Every piece the shop has discounted, in one place. A product is on offer when its price is lower than the price it
 * is compared against, and nothing else puts it here: the same two numbers the card prints decide the listing, so the
 * page can never show a discount the shop is not giving.
 */
export default async function OffersPage() {
  // The middleware mints a fresh CSP nonce per document, so the document is rendered per request and only the data
  // fetch is cached. A discount the office sets is on this page within the catalogue's own revalidation window.
  await connection();
  // The API answers sixty pieces at most in one page. A shop with more discounted pieces than that used to show sixty
  // and say «كل القطع» anyway: the page has to say how many it is not showing, and where the rest is.
  const { products, live, total } = await getServerStoreData({ page: 1, size: 60 }, { offers: true });
  const offers = products
    .map(product => ({ product, off: discountPercent(product.priceMinor, product.compareAtMinor), saving: savingMinor(product.priceMinor, product.compareAtMinor) }))
    .filter(item => item.off > 0)
    .sort((a, b) => b.off - a.off || b.saving - a.saving || a.product.name.localeCompare(b.product.name, 'ar'));
  const top = offers[0]?.off || 0;
  const moreOffers = Math.max(0, Number(total || 0) - offers.length);
  return <main className="catalog-page" dir="rtl">
    <div className="catalog-breadcrumb"><Link href="/">الرئيسية</Link><span>/</span><span>العروض والتخفيضات</span></div>
    <div className="content-title">
      <span className="fashion-kicker">OFFERS &amp; DISCOUNTS</span>
      <h1>العروض والتخفيضات</h1>
      <p>القطع اللي عليها خصم دلوقتي، بالسعر قبل الخصم وبعده. الخصم بيتحدد من إدارة المتجر ويظهر هنا وفي الفاتورة بالظبط.</p>
    </div>
    {!live && <div className="catalog-notice">تعذر تحميل العروض من الخادم دلوقتي. حدّث الصفحة بعد قليل.</div>}
    {moreOffers > 0 && <div className="catalog-notice" role="status">
      بيتعرض {formatNumber(offers.length)} من {formatNumber(Number(total))} قطعة عليها خصم — <Link href="/shop">شوف الباقي في كل المنتجات</Link>.
    </div>}
    {offers.length > 0 && <div className={styles.hero}>
      <b>{formatNumber(offers.length)} قطعة عليها خصم</b>
      <span>أكبر خصم دلوقتي {formatNumber(top)}%</span>
      <span>الخصم محسوب على السعر اللي كان قبل التخفيض</span>
    </div>}
    {offers.length > 0
      ? <div className="fashion-product-grid">{offers.map(({ product }, index) => <ProductCard key={product.id} product={product} index={index} />)}</div>
      : live && <EmptyState icon={<Tag size={26} />} title="مفيش عروض شغالة دلوقتي" description="مفيش قطع عليها خصم في الوقت الحالي. تصفح كل المنتجات، أو ارجع لنا قريبًا بعد نزول العروض الجديدة." action={<Link className="fashion-button dark" href="/shop">تصفح كل المنتجات</Link>} />}
  </main>;
}
