'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useStore } from '@/components/store-provider';
import { useCatalog } from '@/lib/use-catalog';
import { ProductCard } from '@/components/product-card';
import { mergeWishlist } from '@/lib/wishlist';
// Rendered per request so the CSP nonce from the middleware reaches its scripts; this page is cheap to render.
export const dynamic = 'force-dynamic';
export default function WishlistPage() {
  const { wishlist, savedProducts, hydrated, rememberProducts, forgetWishlist } = useStore(); const { products } = useCatalog();
  // Every id is asked for once per visit: an id with no snapshot behind it has nothing to draw, and asking again on
  // every render would be a request loop rather than a repair.
  const asked = useRef<Set<string>>(new Set());
  const [gone, setGone] = useState(0);
  // The list is drawn from the browser's own storage, so it needs no waiting at all. If hydration has not answered
  // within a moment the page stops saying «جارٍ التحميل…» and shows the empty state, which is true enough and, more
  // importantly, is not a screen that never finishes.
  const [patience, setPatience] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setPatience(true), 2500); return () => window.clearTimeout(t); }, []);
  const ready = hydrated || patience;
  // The saved pieces come from the browser's own snapshots; the catalogue page only fills in what it happens to carry.
  const { products: saved, missing } = mergeWishlist(wishlist, savedProducts, products);
  // A piece saved before the shop kept snapshots (or saved on another device's copy) has an id and nothing to draw. The
  // shop answers one piece by id, so it is asked for; only an id the shop says it does not have leaves the list. That is
  // what keeps the heart's count and this page describing the same list: a count of one over an empty page was a
  // customer told to look again at a piece that was never going to appear.
  useEffect(() => {
    if (!ready) return;
    const wanted = wishlist.filter(id => !saved.some(piece => piece.id === id) && !asked.current.has(id)).slice(0, 20);
    if (!wanted.length) return;
    for (const id of wanted) asked.current.add(id);
    // The answer is applied whenever it arrives: the effect re-runs on every render (the context hands out new
    // callbacks), and a "cancelled on cleanup" flag turned that into every answer being thrown away.
    void (async () => {
      try {
        // Through this shop's own origin: the piece is looked up on the server, because the public API does not open a
        // cross-origin read and the pages that carry products never needed it to.
        const response = await fetch('/api/wishlist-products', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: wanted }), signal: AbortSignal.timeout(12000) });
        if (!response.ok) return;
        const body = await response.json().catch(() => null);
        if (!body) return;
        if (Array.isArray(body.products) && body.products.length) rememberProducts(body.products);
        if (Array.isArray(body.missing) && body.missing.length) { forgetWishlist(body.missing); setGone(n => n + body.missing.length); }
      } catch { /* a shop that cannot be reached keeps the piece saved: nothing is dropped on a failed look */ }
    })();
  }, [ready, wishlist, saved, rememberProducts, forgetWishlist]);
  return <main className="content-page" dir="rtl"><div className="content-title"><span className="fashion-kicker">YOUR WISHLIST</span><h1>قائمة المفضلة</h1><p>كل القطع التي حفظتها لتعود إليها لاحقًا.</p></div>{!ready ? <div className="content-loading">جارٍ التحميل…</div> : saved.length ? <div className="fashion-product-grid">{saved.map((p,i)=><ProductCard key={p.id} product={p} index={i}/>)}</div> : <div className="cart-empty-large"><h2>لم تحفظ أي قطعة بعد</h2><p>استخدم علامة القلب لحفظ المنتجات التي تعجبك.</p><Link href="/shop" className="fashion-button dark">اكتشف المنتجات</Link></div>}{gone > 0 && <div className="catalog-notice" role="status">فيه {gone} قطعة كانت محفوظة من نسخة قديمة من المتجر ومابقاش لها وجود — اتشالت من القائمة.</div>}{missing > 0 && <div className="catalog-notice" role="status">فيه {missing} قطعة محفوظة مش ظاهرة هنا دلوقتي — <Link href="/shop">شوفها في كل المنتجات</Link>.</div>}</main>;
}
