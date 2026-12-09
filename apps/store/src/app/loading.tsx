export default function StoreLoading() {
  return <main className="content-page" dir="rtl" aria-busy="true"><div className="catalog-loading">جارٍ تحميل المتجر ومراجعة توفر المنتجات…</div><div className="fashion-product-grid">{Array.from({length:4},(_,index)=><div className="product-card-skeleton" key={index}/>)}</div></main>;
}
