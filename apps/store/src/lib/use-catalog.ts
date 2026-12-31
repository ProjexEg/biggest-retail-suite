'use client';
import { useEffect, useState } from 'react';
import { normalizeCategories, normalizeProducts, Product, StoreCategory } from './catalog';
import { getPublicApiBase } from './store-env';

type InitialCatalog = { products?: Product[]; categories?: StoreCategory[]; live?: boolean; total?: number; pages?: number; sizes?: string[]; colors?: string[] };
// The filters travel to the API so the whole catalogue is searched, not the page already in the browser. An empty
// object is the unfiltered catalogue and keeps the plain page/size request.
export type CatalogFilters = { fit?: string; category?: string; color?: string; q?: string; min?: number; max?: number; sort?: string; offers?: boolean; newOnly?: boolean };
export function useCatalog(initial?: InitialCatalog, slice?: { page: number; size: number }, options?: { fetchOnMount?: boolean; filters?: CatalogFilters }) {
  const [products, setProducts] = useState<Product[]>(initial?.products || []);
  const [categories, setCategories] = useState<StoreCategory[]>(initial?.categories || []);
  const [live, setLive] = useState(!!initial?.live);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState('');
  // The server already knows the catalogue total for the page it rendered; keep it so the first paint shows it.
  const [total, setTotal] = useState<number | null>(initial?.total ?? initial?.products?.length ?? null);
  const [pages, setPages] = useState<number | null>(initial?.pages ?? null);
  // The filter panel offers what the filtered set actually contains, which only the database knows now.
  const [sizes, setSizes] = useState<string[]>(initial?.sizes || []);
  const [colors, setColors] = useState<string[]>(initial?.colors || []);
  const [attempt,setAttempt] = useState(0);
  const retry = () => setAttempt(n => n + 1);
  // What the list on screen was built from. Until the answer for the filters the customer has now arrives, the drawn
  // products belong to the previous question - and showing them under the new count is how a search for «هودى» drew the
  // whole catalogue under «24 نتيجة».
  const filterKey = JSON.stringify({ ...(options?.filters || {}), page: slice?.page ?? null, size: slice?.size ?? null });
  const [appliedKey, setAppliedKey] = useState<string | null>(initial?.live ? filterKey : null);
  useEffect(() => {
    // A page whose server render already carries exactly what it draws keeps it; refetching the whole
    // catalogue here is what doubled the home page's cost in the browser.
    if (options?.fetchOnMount === false) { setLoading(false); return; }
    const base = getPublicApiBase();
    setLoading(!initial?.live);setError('');
    if (!base) { setLoading(false); if (!initial?.live) { console.error('[store] catalog base unavailable'); setError('المنتجات مش متاحة حاليًا. أعد المحاولة بعد قليل.'); } return; }
    const controller = new AbortController();
    // AbortSignal.any is newer than the phones this shop is read on (Chrome 116, Safari 17.4): on an older browser the
    // call threw inside this effect, the fetch never ran, and the page kept the server's list while saying it was
    // still updating - «28 قطعة» over an empty grid with no error anywhere. A plain timeout on the controller does the
    // same job on every browser.
    const timeout = setTimeout(() => controller.abort(), 12000);
    // The listing asks for the slice it shows; the API answers with page, size, total and pages.
    const params = new URLSearchParams();
    if (slice) { params.set('page', String(slice.page)); params.set('size', String(slice.size)); }
    const f = options?.filters || {};
    if (f.fit) params.set('fit', f.fit);
    if (f.category) params.set('category', f.category);
    if (f.color) params.set('color', f.color);
    if (f.q) params.set('q', f.q);
    if (f.min) params.set('min', String(f.min));
    if (f.max) params.set('max', String(f.max));
    if (f.sort) params.set('sort', f.sort);
    if (f.offers) params.set('offers', '1');
    if (f.newOnly) params.set('new', '1');
    const query = params.toString() ? `?${params.toString()}` : '';
    fetch(`${base}/v1/store/catalog${query}`, { signal: controller.signal, headers: { accept: 'application/json' } })
      .then(async response => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray(body.products)) throw new Error(`CATALOG_HTTP_${response.status}`);
        setProducts(normalizeProducts(body.products));
        setTotal(typeof body.total === 'number' ? body.total : null);
        setPages(typeof body.pages === 'number' ? body.pages : null);
        setSizes(Array.isArray(body.sizes) ? body.sizes : []);
        setColors(Array.isArray(body.colors) ? body.colors : []);
        setCategories(normalizeCategories(body.categories));
        setAppliedKey(filterKey);
        setLive(true); setError('');
      })
      // A failed refresh is said out loud even when the server already drew a list: a page that shows a count over an
      // empty grid and no message is the one thing a shopper cannot act on.
      .catch(reason => { if (!controller.signal.aborted) { console.error('[store] catalog unavailable',reason); setError('تعذر تحميل المنتجات. تحقق من اتصال الإنترنت وأعد المحاولة.'); } })
      .finally(() => { clearTimeout(timeout); if (!controller.signal.aborted) setLoading(false); });
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [initial?.live, attempt, slice?.page, slice?.size, options?.fetchOnMount, options?.filters?.fit, options?.filters?.category, options?.filters?.color, options?.filters?.q, options?.filters?.min, options?.filters?.max, options?.filters?.sort, options?.filters?.offers, options?.filters?.newOnly]);
  // `stale`: the filters on screen are not the ones the drawn products answered. The caller uses it to keep the old grid
  // out of the way until the new answer lands, instead of showing pieces that do not match the count above them.
  const stale = appliedKey !== filterKey;
  return { products, categories, live, loading, error, retry, total, pages, sizes, colors, stale };
}
