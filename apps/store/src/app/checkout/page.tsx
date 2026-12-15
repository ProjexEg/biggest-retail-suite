import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { CheckoutPage } from '@/components/pages/checkout-page';
import type { CartLine } from '@/lib/catalog';
export const metadata: Metadata = { title: 'إتمام الطلب', robots: { index: false, follow: false } };
export default async function Page() {
  const raw = (await cookies()).get('biggest_cart_v3')?.value;
  let initialCart: CartLine[] = [];
  if (raw) {
    try { const parsed = JSON.parse(decodeURIComponent(raw)); if (Array.isArray(parsed)) initialCart = parsed; } catch { /* ignore a malformed cookie */ }
  }
  return <CheckoutPage initialCart={initialCart}/>;
}
