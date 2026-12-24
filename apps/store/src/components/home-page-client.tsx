'use client';
import Image from 'next/image';
import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowUpLeft, Ruler, ShieldCheck, Truck } from 'lucide-react';
import { useCatalog } from '@/lib/use-catalog';
import { useStorefront } from '@/lib/use-storefront';
import { ProductCard } from '@/components/product-card';

// A category tile is a photograph in a fixed-height card, so it goes through the image optimizer at the
// width it is actually painted: without that the browser pulled the full-size bucket file on a phone.
function CollectionCard({ category, image, index, kicker }: { category: import('@/lib/catalog').StoreCategory; image: string; index: number; kicker: string }) {
  return <Link href={`/collections/${encodeURIComponent(category.slug)}`} className={`collection-card-pro collection-card-${index + 1}`}>
    {image ? <Image src={image} alt={category.name} fill sizes="(max-width:760px) 50vw, 25vw" style={{objectFit:'contain'}}/> : <div className="collection-no-image">BIG &amp; TALL</div>}
    <div><small>{kicker}</small><b>{category.name}</b><span>تصفح المنتجات <ArrowUpLeft size={15}/></span></div>
  </Link>;
}

export default function HomePageClient({ initial }: { initial: { products: import('@/lib/catalog').Product[]; categories: import('@/lib/catalog').StoreCategory[]; config: import('@/lib/storefront').StorefrontConfig; branches: import('@/lib/storefront').StoreBranch[]; live: boolean } }) {
  const { products, categories, live, loading, error } = useCatalog(initial, undefined, { fetchOnMount: false });
  // A category with no products is a dead end for a shopper, so the home page only offers ones they can browse.
  const browsableCategories = categories.filter(category => products.some(product => product.category === category.name || product.categorySlug === category.slug));
  const { config, loading: configLoading, error: configError } = useStorefront(initial);
  const home = config.homepage || {};
  const brand = config.brand || {};
  const featured = products.filter(product => product.featured).slice(0, 4);
  const displayProducts = featured.length ? featured : products.slice(0, 4);
  const fresh = products.filter(product => product.isNewArrival).slice(0, 4);
  const heroImage = home.heroImageUrl && /^https:\/\//i.test(home.heroImageUrl) ? home.heroImageUrl : '';
  // A hero picture that 404s used to leave the front of the shop as an empty grey box with a broken icon. The URL is
  // set by the office, so the page cannot assume the file is still in the bucket: it steps to a product photo, and
  // then to the brand panel, instead of showing the shopper a hole.
  const heroSpare = products.find(product => product.images[0] && product.images[0] !== heroImage)?.images[0] || '';
  const [heroSrc, setHeroSrc] = useState(heroImage);
  const heroFallback = heroSrc !== heroSpare ? heroSpare : '';
  // a category without its own cover photo borrows the first photo of one of its products, so no card renders blank
  const categoryImage = (slug: string, cover?: string) => cover || products.find(product => product.categorySlug === slug && product.images.length)?.images[0] || products.find(product => product.images.length)?.images[0] || '';
  const featureImage = (home.featureImageUrl && /^https:\/\//i.test(home.featureImageUrl) ? home.featureImageUrl : '')
    || displayProducts.find(product => product.images[0] && product.images[0] !== heroImage)?.images[0]
    || displayProducts[0]?.images[0] || '';
  return <main className="fashion-home menswear-home" dir="rtl">
    <section className="fashion-hero menswear-hero">
      <div className="fashion-hero-copy"><span className="fashion-kicker">{home.heroEyebrow || 'BIG & TALL MENSWEAR'}</span><h1>{home.heroTitle || 'مقاسك الحقيقي،\nأسلوبك الكامل.'}</h1><p>{home.heroDescription || brand.description || 'ملابس رجالي بمقاسات كبيرة، مع تفاصيل واضحة للمقاسات والألوان والتوفر.'}</p><div className="fashion-hero-actions"><Link href="/shop" className="fashion-button dark">تسوق الملابس الرجالي <ArrowLeft size={16}/></Link><Link href="/size-guide" className="fashion-text-link">دليل المقاسات <Ruler size={16}/></Link></div><div className="fashion-hero-foot"><span>{home.heroFootPrimary || 'BIGGEST · MEN'}</span><span>{home.heroFootSecondary || 'BUILT FOR BIG & TALL'}</span></div></div>
      {heroSrc ? <div className="fashion-hero-image"><Image src={heroSrc} alt={brand.name || 'BIGGEST menswear collection'} fill priority sizes="(max-width:760px) 100vw, 45vw" style={{objectFit:'contain'}} onError={()=>setHeroSrc(heroFallback)}/><div className="hero-image-tag"><span>BIG & TALL</span><b>Made<br/>To Fit</b></div></div> : <div className="menswear-hero-panel"><span>BIGGEST</span><strong>BIG<br/> & TALL</strong><small>MEN'S COLLECTION</small></div>}
    </section>
    <section className="fashion-promise menswear-promise"><div><Truck/><span><b>{home.promiseOneTitle || 'تفاصيل التوصيل'}</b><small>{home.promiseOneText || 'راجع سياسة الشحن المعتمدة قبل الطلب'}</small></span></div><div><Ruler/><span><b>{home.promiseTwoTitle || 'دليل المقاسات'}</b><small>{home.promiseTwoText || 'قارن قياسات القطعة قبل الاختيار'}</small></span></div><div><ShieldCheck/><span><b>{home.promiseThreeTitle || 'توفر واضح'}</b><small>{home.promiseThreeText || 'تحقق من المقاس واللون قبل الطلب'}</small></span></div></section>
    {browsableCategories.length > 0 && <section className="fashion-collections section-frame"><div className="section-heading-pro"><div><span className="fashion-kicker">BIGGEST MENSWEAR</span><h2>{home.collectionsTitle || 'تسوق حسب النوع'}</h2><p>{home.collectionsDescription || 'تصنيفات الملابس الرجالي الكبيرة المتاحة حاليًا.'}</p></div><Link href="/collections">كل التصنيفات <ArrowLeft size={15}/></Link></div><div className="collection-grid-pro">{browsableCategories.slice(0, 4).map((category, index) => <CollectionCard key={category.slug} category={category} image={categoryImage(category.slug, category.imageUrl)} index={index} kicker={home.collectionKicker || "MEN'S COLLECTION"}/>)}</div></section>}
    <section className="fashion-products-section section-frame"><div className="section-heading-pro"><div><span className="fashion-kicker">{brand.name || 'BIGGEST'} · BIG & TALL</span><h2>{home.featuredTitle || 'اختيارات BIGGEST'}</h2><p>{home.featuredDescription || `قطع مختارة من تشكيلة ${brand.name || 'BIGGEST'} الحالية.`}</p></div><Link href="/shop">كل المنتجات <ArrowLeft size={15}/></Link></div>{loading ? <div className="catalog-loading">جارٍ تحميل المنتجات…</div> : displayProducts.length ? <div className="fashion-product-grid">{displayProducts.map((product, index) => <ProductCard key={product.id} product={product} index={index}/>)}</div> : <div className="catalog-empty">{live ? 'التشكيلة بتتجهز. ارجع لنا قريبًا.' : error || 'تعذر تحميل المنتجات دلوقتي. حاول تحدّث الصفحة.'}</div>}</section>
    {fresh.length > 0 && <section className="fashion-products-section section-frame new-edit-section"><div className="section-heading-pro"><div><span className="fashion-kicker">NEW ARRIVALS</span><h2>{home.newArrivalsTitle || 'وصل حديثًا'}</h2><p>{home.newArrivalsDescription || 'أحدث ما وصل من التشكيلة.'}</p></div><Link href="/new-arrivals">كل الجديد <ArrowLeft size={15}/></Link></div><div className="fashion-product-grid">{fresh.map((product, index) => <ProductCard key={product.id} product={product} index={index}/>)}</div></section>}
    <section className="fashion-feature section-frame menswear-brand-feature"><div className="feature-visual">{featureImage && <Image src={featureImage} alt={brand.name || 'BIGGEST'} fill sizes="(max-width:760px) 100vw, 50vw" style={{objectFit:'contain',objectPosition:'center 28%'}}/>}<div className="menswear-feature-mark"><span>{home.featureMarkPrimary || 'BIG & TALL'}</span><small>{home.featureMarkSecondary || "MEN'S WEAR"}</small></div></div><div className="feature-copy"><span className="fashion-kicker">{brand.tagline || 'MEN WHO NEED MORE ROOM'}</span><h2>{home.featureTitle || 'المقاس المناسب جزء من الأناقة.'}</h2><p>{home.featureDescription || brand.description || 'BIGGEST متخصص في الملابس الرجالي ذات المقاسات الكبيرة، بتجربة شراء تهتم براحة اللبس ووضوح المقاس.'}</p><Link href="/size-guide" className="fashion-button outline">اعرف مقاسك <ArrowLeft size={16}/></Link></div></section>
    <section className="fashion-newsletter menswear-newsletter"><div><span className="fashion-kicker">{brand.name || 'BIGGEST'}</span><h2>{home.newsletterTitle || home.trustLine || 'ملابس رجالي بمقاسات كبيرة.'}</h2><p>{home.newsletterDescription || 'للاستفسار عن المقاس أو توفر قطعة، تواصل مع فريق خدمة العملاء.'}</p><Link href="/contact" className="fashion-button light">تواصل معنا <ArrowLeft size={16}/></Link></div></section>
    {(configError || (live && configLoading)) && <p className="store-config-status">{configError || 'جارٍ تحميل بيانات الشركة والفروع…'}</p>}
  </main>;
}
