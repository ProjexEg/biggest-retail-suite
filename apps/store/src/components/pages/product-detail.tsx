import Link from 'next/link';
import { ArrowLeft, ShieldCheck, Truck } from 'lucide-react';
import { ProductCard } from '@/components/product-card';
import { ProductMedia, ProductBuyBox } from './product-islands';
import type { Product } from '@/lib/catalog';
import { DEFAULT_RETURN_WINDOW_DAYS } from '@/lib/storefront';

// The page around the two islands is plain HTML: the heading, the shipping and returns text, the
// service lines and the related cards are the same for everyone, so they never hydrate. Only the
// gallery and the buy box are client components.
export function ProductDetail({ product, related, live, returnWindowDays }: { product: Product; related: Product[]; live: boolean; returnWindowDays?: number }) {
  // The office's return window, read from the one admin setting and handed down with the page.
  const returnDays = Number.isFinite(Number(returnWindowDays)) ? Number(returnWindowDays) : DEFAULT_RETURN_WINDOW_DAYS;
  return <main className="product-detail-page" dir="rtl">
    <div className="catalog-breadcrumb"><Link href="/">الرئيسية</Link><span>/</span><Link href="/shop">المنتجات</Link><span>/</span><span>{product.name}</span></div>
    {!live && <div className="catalog-notice">تعذر تحديث التوفر من الخادم. أعد المحاولة قبل إتمام الطلب؛ لن يتم تأكيد أي مخزون غير مُتحقق.</div>}
    <div className="product-detail-layout">
      <ProductMedia images={product.images} name={product.name} badge={product.badge} />
      <section className="product-detail-info">
        <span className="fashion-kicker">{product.category} · {product.code}</span>
        <h1>{product.name}</h1>
        <ProductBuyBox product={product} live={live} />
        <div className="product-service-lines"><div><Truck /><span><b>تفاصيل التوصيل</b><small>شحن لكل محافظات مصر خلال 2 إلى 4 أيام عمل، ومصاريف الشحن يتم تحديدها وتأكيدها معك قبل الشحن.</small></span></div><div><ShieldCheck /><span><b>اختر المقاس المناسب</b><small>راجع دليل المقاسات قبل إتمام الطلب.</small></span></div></div>
        <div className="product-extra"><details open><summary>تفاصيل القطعة</summary><p>{product.description}</p><p>رقم الموديل: {product.code}</p></details><details><summary>الشحن والاستبدال</summary><p>الشحن لكل محافظات مصر خلال 2 إلى 4 أيام عمل، ومصاريف الشحن يتم تحديدها وتأكيدها معك قبل الشحن.</p><p>الاستبدال متاح خلال {returnDays} يومًا من الاستلام بشرط أن تكون القطعة بحالتها الأصلية ومعها الفاتورة. الاسترجاع متاح خلال {returnDays} يومًا للقطع غير المستخدمة، ويُرد المبلغ بنفس وسيلة الدفع خلال 5 أيام عمل.</p><p>التفاصيل الكاملة في <Link href="/shipping-returns">صفحة الشحن والاستبدال</Link>.</p></details></div>
      </section>
    </div>
    {related.length > 0 && <section className="related-products"><div className="section-heading-pro"><div><span className="fashion-kicker">YOU MAY ALSO LIKE</span><h2>قطع قد تعجبك</h2></div><Link href="/shop">كل المنتجات <ArrowLeft size={16} /></Link></div><div className="fashion-product-grid">{related.map((p, i) => <ProductCard key={p.id} product={p} index={i} />)}</div></section>}
  </main>;
}
