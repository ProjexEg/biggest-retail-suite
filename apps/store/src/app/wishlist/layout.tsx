import type { Metadata } from 'next';

// Rendered per request so the CSP nonce from the middleware reaches the page's scripts.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'المفضلة',
  description: 'قائمة المنتجات التي حفظتها في المفضلة.',
  robots: { index: false, follow: false },
};

export default function WishlistLayout({ children }: { children: React.ReactNode }) {
  return children;
}
