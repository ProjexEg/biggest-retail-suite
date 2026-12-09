import type { Metadata } from 'next';
import { CheckoutPage } from '@/components/pages/checkout-page';
export const metadata: Metadata = { title: 'إتمام الطلب', robots: { index: false, follow: false } };
export default function Page() { return <CheckoutPage/>; }
