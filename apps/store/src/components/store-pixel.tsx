'use client';
import { useEffect } from 'react';

type Pixel = ((...args: unknown[]) => void) & { callMethod?: (...args: unknown[]) => void; queue: unknown[][]; push?: Pixel; loaded?: boolean; version?: string };
export function StorePixel({ id }: { id: string }) {
  useEffect(() => {
    const host = window as Window & { fbq?: Pixel; _fbq?: Pixel };
    if (!/^\d{15,16}$/.test(id) || host.fbq) return;
    // The visit beacon already stands down for a browser that asks not to be tracked. The pixel is a third party, so it
    // follows the same answer instead of loading anyway.
    const navigatorWithGpc = navigator as Navigator & { globalPrivacyControl?: boolean };
    if (navigatorWithGpc.globalPrivacyControl === true || navigator.doNotTrack === '1' || (window as Window & { doNotTrack?: string }).doNotTrack === '1') return;
    const pixel = ((...args: unknown[]) => {
      if (pixel.callMethod) pixel.callMethod(...args); else pixel.queue.push(args);
    }) as Pixel;
    pixel.push = pixel; pixel.queue = []; pixel.loaded = true; pixel.version = '2.0';
    host.fbq = pixel; if (!host._fbq) host._fbq = pixel;
    // In a nonce-protected document this runs inside a trusted Next.js chunk rather than adding a
    // parser-inserted inline script that cannot carry the request nonce on prerendered pages.
    const script = document.createElement('script');
    script.src = 'https://connect.facebook.net/en_US/fbevents.js'; script.async = true;
    document.head.append(script);
    pixel('init',id);pixel('track','PageView');
  },[id]);
  return null;
}
