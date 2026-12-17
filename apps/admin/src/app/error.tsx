'use client';
import { useEffect } from 'react';
export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error('Admin route error', error); }, [error]);
  return <main className="admin-content" dir="rtl"><div className="notice error">تعذر فتح الشاشة. إذا كنت تحفظ تعديلًا، تحقق من نتيجته قبل تكراره.</div><button className="primary-action" onClick={() => reset()}>إعادة المحاولة</button></main>;
}
