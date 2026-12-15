'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Heart, Minus, Plus, ShieldCheck, Truck } from 'lucide-react';
import { useCatalog } from '@/lib/use-catalog';
import { money } from '@/lib/catalog';
import { useStore } from '@/components/store-provider';
import { ProductCard } from '@/components/product-card';
import type { Product } from '@/lib/catalog';

export function ProductDetail({ slug, initialProduct, initialCatalog }: { slug: string; initialProduct?: Product; initialCatalog?: { products: Product[]; categories: import('@/lib/catalog').StoreCategory[]; live: boolean } }) {
  const { products, live, loading } = useCatalog(initialCatalog);
  const product = products.find(p => p.slug === slug || p.id === slug || p.code === slug) || initialProduct;
  const [variantId, setVariantId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [imageIndex, setImageIndex] = useState(0);
  const [notice, setNotice] = useState('');
  const { addToCart, wishlist, toggleWishlist } = useStore();
  const variants = product?.variants || [];
  const selected = variants.find(v => v.id === variantId) || variants.find(v => (v.available ?? 0) > 0) || variants[0];
  const colors = useMemo(() => Array.from(new Set(variants.map(v => v.color))), [variants]);
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('variant');
    const exact = requested ? variants.find(variant => variant.id === requested) : undefined;
    if (exact) { setVariantId(exact.id); return; }
    if (selected && !variantId) setVariantId(selected.id);
  }, [product?.id, variants, selected, variantId]);
  function selectVariant(id: string) {
    setVariantId(id); setQuantity(1);
    const url = new URL(window.location.href); url.searchParams.set('variant', id);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }
  if (loading && !product) return <main className="content-page"><div className="content-loading">جارٍ تحميل تفاصيل القطعة…</div></main>;
  if (!product) return <main className="content-page"><div className="catalog-empty"><h1>المنتج غير موجود</h1><p>قد يكون المنتج نفد أو تغير رابطه.</p><Link className="fashion-button dark" href="/shop">العودة للتسوق <ArrowLeft size={16}/></Link></div></main>;
  const saved = wishlist.includes(product.id);
  const availableColors = colors.filter(color => variants.some(v => v.color === color));
  const currentColor = selected?.color || availableColors[0];
  const sizes = variants.filter(v => !currentColor || v.color === currentColor);
  const related = products.filter(p => p.id !== product.id && p.category === product.category).slice(0, 4);
  function chooseColor(color: string) {
    // Keep the size the customer already picked: each size can carry its own price, so jumping to another
    // size when the colour changes would show a price for a piece they did not choose.
    const inStock = (v: any) => v.available === undefined || v.available > 0;
    const match = variants.find(v => v.color === color && v.size === selected?.size && inStock(v))
      || variants.find(v => v.color === color && v.size === selected?.size)
      || variants.find(v => v.color === color && inStock(v))
      || variants.find(v => v.color === color);
    if (match) selectVariant(match.id);
  }
  function handleAdd() { if (!product) return; if (!selected) { setNotice('هذا المنتج لا يحتوي على مقاسات متاحة للشراء.'); return; } const result = addToCart(product, selected, quantity); setNotice(result.ok ? 'تمت إضافة القطعة إلى الحقيبة.' : result.message || 'تعذر إضافة القطعة.'); }
  return <main className="product-detail-page" dir="rtl">
    <div className="catalog-breadcrumb"><Link href="/">الرئيسية</Link><span>/</span><Link href="/shop">المنتجات</Link><span>/</span><span>{product.name}</span></div>
    {!live && <div className="catalog-notice">تعذر تحديث التوفر من الخادم. أعد المحاولة قبل إتمام الطلب؛ لن يتم تأكيد أي مخزون غير متحقق.</div>}
    <div className="product-detail-layout"><div className="product-detail-gallery"><div className="product-thumbs">{product.images.map((src,i)=><button key={src} className={imageIndex===i?'active':''} onClick={()=>setImageIndex(i)}><img src={src} alt={`${product.name} ${i+1}`}/></button>)}</div><div className="product-main-image"><img src={product.images[imageIndex] || product.images[0]} alt={product.name}/><span>{product.badge || 'BIGGEST COLLECTION'}</span></div></div>
      <section className="product-detail-info"><span className="fashion-kicker">{product.category} · {product.code}</span><h1>{product.name}</h1><div className="detail-price"><b>{money(selected?.priceMinor ?? product.priceMinor)}</b>{product.compareAtMinor && <del>{money(product.compareAtMinor)}</del>}</div><p className="detail-description">{product.description || 'قطعة مختارة بعناية لتكون جزءًا من إطلالتك اليومية.'}</p>
        <div className="detail-option-head"><b>اللون</b><span>{currentColor}</span></div><div className="detail-colors">{availableColors.map(color => <button key={color} onClick={() => chooseColor(color)} className={currentColor===color?'active':''}>{color}</button>)}</div>
        <div className="detail-option-head"><b>المقاس</b><Link href="/size-guide">دليل المقاسات</Link></div><div className="detail-sizes">{sizes.map(v => <button key={v.id} onClick={() => selectVariant(v.id)} className={`${selected?.id===v.id?'active':''} ${(live && (v.available||0)<=0)?'out':''}`} disabled={live && (v.available||0)<=0}>{v.size}</button>)}</div>
        <div className="detail-stock">{selected ? live ? (selected.available ? `متاح · ${selected.available} قطعة` : 'غير متوفر') : 'تظهر الكمية الفعلية بعد ربط المخزون' : 'غير متاح حاليًا'}</div>
        <div className="detail-buy-row"><div className="detail-quantity"><button onClick={()=>setQuantity(q=>Math.max(1,q-1))}><Minus size={15}/></button><b>{quantity}</b><button onClick={()=>setQuantity(q=>Math.min(selected?.available ?? 10,q+1))} disabled={selected?.available!==undefined && quantity>=selected.available}><Plus size={15}/></button></div><button className="fashion-button dark" onClick={handleAdd} disabled={!selected || (live && (selected.available||0)<=0)}>أضف إلى الحقيبة <ArrowLeft size={16}/></button><button className={`detail-save ${saved?'active':''}`} onClick={()=>toggleWishlist(product.id)} aria-label="المفضلة"><Heart fill={saved?'currentColor':'none'}/></button></div>
        {notice && <div className="detail-notice">{notice}</div>}
        <div className="product-service-lines"><div><Truck/><span><b>تفاصيل التوصيل</b><small>شحن لكل محافظات مصر خلال 2 إلى 4 أيام عمل، ومصاريف الشحن يتم تحديدها وتأكيدها معك قبل الشحن.</small></span></div><div><ShieldCheck/><span><b>اختر المقاس المناسب</b><small>راجع دليل المقاسات قبل إتمام الطلب.</small></span></div></div>
        <div className="product-extra"><details open><summary>تفاصيل القطعة</summary><p>{product.description}</p><p>رقم الموديل: {product.code}</p></details><details><summary>الشحن والاستبدال</summary><p>الشحن لكل محافظات مصر خلال 2 إلى 4 أيام عمل، ومصاريف الشحن يتم تحديدها وتأكيدها معك قبل الشحن.</p><p>الاستبدال متاح خلال 14 يومًا من الاستلام بشرط أن تكون القطعة بحالتها الأصلية ومعها الفاتورة. الاسترجاع متاح خلال 14 يومًا للقطع غير المستخدمة، ويُرد المبلغ بنفس وسيلة الدفع خلال 5 أيام عمل.</p><p>التفاصيل الكاملة في <Link href="/shipping-returns">صفحة الشحن والاستبدال</Link>.</p></details></div>
      </section></div>
    {related.length>0 && <section className="related-products"><div className="section-heading-pro"><div><span className="fashion-kicker">YOU MAY ALSO LIKE</span><h2>قطع قد تعجبك</h2></div><Link href="/shop">كل المنتجات <ArrowLeft size={16}/></Link></div><div className="fashion-product-grid">{related.map((p,i)=><ProductCard key={p.id} product={p} index={i}/>)}</div></section>}
  </main>;
}
