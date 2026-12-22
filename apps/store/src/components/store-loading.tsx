export default function StoreLoading() {
  // The route's own loading shell stands in for the page while the server answers. A one-line shell left the page short,
  // so the footer sat 609px up and jumped down the moment the real grid arrived - the whole of the catalogue page's
  // layout shift. Holding the viewport height keeps the footer where it will end up, and the reader sees the same line.
  return <main className="content-page store-loading-page" dir="rtl" aria-busy="true"><div className="catalog-loading">جارٍ تحميل المتجر ومراجعة توفر المنتجات…</div></main>;
}
