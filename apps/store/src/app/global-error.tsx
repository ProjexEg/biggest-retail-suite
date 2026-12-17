'use client';
import { useEffect } from 'react';
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error('[store] layout render failed',error); }, [error]);
  return <html lang="ar" dir="rtl"><body style={{fontFamily:'Arial,sans-serif',padding:'48px 20px',textAlign:'center'}}><h1>تعذر فتح المتجر</h1><p>حدث خطأ غير متوقع. يمكنك المحاولة مرة أخرى.</p><button onClick={() => reset()}>إعادة المحاولة</button></body></html>;
}
