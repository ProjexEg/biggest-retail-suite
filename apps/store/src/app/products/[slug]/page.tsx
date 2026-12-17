import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ProductDetail } from '@/components/pages/product-detail';
import { getServerProduct, getServerStoreData, getStoreBaseUrl } from '@/lib/store-api';
// Rendered once and served from the cache until a product or category edit clears it (see /api/revalidate);
// the window is only the backstop for an edit whose call never arrived.
export const revalidate = 60;
// Listing the products at build time is what lets Next prerender a product page at all: without it a route
// with a parameter is rendered on every visit. dynamicParams stays on, so a product created after the build
// is rendered the first time someone asks for it and cached from then on.
export async function generateStaticParams() {
  const { products } = await getServerStoreData();
  return products.map((product) => ({ slug: encodeURIComponent(product.slug) }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const product = await getServerProduct(slug);
  if (!product) return { title: 'المنتج غير متاح', robots: { index: false, follow: true } };
  const { config } = await getServerStoreData();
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
  const storeData = await getServerStoreData();
  let decodedSlug = slug;
  try { decodedSlug = decodeURIComponent(slug); } catch { notFound(); }
  const product = storeData.products.find(item => item.slug === decodedSlug || item.id === decodedSlug || item.code.toLowerCase() === decodedSlug.toLowerCase());
  if (!product) notFound();
  const brandName = storeData.config.brand?.name || 'BIGGEST';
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
        priceCurrency: 'EGP',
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
    <ProductDetail product={product} live={storeData.live} related={storeData.products.filter(item => item.id !== product.id && item.category === product.category).slice(0, 4)}/>
  </>;
}
