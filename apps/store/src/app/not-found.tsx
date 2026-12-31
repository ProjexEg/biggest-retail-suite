import type { Metadata } from 'next';
import Link from 'next/link';
// A page that is not there used to answer with the home page's title, so a shared dead link read as the shop itself.
export const metadata: Metadata = { title: 'الصفحة غير موجودة', robots: { index: false, follow: false } };
export default function NotFound(){return <main className="content-page not-found-page" dir="rtl"><span className="fashion-kicker">404 · PAGE NOT FOUND</span><h1>الصفحة مش موجودة.</h1><p>قد يكون الرابط اتغير أو القطعة لم تعد متاحة.</p><Link className="fashion-button dark" href="/shop">اكتشف المنتجات</Link></main>}
