import type { MetadataRoute } from 'next';
import { getServerStorefront } from '@/lib/store-api';

const HEX = /^#[0-9a-fA-F]{6}$/;
const safeHex = (value: unknown, fallback: string) => typeof value === 'string' && HEX.test(value) ? value : fallback;

// The manifest names every icon size a phone or a browser asks for, including a maskable one,
// so the home-screen icon and the tab icon are the brand mark and not a blank square.
// Its name and colours are the shop's own settings: a copy of them here meant a renamed shop still installed
// itself as BIGGEST with the colours of an older theme.
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  let name = 'BIGGEST | ملابس رجالي مقاسات كبيرة';
  let shortName = 'BIGGEST';
  let description = 'ملابس رجالي بمقاسات كبيرة من 3XL إلى 7XL مع توفر واضح لكل مقاس.';
  let background = '#f7f5f0';
  let theme = '#172923';
  try {
    const { config } = await getServerStorefront();
    const brand = config.brand || {};
    const brandName = String(brand.name || '').trim();
    if (brandName) {
      name = brandName;
      shortName = brandName.slice(0, 12);
    }
    description = String(config.seo?.description || brand.description || description);
    background = safeHex(config.theme?.paper, background);
    theme = safeHex(config.theme?.ink, theme);
  } catch {
    /* the settings were not reachable while this was generated: the defaults are what the shop shipped with */
  }
  return {
    name,
    short_name: shortName,
    description,
    start_url: '/',
    display: 'standalone',
    background_color: background,
    theme_color: theme,
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
