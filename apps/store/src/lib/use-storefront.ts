'use client';
import { useEffect, useState } from 'react';
import type { StoreBranch, StorefrontConfig } from './storefront';

type InitialStorefront = { config?: StorefrontConfig; branches?: StoreBranch[] };
export function useStorefront(initial?: InitialStorefront) {
  const [config, setConfig] = useState<StorefrontConfig>(initial?.config || {});
  const [branches, setBranches] = useState<StoreBranch[]>(initial?.branches || []);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState('');
  useEffect(() => {
    const base = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');
    if (!base) { setLoading(false); if (!initial) setError('إعداد الاتصال بالمتجر غير مكتمل.'); return; }
    const controller = new AbortController();
    fetch(`${base}/v1/storefront/public`, { signal: controller.signal, headers: { accept: 'application/json' } })
      .then(async response => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.message || body.error || `تعذر تحميل بيانات البراند (${response.status})`);
        setConfig(body.config || {}); setBranches(Array.isArray(body.branches) ? body.branches : []); setError('');
      })
      .catch(reason => { if (reason?.name !== 'AbortError' && !initial) setError(reason instanceof Error ? reason.message : 'تعذر تحميل إعدادات المتجر.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [initial]);
  return { config, branches, loading, error };
}
