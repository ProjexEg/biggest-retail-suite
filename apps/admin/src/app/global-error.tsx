'use client';
import { useEffect } from 'react';
export default function AdminGlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error('[admin] layout render failed', error); }, [error]);
  return <html lang="ar" dir="rtl"><body style={{fontFamily:'Arial,sans-serif',padding:'48px 20px',textAlign:'center'}}><h1>تعذر فتح لوحة الإدارة</h1><p>أعد فتح اللوحة. لو كنت بتحفظ تعديلًا، تأكد من نتيجته قبل تسجيله مرة أخرى.</p><button type="button" onClick={reset}>إعادة المحاولة</button></body></html>;
}
