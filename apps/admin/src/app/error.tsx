'use client';
import { useEffect } from 'react';
export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error('Admin route error', error); }, [error]);
  return <main className="admin-content" dir="rtl"><div className="notice error">حدث خطأ غير متوقع في لوحة الإدارة. لم يتم اعتماد أي عملية لم تظهر رسالة نجاحها.</div><button className="primary-action" onClick={() => reset()}>إعادة المحاولة</button></main>;
}
