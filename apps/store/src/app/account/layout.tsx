import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// Rendered per request so the CSP nonce from the middleware reaches the page's scripts.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'متابعة الطلب',
  description: 'تابع حالة طلب BIGGEST باستخدام رقم الطلب ورقم الهاتف المسجل عند الشراء.',
  robots: { index: false, follow: false },
};

export default function AccountLayout({ children }: { children: ReactNode }) {
  return children;
}
