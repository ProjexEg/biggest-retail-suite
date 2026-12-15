import './globals.css';
import RegisterSW from './register-sw';
import type { Metadata, Viewport } from 'next';
export const metadata: Metadata = {
  title: 'BIGGEST | إدارة الفروع والمخازن',
  description: 'مركز إدارة BIGGEST للمنتجات والمخزون والفروع والمبيعات.',
  applicationName: 'BIGGEST Control Center',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, colorScheme: 'only light', themeColor: '#f4f5f2' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="ar" dir="rtl"><head><link rel="preload" href="/fonts/alexandria-arabic.woff2" as="font" type="font/woff2" crossOrigin="anonymous"/><link rel="preload" href="/fonts/alexandria-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous"/><link rel="preload" href="/fonts/dmsans-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous"/></head><body><RegisterSW />{children}</body></html>;
}
