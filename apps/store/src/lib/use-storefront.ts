'use client';
import { useEffect, useState } from 'react';
import type { StoreBranch, StorefrontConfig } from './storefront';
import { setCurrency } from './catalog';

type InitialStorefront = { config?: StorefrontConfig; branches?: StoreBranch[] };

// The header, the footer and the page each ask for the storefront settings. They used to ask separately: a cold home
// page made the same request three times, and each one is a round trip to the Worker before anything can render. One
// module-level cache with a shared in-flight promise means the first caller pays for it and the rest wait on the same
// answer. Fifteen seconds matches the revalidate the server side already uses, so the client cannot show settings the
// server has already decided are stale.
const TTL_MS = 15_000;
let cached: { at: number; config: StorefrontConfig; branches: StoreBranch[] } | null = null;
let inflight: Promise<{ config: StorefrontConfig; branches: StoreBranch[] }> | null = null;

function loadStorefront(base: string): Promise<{ config: StorefrontConfig; branches: StoreBranch[] }> {
  if (cached && Date.now() - cached.at < TTL_MS) return Promise.resolve({ config: cached.config, branches: cached.branches });
  if (inflight) return inflight;
  inflight = fetch(`${base}/v1/storefront/public`, { headers: { accept: 'application/json' } })
    .then(async response => {
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || body.error || `تعذر تحميل بيانات البراند (${response.status})`);
      const data = { config: (body.config || {}) as StorefrontConfig, branches: (Array.isArray(body.branches) ? body.branches : []) as StoreBranch[] };
      cached = { at: Date.now(), ...data };
      return data;
    })
    .finally(() => { inflight = null; });
  return inflight;
}

export function useStorefront(initial?: InitialStorefront) {
  const [config, setConfig] = useState<StorefrontConfig>(initial?.config || {});
  const [branches, setBranches] = useState<StoreBranch[]>(initial?.branches || []);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState('');
  // Depend on whether a server-rendered seed was handed in, not on the object itself: a fresh object literal on every
  // render re-ran this effect and fired the request again.
  const seeded = Boolean(initial);
  // The office's currency reaches every price formatter the moment the settings arrive.
  useEffect(() => { setCurrency(config.brand?.currency); }, [config.brand?.currency]);
  useEffect(() => {
    const base = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');
    if (!base) { setLoading(false); if (!seeded) setError('إعداد الاتصال بالمتجر غير مكتمل.'); return; }
    // A page that was rendered on the server already holds the settings this request would fetch, so the browser does
    // not ask again for an answer it was just given: the seed fills the same cache the other callers share, and it
    // expires on the same fifteen seconds the server side uses.
    if (seeded && initial && !cached) {
      cached = { at: Date.now(), config: initial.config || {}, branches: initial.branches || [] };
      setLoading(false);
      return;
    }
    let alive = true;
    loadStorefront(base)
      .then(data => { if (!alive) return; setConfig(data.config); setBranches(data.branches); setError(''); })
      .catch(reason => { if (alive && !seeded) setError(reason instanceof Error ? reason.message : 'تعذر تحميل إعدادات المتجر.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [seeded]);
  return { config, branches, loading, error };
}
