export type Variant = {
  id: string;
  sku: string;
  size: string;
  color: string;
  colorCode?: string;
  available?: number;
  priceMinor?: number;
};

export type Product = {
  id: string;
  slug: string;
  code: string;
  name: string;
  category: string;
  categorySlug: string;
  categoryDescription?: string;
  priceMinor: number;
  compareAtMinor?: number;
  description: string;
  images: string[];
  badge?: string;
  featured?: boolean;
  isNewArrival?: boolean;
  createdAt?: string;
  updatedAt?: string;
  seoTitle?: string;
  seoDescription?: string;
  variants: Variant[];
};

export type StoreCategory = { slug: string; name: string; description?: string; imageUrl?: string; updatedAt?: string };
export type CartLine = { product: Product; variant: Variant; quantity: number };
/** One number system for the whole Arabic UI: Western digits everywhere (prices, counts, dates). */
const integerFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const decimalFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
export const formatNumber = (value: number) => integerFormat.format(Number.isFinite(Number(value)) ? Number(value) : 0);
export const money = (minor: number) => {
  const amount = (Number(minor) || 0) / 100;
  return `${Number.isInteger(amount) ? integerFormat.format(amount) : decimalFormat.format(amount)} ج.م`;
};
export const formatDateTime = (value: string | number | Date) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
export const slugify = (value: string) => value.trim().toLocaleLowerCase('ar').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

export function normalizeProducts(data: unknown): Product[] {
  if (!Array.isArray(data)) return [];
  return data.map((item: any) => ({
    id: String(item.id || ''), slug: String(item.slug || item.code || item.id || ''),
    code: String(item.code || ''), name: String(item.name || ''),
    category: String(item.category || 'ملابس رجالي بمقاسات كبيرة'), categorySlug: String(item.categorySlug || ''),
    categoryDescription: String(item.categoryDescription || ''),
    priceMinor: Number(item.priceMinor || 0),
    compareAtMinor: item.compareAtMinor == null ? undefined : Number(item.compareAtMinor),
    description: String(item.description || ''),
    images: Array.isArray(item.images) ? item.images.filter((value: unknown) => typeof value === 'string' && /^https:\/\//i.test(value)) : [],
    badge: typeof item.badge === 'string' ? item.badge : undefined,
    featured: Boolean(item.featured), isNewArrival: Boolean(item.isNewArrival),
    createdAt: typeof item.createdAt === 'string' ? item.createdAt : undefined,
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined,
    seoTitle: typeof item.seoTitle === 'string' ? item.seoTitle : undefined,
    seoDescription: typeof item.seoDescription === 'string' ? item.seoDescription : undefined,
    variants: Array.isArray(item.variants) ? item.variants.map((v: any) => ({
      id: String(v.id || ''), sku: String(v.sku || ''), size: String(v.size || ''),
      color: String(v.color || ''), colorCode: typeof v.colorCode === 'string' ? v.colorCode : undefined,
      available: Number(v.available ?? 0), priceMinor: v.priceMinor == null ? undefined : Number(v.priceMinor),
    })) : [],
  })).filter((product: Product) => product.id && product.name && product.slug && product.images.length > 0 && product.variants.length > 0);
}

export function normalizeCategories(data: unknown): StoreCategory[] {
  if (!Array.isArray(data)) return [];
  return data.map((item: any) => ({ slug: String(item.slug || ''), name: String(item.name || ''), description: String(item.description || ''), imageUrl: typeof item.imageUrl === 'string' && item.imageUrl.startsWith('https://') ? item.imageUrl : '', updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined })).filter((item: StoreCategory) => item.slug && item.name);
}

/** Normalise Arabic text for search: unify alef/hamza forms, taa marbuta, yaa, strip diacritics and tatweel. */
export function normalizeArabic(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[\u0622\u0623\u0625\u0671\u0672\u0673\u0627\u0675]/g, '\u0627')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u0626/g, '\u064A')
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Egyptian numbers read best locally: +201061219234 shows as 0106 121 9234, while links keep the full number. */
export function formatPhoneDisplay(raw?: string): string {
  const value = (raw || '').trim();
  const digits = value.replace(/\D/g, '');
  const local = digits.startsWith('0020') ? digits.slice(4) : digits.startsWith('20') ? digits.slice(2) : digits;
  if (local.length === 10 && local.startsWith('1')) return `0${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`;
  return value;
}
