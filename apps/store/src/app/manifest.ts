import type { MetadataRoute } from 'next';

// The manifest names every icon size a phone or a browser asks for, including a maskable one,
// so the home-screen icon and the tab icon are the brand mark and not a blank square.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'BIGGEST | ملابس رجالي مقاسات كبيرة',
    short_name: 'BIGGEST',
    description: 'ملابس رجالي بمقاسات كبيرة من 3XL إلى 7XL مع توفر واضح لكل مقاس.',
    start_url: '/',
    display: 'standalone',
    background_color: '#f7f5f0',
    theme_color: '#172923',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
