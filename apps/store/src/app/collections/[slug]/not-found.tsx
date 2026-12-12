import Link from 'next/link';

/**
 * A collection that is not there any more: say so plainly, in the store's own style,
 * and send the customer somewhere that has stock. Never blame the connection for a missing page.
 */
export default function CollectionNotFound() {
  return <main className="content-page not-found-page" dir="rtl">
    <span className="fashion-kicker">404 · COLLECTION NOT FOUND</span>
    <h1>التجميعة دي مش موجودة.</h1>
    <p>الرابط قد يكون قديمًا أو التجميعة اتشالت. كل التجميعات المتاحة قدامك دلوقتي.</p>
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
      <Link className="fashion-button dark" href="/collections">تصفح كل التجميعات</Link>
      <Link className="fashion-button dark" href="/shop">كل المنتجات</Link>
    </div>
  </main>;
}
