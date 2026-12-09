import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'متابعة الطلب',
  description: 'تابع حالة طلب BIGGEST باستخدام رقم الطلب ورقم الهاتف المسجل عند الشراء.',
  robots: { index: false, follow: false },
};

export default function AccountLayout({ children }: { children: ReactNode }) {
  return children;
}
