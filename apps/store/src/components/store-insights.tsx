'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { getPublicApiBase } from '@/lib/store-env';

const VISITOR = 'biggest.insights.visitor.v1';
const VISIT = 'biggest.insights.visit.v1';
const PUBLIC_PATHS = new Set(['/', '/shop', '/search', '/collections', '/new-arrivals', '/branches', '/size-guide', '/shipping-returns', '/about', '/contact', '/cart', '/checkout', '/account', '/wishlist']);
const DAY = 86_400_000;
const INACTIVITY = 30 * 60_000;
let lastPage: string | undefined;

function record(path: string, product?: string) {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  const base = getPublicApiBase();
  if (!base || nav.globalPrivacyControl || nav.doNotTrack === '1' || lastPage === path) return;
  lastPage = path;
  try {
    const now = Date.now();
    let visitor = JSON.parse(localStorage.getItem(VISITOR) || 'null');
    if (!visitor?.id || now >= visitor.until) {
      visitor = { id: crypto.randomUUID(), until: now + DAY * 30 };
      localStorage.setItem(VISITOR, JSON.stringify(visitor));
    }
    let visit = JSON.parse(sessionStorage.getItem(VISIT) || 'null');
    if (!visit?.id || visit.visitor !== visitor.id || now - visit.seen >= INACTIVITY) {
      visit = { id: crypto.randomUUID(), visitor: visitor.id, entry: path };
    }
    visit.seen = now;
    sessionStorage.setItem(VISIT, JSON.stringify(visit));
    const body = JSON.stringify({ id: crypto.randomUUID(), visitor: visitor.id, visit: visit.id, entry: visit.entry, path, product });
    // No credentials, cookies, referrer, preflight, retries, or dependency on a response.
    void fetch(`${base}/v1/store/insights`, { method: 'POST', mode: 'no-cors', body, credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true }).catch(() => {});
  } catch { /* Browser storage or analytics is unavailable; leave shopping untouched. */ }
}

export function StoreInsights() {
  const pathname = usePathname();
  useEffect(() => {
    if (!pathname) return;
    try {
      const path = decodeURIComponent(pathname).replace(/\/+$/, '') || '/';
      if (PUBLIC_PATHS.has(path) || /^\/collections\/[\p{L}\p{M}\p{N}_-]{1,160}$/u.test(path)) record(path);
    } catch { /* Invalid path; nothing to record. */ }
  }, [pathname]);
  return null;
}

// Mounted only by a real, rendered product page. Aliases use the same product and path.
export function ProductInsight({ id, slug }: { id: string; slug: string }) {
  useEffect(() => { if (/^[\p{L}\p{M}\p{N}_-]{1,160}$/u.test(slug)) record(`/products/${slug}`, id); }, [id, slug]);
  return null;
}
