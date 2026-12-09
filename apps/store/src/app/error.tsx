'use client';
import { useEffect } from 'react';
export default function StoreError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error('Store route error', error); }, [error]);
  return <main className="content-page" dir="rtl"><section className="catalog-empty"><h1>حدث خطأ أثناء تحميل الصفحة</h1><p>لم نفقد بيانات حقيبة التسوق. جرّب إعادة التحميل، وإذا استمرت المشكلة تواصل مع خدمة العملاء.</p><button className="fashion-button dark" onClick={() => reset()}>إعادة المحاولة</button></section></main>;
}
