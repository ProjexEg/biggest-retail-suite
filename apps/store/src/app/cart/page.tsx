import type { Metadata } from 'next';
import { CartPage } from '@/components/pages/cart-page';
// Rendered per request so the CSP nonce from the middleware reaches its scripts; this page is cheap to render.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'حقيبة التسوق', robots: { index: false, follow: false } };
export default function Page() { return <CartPage/>; }
