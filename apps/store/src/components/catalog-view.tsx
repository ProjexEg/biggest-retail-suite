'use client';
import { useDismissable } from '@/lib/dismissable';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Search, SlidersHorizontal } from 'lucide-react';
import { useCatalog } from '@/lib/use-catalog';
import { ProductCard } from './product-card';
import { normalizeArabic, formatNumber, searchScore, currencyLabelOf } from '@/lib/catalog';
import { EmptyState } from './empty-state';
import type { Product, StoreCategory } from '@/lib/catalog';

export function CatalogView({ title = 'كل القطع', subtitle = 'تسوق ملابس رجالي بمقاسات كبيرة من BIGGEST.', initialCategory = '', initialQuery = '', mode = 'all', initial, headingExtra, initialPage = 1, initialSize = 20 }: { title?: string; subtitle?: string; initialCategory?: string; initialQuery?: string; mode?: 'all'|'new'; initial?: { products: Product[]; categories: StoreCategory[]; live: boolean; total?: number; pages?: number }; headingExtra?: ReactNode; initialPage?: number; initialSize?: number }) {
  // #4: an 18-piece catalogue was offered 30 and 50 per page. A size larger than the collection is noise, so the
  // list keeps the default and adds a bigger page only when there is something to fill it.
  const ALL_SIZES = [20, 30, 50];
  const [pageSize, setPageSize] = useState(initialSize);
  const [page, setPage] = useState(initialPage);
  const [filtersActive, setFiltersActive] = useState(false);
  // The size the customer picked sticks: it lives in the address bar and in this browser.
  useEffect(() => {
    const url = new URLSearchParams(window.location.search);
    const fromUrl = Number(url.get('size') || '');
    const stored = Number(window.localStorage.getItem('biggest-page-size') || '');
    setPageSize(SIZES.includes(fromUrl) ? fromUrl : SIZES.includes(stored) ? stored : 20);
  }, []);
  const [query, setQuery] = useState(initialQuery);
  // Typing is answered by the database now, so the term waits for a pause instead of one request per keystroke.
  const [queryDebounced, setQueryDebounced] = useState(query);
  useEffect(() => { const timer = setTimeout(() => setQueryDebounced(query), 300); return () => clearTimeout(timer); }, [query]);
  // The page is prerendered now, so the search term comes from the address bar on the client instead of from
  // the server: /shop?q=hoodie and /search?q=hoodie still open with that term filled in and filtered.
  useEffect(() => {
    if (initialQuery) return;
    const fromUrl = new URLSearchParams(window.location.search).get('q');
    if (fromUrl) setQuery(fromUrl);
  }, [initialQuery]);
  const [category, setCategory] = useState(initialCategory);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useDismissable<HTMLElement>({ open: filtersOpen, onClose: () => setFiltersOpen(false) });
  const [selectedSize, setSelectedSize] = useState('');
  const [selectedColor, setSelectedColor] = useState('');
  const [sort, setSort] = useState('featured');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  // Every filter and the sort travel to the API together with the page, so the list the customer sees is one page of
  // the filtered catalogue - not the page that happened to be in the browser narrowed by hand.
  const { products, categories, live, loading, error, retry, total, pages, sizes, colors, stale } = useCatalog(initial, { page, size: pageSize }, {
    filters: {
      fit: selectedSize || undefined,
      category: category && category !== 'الكل' ? category : undefined,
      color: selectedColor || undefined,
      q: queryDebounced.trim() || undefined,
      min: minPrice ? Number(minPrice) : undefined,
      max: maxPrice ? Number(maxPrice) : undefined,
      sort,
      newOnly: mode === 'new',
    },
  });
  // The page number lives in the address bar, so /shop?page=2 opens on page two and a shared link keeps its page.
  const readPageFromUrl = useCallback(() => {
    const raw = Number(new URLSearchParams(window.location.search).get('page') || '1');
    setPage(Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1);
  }, []);
  useEffect(() => {
    readPageFromUrl();
    window.addEventListener('popstate', readPageFromUrl);
    return () => window.removeEventListener('popstate', readPageFromUrl);
  }, [readPageFromUrl]);
  // The pager's links come from the route and the chosen size, never from window: this component renders on the
  // server too, and reading window there broke the static generation of the listing pages.
  const pathname = usePathname() || '/';
  const pageHref = useCallback((next: number) => {
    const params = new URLSearchParams();
    if (next > 1) params.set('page', String(next));
    if (pageSize !== 20) params.set('size', String(pageSize));
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  }, [pathname, pageSize]);
  const goToPage = useCallback((next: number) => {
    setPage(next);
    if (typeof window !== 'undefined') {
      window.history.pushState({ page: next }, '', pageHref(next));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [pageHref]);
  // The filter panel offers what the filtered set contains: the database answers with the sizes and colours of the
  // matches, so a filter cannot offer a size that nothing on the list has.
  const categoryOptions = ['الكل', ...Array.from(new Set(categories.map(c => c.name)))];
  const sizeOptions = sizes.length ? sizes : Array.from(new Set(products.flatMap(product => product.variants.map(variant => variant.size).filter(Boolean)))).sort((a,b) => a.localeCompare(b, 'en', {numeric:true}));
  const colorOptions = colors.length ? colors : Array.from(new Set(products.flatMap(product => product.variants.map(variant => variant.color).filter(Boolean)))).sort((a,b) => a.localeCompare(b, 'ar'));
  const needle = normalizeArabic(query);
  // The API already applied the search, the filters, the sort and the page. What arrives is what is drawn.
  // While a search or a filter is on its way, the grid keeps what it has only if that is what the count above it says.
  // A search that has not answered yet shows nothing rather than the whole catalogue under a filtered number.
  const filteringNow = Boolean(query.trim() || selectedSize || selectedColor || minPrice || maxPrice || (category && category !== 'الكل' && category !== initialCategory));
  const visible = stale && filteringNow ? [] : products;
  // A new search or filter starts again at page one: page four of the old list is rarely page four of the new one.
  const filterSignature = `${query}|${category}|${selectedSize}|${selectedColor}|${minPrice}|${maxPrice}|${sort}|${mode}`;
  // The reset belongs to a filter the customer changed, not to the first render: on mount this effect runs after the
  // address bar has been read, and setPage(1) there is what made /shop?page=3 always open on page one.
  const filterChanged = useRef(false);
  useEffect(() => {
    if (!filterChanged.current) { filterChanged.current = true; return; }
    setPage(1);
  }, [filterSignature]);
  useEffect(() => {
    setFiltersActive(Boolean(query.trim() || (category && category !== 'الكل') || selectedSize || selectedColor || minPrice || maxPrice || mode === 'new'));
  }, [query, category, selectedSize, selectedColor, minPrice, maxPrice, mode]);
  // With no filter the API answers one page and says how many pages there are; with a filter the list is narrowed
  // here, so the count comes from what is left.
  const collectionTotal = total ?? visible.length;
  const SIZES = ALL_SIZES.filter((size) => size <= Math.max(collectionTotal, ALL_SIZES[0]) || size === pageSize);
  const pageCount = Math.max(1, pages || Math.ceil((total || visible.length) / pageSize));
  const currentPage = Math.min(Math.max(1, page), pageCount);
  const pageRows = visible;
  const changePageSize = useCallback((size: number) => {
    setPageSize(size);
    setPage(1);
    window.localStorage.setItem('biggest-page-size', String(size));
    const url = new URL(window.location.href);
    url.searchParams.set('size', String(size));
    url.searchParams.delete('page');
    window.history.pushState({ size }, '', url.toString());
  }, []);
  // A collection page starts with its own category applied; that is the page, not a filter the customer chose.
  const noFiltersActive = !query.trim() && !selectedSize && !selectedColor && !minPrice && !maxPrice && (!category || category === 'الكل' || category === initialCategory);
  // "نتيجة للبحث" belongs to a search or a filter the customer set. A page that opens on its own category, and the
  // new-arrivals page, are not searches: they say how many pieces there are.
  const searching = Boolean(query.trim() || selectedSize || selectedColor || minPrice || maxPrice || (category && category !== 'الكل' && category !== initialCategory));
  return <main className="catalog-page" dir="rtl">
    <div className="catalog-breadcrumb"><Link href="/">الرئيسية</Link><span>/</span><span>{title}</span></div>
    <section className="catalog-heading"><div><span className="fashion-kicker">THE BIGGEST COLLECTION</span><h1>{title}</h1><p>{subtitle}</p></div><div className="catalog-heading-note"><b>{formatNumber(total ?? visible.length)}</b><span>{query.trim() ? 'نتيجة للبحث' : searching ? 'نتيجة للتصفية' : 'قطعة في المتجر'}</span></div></section>
    {headingExtra}
    <div className="catalog-toolbar"><div className="catalog-search"><Search size={17}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="ابحث…" aria-label="بحث في المنتجات"/></div><label className="catalog-select"><SlidersHorizontal size={16}/><select value={sort} onChange={e => setSort(e.target.value)} aria-label="ترتيب المنتجات"><option value="featured">ترتيب مقترح</option><option value="price-low">السعر: الأقل أولًا</option><option value="price-high">السعر: الأعلى أولًا</option><option value="name">الاسم</option></select></label></div>
    <button type="button" className="filters-toggle" onClick={() => setFiltersOpen(true)}><SlidersHorizontal size={15}/> تصفية</button>{filtersOpen && <div className="filters-backdrop" onClick={() => setFiltersOpen(false)}/>}
    <div className="catalog-layout"><aside className={`catalog-filters ${filtersOpen ? 'open' : ''}`} ref={filtersRef}><h3>تصفية المنتجات</h3><button type="button" className="filters-done" onClick={() => setFiltersOpen(false)}>عرض النتائج</button><div className="filter-group"><b>التصنيف</b>{categoryOptions.map(c => <button className={(category || 'الكل') === c ? 'active' : ''} key={c} onClick={() => setCategory(c === 'الكل' ? '' : c)}>{c}</button>)}</div>{sizeOptions.length > 0 && <div className="filter-group"><b>المقاس</b><div className="filter-pill-list">{sizeOptions.map(size => <button type="button" key={size} className={selectedSize === size ? 'filter-pill active' : 'filter-pill'} onClick={() => setSelectedSize(selectedSize === size ? '' : size)}>{size}</button>)}</div></div>}{colorOptions.length > 0 && <div className="filter-group"><b>اللون</b><div className="filter-pill-list">{colorOptions.map(color => <button type="button" key={color} className={selectedColor === color ? 'filter-pill active' : 'filter-pill'} onClick={() => setSelectedColor(selectedColor === color ? '' : color)}>{color}</button>)}</div></div>}<div className="filter-group"><b>السعر ({currencyLabelOf()})</b><div className="price-range"><input type="number" min="0" placeholder="من" value={minPrice} onChange={e => setMinPrice(e.target.value)}/><input type="number" min="0" placeholder="إلى" value={maxPrice} onChange={e => setMaxPrice(e.target.value)}/></div></div><button className="filter-reset" onClick={() => { setQuery(''); setCategory(''); setSelectedSize(''); setSelectedColor(''); setMinPrice(''); setMaxPrice(''); setSort('featured'); }}>مسح التصفية</button></aside>
      <section className="catalog-results"><div className="catalog-page-size" role="group" aria-label="عدد القطع في الصفحة"><span>اعرض</span>{SIZES.map(size => <button type="button" key={size} className={pageSize === size ? 'active' : ''} aria-pressed={pageSize === size} onClick={() => changePageSize(size)}>{formatNumber(size)}</button>)}<span>في الصفحة</span></div><div className="catalog-results-top">{searching && <span>{formatNumber(total ?? visible.length)} نتيجة للبحث</span>}<span className={live ? 'catalog-live' : 'catalog-preview'}>{live ? 'الأسعار والمقاسات محدّثة' : 'تعذر تحميل الأسعار والمقاسات دلوقتي'}</span></div>
        {loading && <div className="catalog-loading">جارٍ تحديث المنتجات…</div>}
        {!live && error && <div className="catalog-notice" role="alert">{error} <button className="fashion-button outline" type="button" onClick={retry} disabled={loading}>إعادة المحاولة</button></div>}
        {/* A count from the server with nothing under it is a page that contradicts itself. Say which half is missing
            instead of drawing «لا توجد قطع هنا بعد» over a number that says there are 28. */}
        {!loading && !visible.length && (total || 0) > 0 && <div className="catalog-notice" role="alert">
          الخادم يقول إن فيه {formatNumber(total || 0)} قطعة، لكن القائمة ما وصلتش للجهاز. اضغط «إعادة المحاولة» — ولو بتتكرر ابعتلنا الكود اللي في عنوان الصفحة.
          <button className="fashion-button outline" type="button" onClick={retry} disabled={loading}>إعادة المحاولة</button>
        </div>}
        {stale ? <div className="catalog-loading">جارٍ تحديث المنتجات…</div> : !loading && !live && error && !visible.length ? null : visible.length ? <div className="fashion-product-grid">{pageRows.map((p,i) => <ProductCard key={p.id} product={p} index={i} variantId={needle ? p.variants.find(v => normalizeArabic(v.sku) === needle)?.id : undefined}/>)}</div> : noFiltersActive ? <EmptyState icon={<Search size={26}/>} title="لا توجد قطع هنا بعد" description="هذا التصنيف لا يحتوي على قطع منشورة حاليًا. تصفّح كل المنتجات، أو عد قريبًا بعد نزول الجديد." action={<Link className="fashion-button dark" href="/shop">تصفح كل المنتجات</Link>}/> : <EmptyState icon={<Search size={26}/>} title="لا توجد نتائج مطابقة" description="لم نجد قطعًا تطابق البحث أو عوامل التصفية المختارة. جرّب كلمة أخرى أو أزل التصفية لعرض كل المنتجات." action={<button type="button" className="fashion-button dark" onClick={() => { setQuery(''); setCategory(''); setSelectedSize(''); setSelectedColor(''); setMinPrice(''); setMaxPrice(''); setSort('featured'); }}>مسح كل عوامل التصفية</button>}/>}
        {visible.length > 0 && <nav className="catalog-pager" aria-label="تصفح الصفحات">
          <button type="button" className="pager-step" onClick={() => goToPage(currentPage - 1)} disabled={currentPage <= 1}>السابق</button>
          {Array.from({ length: pageCount }, (_, i) => i + 1).map(number => <a key={number} href={pageHref(number)} className={number === currentPage ? 'pager-page active' : 'pager-page'} aria-current={number === currentPage ? 'page' : undefined} onClick={event => { event.preventDefault(); goToPage(number); }}>{formatNumber(number)}</a>)}
          <button type="button" className="pager-step" onClick={() => goToPage(currentPage + 1)} disabled={currentPage >= pageCount}>التالي</button>
          <span className="pager-note">صفحة {formatNumber(currentPage)} من {formatNumber(pageCount)}</span>
        </nav>}
      </section>
    </div>
  </main>;
}
