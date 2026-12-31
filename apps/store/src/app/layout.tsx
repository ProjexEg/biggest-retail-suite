import { after } from 'next/server';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import { StoreProvider } from '@/components/store-provider';
import { StorePixel } from '@/components/store-pixel';
import { StoreInsights } from '@/components/store-insights';
import { StoreShell } from '@/components/store-shell';
import { getServerStorefront, getStoreBaseUrl } from '@/lib/store-api';
import { releaseExpiredReservations } from '@/lib/maintenance';

const HEX = /^#[0-9a-fA-F]{6}$/;
const safeHex = (value: unknown) => typeof value === 'string' && HEX.test(value) ? value : undefined;
function themeCss(theme: Record<string, unknown> | undefined) {
  if (!theme) return '';
  const map: Array<[string, unknown]> = [['--accent', theme.accent], ['--ink', theme.ink], ['--paper', theme.paper], ['--dark', theme.dark], ['--store-accent', theme.accent], ['--store-ink', theme.ink], ['--store-paper', theme.paper], ['--store-deep', theme.dark]];
  const decl = map.flatMap(([k, v]) => { const c = safeHex(v); return c ? [`${k}:${c}`] : []; });
  return decl.length ? `:root{${decl.join(';')}}` : '';
}
const safeVerification = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]{10,100}$/.test(value) ? value : undefined;
const safePixelId = (value: unknown) => { const id = typeof value === 'string' ? value.trim() : ''; return /^\d{15,16}$/.test(id) && !/^0+$/.test(id) ? id : undefined; };

const WEEKDAY_SCHEMA: Record<string, string> = {
  sunday: 'https://schema.org/Sunday', monday: 'https://schema.org/Monday',
  tuesday: 'https://schema.org/Tuesday', wednesday: 'https://schema.org/Wednesday',
  thursday: 'https://schema.org/Thursday', friday: 'https://schema.org/Friday',
  saturday: 'https://schema.org/Saturday',
};

function openingHoursSpecification(hours: Record<string, unknown> | undefined) {
  if (!hours || typeof hours !== 'object') return undefined;
  const entries = Object.entries(hours).flatMap(([day, raw]) => {
    const dayOfWeek = WEEKDAY_SCHEMA[day.toLowerCase()];
    if (!dayOfWeek || typeof raw !== 'string') return [];
    const match = raw.trim().match(/^(\d{2}:\d{2})\s*[-–]\s*(\d{2}:\d{2})$/);
    if (!match) return [];
    const [start, end] = match.slice(1);
    const validTime = (value: string) => { const [h, m] = value.split(':').map(Number); return h >= 0 && h <= 23 && m >= 0 && m <= 59; };
    if (!validTime(start) || !validTime(end) || start >= end) return [];
    return [{ '@type': 'OpeningHoursSpecification', dayOfWeek, opens: start, closes: end }];
  });
  return entries.length ? entries : undefined;
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, colorScheme: 'only light', themeColor: '#f8f7f3' };

export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  const seo = config.seo || {};
  const title = seo.siteTitle || `${brand} | ملابس رجالي بمقاسات كبيرة`;
  const description = seo.description || config.brand?.description || 'تسوق ملابس رجالي بمقاسات كبيرة من BIGGEST. اكتشف الموديلات والمقاسات والألوان والتوفر في الفروع.';
  const candidateImage = seo.ogImageUrl || config.brand?.logoUrl || '';
  const image = candidateImage.startsWith('https://') || (candidateImage.startsWith('/') && !candidateImage.startsWith('//')) ? candidateImage : '/brand/logo-black.png';
  return {
    title: { default: title, template: `%s | ${brand}` },
    description,
    applicationName: brand,
    metadataBase: new URL(getStoreBaseUrl()),
    openGraph: { title, description, type: 'website', locale: 'ar_EG', siteName: brand, url: '/', images: [{ url: image }] },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
    robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1, 'max-video-preview': -1 } },
  };
}
export async function generateViewport(): Promise<Viewport> {
  const { config } = await getServerStorefront();
  return { width: 'device-width', initialScale: 1, themeColor: safeHex(config.theme?.themeColor) || safeHex(config.theme?.dark) || '#111820' };
}
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Every page passes through here, so the expired-checkout sweep runs even on a visit that never opens the shop.
  // It runs after the response is sent: it is housekeeping, and a request that waits for it can never be cached.
  after(() => releaseExpiredReservations());
  const { config, branches, returnsWindowDays } = await getServerStorefront();
  const base = getStoreBaseUrl();
  const brand = config.brand || {};
  const css = themeCss(config.theme as any);
  const pixelId = safePixelId(config.marketing?.metaPixelId);
  const contact = config.contact || {};
  const social = [contact.facebookUrl, contact.instagramUrl, contact.tiktokUrl, contact.youtubeUrl].filter((value: unknown) => typeof value === 'string' && /^https:\/\//i.test(value as string));
  const organization = {
    '@context': 'https://schema.org', '@type': 'Organization', '@id': `${base}/#organization`,
    name: brand.name || 'BIGGEST', url: base,
    ...((brand.logoUrl?.startsWith('https://') || brand.logoUrl?.startsWith('/') && !brand.logoUrl.startsWith('//')) ? { logo: brand.logoUrl.startsWith('https://') ? brand.logoUrl : `${base}${brand.logoUrl}` } : {}),
    ...(brand.description ? { description: brand.description } : {}),
    ...(social.length ? { sameAs: social } : {}),
    ...(contact.phone || contact.email ? { contactPoint: { '@type': 'ContactPoint', contactType: 'customer service', ...(contact.phone ? { telephone: contact.phone } : {}), ...(contact.email ? { email: contact.email } : {}), availableLanguage: ['Arabic'] } } : {}),
    ...(branches.length ? { department: branches.map(branch => ({ '@type': 'ClothingStore', name: branch.name, parentOrganization: { '@id': `${base}/#organization` }, ...(branch.phone ? { telephone: branch.phone } : {}), ...(branch.address ? { address: { '@type': 'PostalAddress', streetAddress: branch.address, addressCountry: 'EG' } } : {}), ...(branch.maps_url && /^https:\/\//i.test(branch.maps_url) ? { hasMap: branch.maps_url } : {}), ...(openingHoursSpecification(branch.opening_hours) ? { openingHoursSpecification: openingHoursSpecification(branch.opening_hours) } : {}) })) } : {}),
  };
  return <html lang="ar" dir="rtl"><head><link rel="preload" href="/fonts/alexandria-arabic.woff2" as="font" type="font/woff2" crossOrigin="anonymous"/><link rel="preload" href="/fonts/alexandria-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous"/><meta name="color-scheme" content="only light"/><link rel="preconnect" href="https://pub-d2261e5d24b44836b200c522409791d7.r2.dev" crossOrigin="anonymous"/>{css && <style dangerouslySetInnerHTML={{ __html: css }}/>}{safeVerification(config.marketing?.googleSiteVerification) && <meta name="google-site-verification" content={safeVerification(config.marketing?.googleSiteVerification)}/>}</head><body>{pixelId && <StorePixel id={pixelId}/>}<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(organization).replace(/</g, '\\u003c') }}/><StoreInsights/><StoreProvider><StoreShell initial={{config,branches,returnsWindowDays}}>{children}</StoreShell></StoreProvider></body></html>;
}
