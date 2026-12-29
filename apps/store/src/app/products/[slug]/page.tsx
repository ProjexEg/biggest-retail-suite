import { ProductInsight } from '@/components/store-insights';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ProductDetail } from '@/components/pages/product-detail';
import { getServerProduct, getServerStoreData, getServerStorefront, getStoreBaseUrl } from '@/lib/store-api';
// The middleware generates a fresh CSP nonce per document. Only the data fetches are cached.
// The catalogue moves when an admin changes it, and the console revalidates this page by tag; until then a
// generated copy is served from the edge instead of being rebuilt for every visitor.
export const revalidate = 60;

// The pieces the shop already has are generated at build; a piece added later is generated the first time it is
// asked for and then served from the edge like the rest.
export async function generateStaticParams() {
  const data = await getServerStoreData({ page: 1, size: 500 });
  return data.products.map((product) => ({ slug: product.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const product = await getServerProduct(slug);
  if (!product) return { title: 'المنتج غير متاح', robots: { index: false, follow: true } };
  const { config } = await getServerStorefront();
  const brandName = config.brand?.name || 'BIGGEST';
  const title = product.seoTitle || `${product.name} | ${brandName}`;
  const description = product.seoDescription || product.description || `${product.name} من ${brandName} — ملابس رجالي بمقاسات كبيرة. شاهد المقاسات والألوان والتوفر والسعر.`;
  const image = product.images[0];
  return {
    title, description,
    alternates: { canonical: `/products/${encodeURIComponent(product.slug)}` },
    openGraph: { title, description, type: 'website', locale: 'ar_EG', siteName: brandName, url: `/products/${encodeURIComponent(product.slug)}`, images: image ? [{ url: image, alt: product.name }] : [] },
    twitter: { card: 'summary_large_image', title, description, images: image ? [image] : [] },
  };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let decodedSlug = slug;
  try { decodedSlug = decodeURIComponent(slug); } catch { notFound(); }
  const [product, { config, returnsWindowDays }] = await Promise.all([getServerProduct(decodedSlug), getServerStorefront()]);
  if (!product) notFound();
  const brandName = config.brand?.name || 'BIGGEST';
  // The four pieces shown under this one come from its own category, asked for by name, instead of from a catalogue
  // the page had already downloaded to find the product in the first place.
  const related = product.categorySlug
    ? (await getServerStoreData({ page: 1, size: 6, category: product.categorySlug })).products.filter(item => item.id !== product.id).slice(0, 4)
    : [];
  const base = getStoreBaseUrl();
  const baseProductUrl = `${base}/products/${encodeURIComponent(product.slug)}`;
  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'ProductGroup',
    '@id': baseProductUrl,
    name: product.name,
    description: product.seoDescription || product.description,
    productGroupID: product.code,
    brand: { '@type': 'Brand', name: brandName },
    category: product.category,
    audience: { '@type': 'PeopleAudience', suggestedGender: 'Male' },
    variesBy: ['https://schema.org/size', 'https://schema.org/color'],
    hasVariant: product.variants.map(variant => ({
      '@type': 'Product',
      name: `${product.name} - ${variant.color} - ${variant.size}`,
      sku: variant.sku,
      inProductGroupWithID: product.code,
      isVariantOf: { '@id': baseProductUrl },
      size: variant.size,
      color: variant.color,
      image: product.images,
      url: `${baseProductUrl}?variant=${encodeURIComponent(variant.id)}`,
      offers: {
        '@type': 'Offer',
        url: `${baseProductUrl}?variant=${encodeURIComponent(variant.id)}`,
        priceCurrency: config.brand?.currency || 'EGP',
        price: ((variant.priceMinor ?? product.priceMinor) / 100).toFixed(2),
        availability: (variant.available || 0) > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
        itemCondition: 'https://schema.org/NewCondition',
        seller: { '@type': 'Organization', name: brandName },
      },
    })),
  };
  const breadcrumbData = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'الرئيسية', item: base },
      { '@type': 'ListItem', position: 2, name: 'المنتجات', item: `${base}/shop` },
      { '@type': 'ListItem', position: 3, name: product.name, item: baseProductUrl },
    ],
  };
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, '\\u003c') }}/><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbData).replace(/</g, '\\u003c') }}/>
    <ProductInsight id={product.id} slug={product.slug}/>
    <ProductDetail product={product} live returnWindowDays={returnsWindowDays} related={related}/>
  </>;
}
