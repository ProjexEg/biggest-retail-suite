import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { getServerStorefront } from '@/lib/store-api';

// Rendered per request so the CSP nonce from the middleware reaches the page's scripts.
export const dynamic = 'force-dynamic';

// The title and description are the office's to write, like every other page's: the account page is still kept out
// of search results, which is a decision about indexing, not about wording.
export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  return {
    title: config.seo?.pages?.account?.title || 'متابعة الطلب',
    description: config.seo?.pages?.account?.description || `تابع حالة طلب ${brand} باستخدام رقم الطلب ورقم الهاتف المسجل عند الشراء.`,
    robots: { index: false, follow: false },
  };
}

export default function AccountLayout({ children }: { children: ReactNode }) {
  return children;
}
