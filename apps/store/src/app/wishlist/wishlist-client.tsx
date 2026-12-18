'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useStore } from '@/components/store-provider';
import { useCatalog } from '@/lib/use-catalog';
import { ProductCard } from '@/components/product-card';
// Rendered per request so the CSP nonce from the middleware reaches its scripts; this page is cheap to render.
export const dynamic = 'force-dynamic';
export default function WishlistPage() {
  const { wishlist, hydrated } = useStore(); const { products } = useCatalog();
  // The list is drawn from the browser's own storage, so it needs no waiting at all. If hydration has not answered
  // within a moment the page stops saying «جارٍ التحميل…» and shows the empty state, which is true enough and, more
  // importantly, is not a screen that never finishes.
  const [patience, setPatience] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setPatience(true), 2500); return () => window.clearTimeout(t); }, []);
  const ready = hydrated || patience;
  const saved = products.filter(p => wishlist.includes(p.id));
  return <main className="content-page" dir="rtl"><div className="content-title"><span className="fashion-kicker">YOUR WISHLIST</span><h1>قائمة المفضلة</h1><p>كل القطع التي حفظتها لتعود إليها لاحقًا.</p></div>{!ready ? <div className="content-loading">جارٍ التحميل…</div> : saved.length ? <div className="fashion-product-grid">{saved.map((p,i)=><ProductCard key={p.id} product={p} index={i}/>)}</div> : <div className="cart-empty-large"><h2>لم تحفظ أي قطعة بعد</h2><p>استخدم علامة القلب لحفظ المنتجات التي تعجبك.</p><Link href="/shop" className="fashion-button dark">اكتشف المنتجات</Link></div>}</main>;
}
