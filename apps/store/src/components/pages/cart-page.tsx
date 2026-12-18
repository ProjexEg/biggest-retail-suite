'use client';
import Link from 'next/link';
import { useState } from 'react';
import { ArrowLeft, Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { money } from '@/lib/catalog';
import { useStore } from '@/components/store-provider';

/**
 * The bag lives in the browser, so the page cannot know its lines until it hydrates. It used to show one
 * centred line in that gap and then push the whole page down when the real bag arrived (measured 0.176 CLS
 * on a throttled phone). The placeholder now holds the shape and height of the real page instead, so the
 * footer never jumps and the content lands where it was reserved.
 */
function CartSkeleton() {
  return <div className="cart-page-grid cart-skeleton" aria-busy="true" aria-hidden="true">
    <section className="cart-table">
      {[0, 1].map((i) => <article className="cart-row" key={i}>
        <span className="cart-product-cell"><span className="sk sk-thumb" /><span className="sk-lines"><span className="sk sk-line" /><span className="sk sk-line short" /></span></span>
        <span className="sk sk-line short" /><span className="sk sk-line short" /><span className="sk sk-line short" />
      </article>)}
    </section>
    <aside className="cart-summary cart-skeleton-summary">
      <span className="sk sk-line" /><span className="sk sk-line short" /><span className="sk sk-line short" />
      <span className="sk sk-total" /><span className="sk sk-button" />
    </aside>
  </div>;
}

export function CartPage() {
  const { cart, cartTotal, removeFromCart, setQuantity, hydrated } = useStore();
  const [notice, setNotice] = useState('');
  const changeQuantity = (variantId: string, quantity: number) => {
    const result = setQuantity(variantId, quantity);
    setNotice(result.ok ? '' : result.message || '');
  };
  if (!hydrated) return <main className="content-page cart-page" dir="rtl"><div className="catalog-breadcrumb"><Link href="/">الرئيسية</Link><span>/</span><span>حقيبة التسوق</span></div><div className="content-title"><span className="fashion-kicker">YOUR SELECTION</span><h1>حقيبة التسوق</h1><p>راجع اختياراتك قبل الانتقال إلى بيانات التوصيل.</p></div><CartSkeleton /><span className="cart-loading-note">جارٍ تجهيز حقيبتك…</span></main>;
  return <main className="content-page cart-page" dir="rtl"><div className="catalog-breadcrumb"><Link href="/">الرئيسية</Link><span>/</span><span>حقيبة التسوق</span></div><div className="content-title"><span className="fashion-kicker">YOUR SELECTION</span><h1>حقيبة التسوق</h1><p>راجع اختياراتك قبل الانتقال إلى بيانات التوصيل.</p></div>
    {!cart.length ? <div className="cart-empty-large"><div className="cart-empty-icon"><ShoppingBag size={32} /></div><h2>حقيبتك فارغة حاليًا</h2><p>ابدأ باكتشاف المجموعة واختر القطع المناسبة لك.</p><Link href="/shop" className="fashion-button dark">ابدأ التسوق <ArrowLeft size={16}/></Link></div> : <div className="cart-page-grid">{notice && <div className="inline-error" role="alert">{notice}</div>}<section className="cart-table"><div className="cart-table-head"><span>القطعة</span><span>السعر</span><span>الكمية</span><span>الإجمالي</span></div>{cart.map(line => <article className="cart-row" key={line.variant.id}><Link href={`/products/${encodeURIComponent(line.product.slug)}`} className="cart-product-cell"><img src={line.product.images[0]} alt={line.product.name}/><span><b>{line.product.name}</b><small>{line.variant.color} · {line.variant.size}</small><small>{line.product.code}</small></span></Link><b>{money(line.variant.priceMinor ?? line.product.priceMinor)}</b><div className="cart-qty"><button onClick={()=>changeQuantity(line.variant.id,line.quantity-1)} disabled={line.quantity<=1} aria-label={line.quantity<=1?'أقل كمية هي ١ — استخدم زر الحذف':'تقليل الكمية'} title={line.quantity<=1?'أقل كمية هي ١ — استخدم زر الحذف':'تقليل الكمية'}><Minus size={14}/></button><span>{line.quantity}</span><button onClick={()=>changeQuantity(line.variant.id,line.quantity+1)} disabled={line.variant.available!==undefined && line.quantity>=line.variant.available} aria-label="زيادة الكمية" title="زيادة الكمية"><Plus size={14}/></button></div><div className="cart-line-total"><b>{money((line.variant.priceMinor ?? line.product.priceMinor)*line.quantity)}</b><button onClick={()=>removeFromCart(line.variant.id)} aria-label="حذف"><Trash2 size={15}/></button></div></article>)}</section><aside className="cart-summary"><h2>ملخص الطلب</h2><div><span>إجمالي المنتجات</span><b>{money(cartTotal)}</b></div><div><span>الشحن</span><small>يُحدد ويُبلَّغ به قبل الشحن</small></div><hr/><div className="cart-grand-total"><span>الإجمالي قبل الشحن</span><b>{money(cartTotal)}</b></div><Link href="/checkout" className="fashion-button dark">متابعة لإتمام الطلب <ArrowLeft size={16}/></Link><Link href="/shop" className="cart-continue">متابعة التسوق</Link><small>لا يتم خصم أي مبلغ عند إرسال الطلب. سيتم التواصل لتأكيد التفاصيل وطريقة الدفع.</small></aside></div>}
  </main>;
}
