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
/** The currency the office sets in the storefront settings, as the label the store prints. */
const CURRENCY_LABELS: Record<string, string> = { EGP: 'ج.م', SAR: 'ر.س', AED: 'د.إ', USD: '$', EUR: '€' };
// One shop, one currency. The label is set by the server render and by the settings hook, so no page
// carries its own copy of «ج.م» and changing the currency in the console changes every price on the store.
let currencyLabel = CURRENCY_LABELS.EGP;
export const setCurrency = (code?: string) => {
  const value = String(code || '').trim();
  currencyLabel = CURRENCY_LABELS[value.toUpperCase()] || value || CURRENCY_LABELS.EGP;
};
export const currencyLabelOf = () => currencyLabel;
/** The amount alone, with no currency: an old price is struck through on its digits, and the currency stays clean. */
export const moneyNumber = (minor: number) => {
  const amount = (Number(minor) || 0) / 100;
  return Number.isInteger(amount) ? integerFormat.format(amount) : decimalFormat.format(amount);
};
export const money = (minor: number) => `${moneyNumber(minor)} ${currencyLabel}`;
/**
 * The discount a product actually carries, as a whole percent. It is derived from the two prices and nothing else,
 * so a card can never advertise a discount the shop is not giving: no old price, or an old price that is not
 * higher than today's, means zero.
 */
export function discountPercent(priceMinor: number, compareAtMinor?: number | null): number {
  const before = Number(compareAtMinor || 0);
  const now = Number(priceMinor || 0);
  if (!(before > 0) || !(now > 0) || before <= now) return 0;
  return Math.round((1 - now / before) * 100);
}

/** The money the customer does not pay: the old price minus the one being charged today. */
export function savingMinor(priceMinor: number, compareAtMinor?: number | null): number {
  const before = Number(compareAtMinor || 0);
  const now = Number(priceMinor || 0);
  return before > now && now > 0 ? before - now : 0;
}

/**
 * One date shape for the whole store: 18/12/2026 6:05 م. Day first, Latin digits, written out rather than left to the
 * browser's locale - the tracking card and the confirmation beside it were showing two different orders of the same
 * three numbers.
 */
export const formatDateTime = (value: string | number | Date) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  const hour24 = date.getHours();
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${hour24 % 12 || 12}:${pad(date.getMinutes())} ${hour24 < 12 ? 'ص' : 'م'}`;
};
export const slugify = (value: string) => value.trim().toLocaleLowerCase('ar').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

// A piece with no usable image still has to reach the store: hiding it costs a sale the shop never hears about.
const PLACEHOLDER_IMAGE = '/placeholder-product.svg';
/** A real photo, not the fallback: the home page picks a category's cover from the photos that exist. */
const hasRealPhoto = (product: Product) => product.images.some((src) => src !== PLACEHOLDER_IMAGE);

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
    // A picture is either absolute (R2) or a path this site serves itself (/demo-media/...). The second kind used to be
    // thrown away here, and a product with no picture left is dropped further down - so a shop whose pictures live in
    // its own public folder showed an empty grid while the catalogue said it had 28 pieces.
    images: Array.isArray(item.images) ? item.images.filter((value: unknown) => typeof value === 'string' && (/^https:\/\//i.test(value) || /^\/(?!\/)/.test(value))) : [],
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
  })).map((product: Product) => (product.images.length ? product : { ...product, images: [PLACEHOLDER_IMAGE] }))
     .filter((product: Product) => product.id && product.name && product.slug && product.variants.length > 0);
}

// The demo catalogue's media was retired from the bucket, but four category rows still point at it, and a cover that
// 404s wins over the real photo of a piece in that category. A retired path is treated as no cover at all, so the tile
// falls back to a product photo instead of a broken image.
const RETIRED_MEDIA = '/demo-media/';

export function normalizeCategories(data: unknown): StoreCategory[] {
  if (!Array.isArray(data)) return [];
  return data.map((item: any) => ({ slug: String(item.slug || ''), name: String(item.name || ''), description: String(item.description || ''), imageUrl: typeof item.imageUrl === 'string' && item.imageUrl.startsWith('https://') && !item.imageUrl.includes(RETIRED_MEDIA) ? item.imageUrl : '', updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined })).filter((item: StoreCategory) => item.slug && item.name);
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

/** Trigram set of a normalized string, used for typo tolerance in search. */
function trigrams(value: string): Set<string> {
  const padded = ` ${value} `;
  const set = new Set<string>();
  for (let i = 0; i + 3 <= padded.length; i++) set.add(padded.slice(i, i + 3));
  return set;
}

/** Dice coefficient over trigrams: 1 for identical strings, 0 when they share nothing. */
function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const A = trigrams(a), B = trigrams(b);
  let shared = 0;
  for (const g of A) if (B.has(g)) shared++;
  return (2 * shared) / (A.size + B.size);
}

/**
 * How well one product answers what was typed. Exact code and name come first, then a word that starts with the
 * query, then a near-miss that reads as a typo. A product that shares nothing scores 0 and is dropped, so a
 * nonsense query returns an empty list rather than the whole catalogue.
 */
export function searchScore(query: string, product: { name: string; code: string; category?: string; variants?: { color?: string; size?: string; sku?: string }[] }): number {
  // A shopper types extra spaces and still means the words: collapse them before anything is compared.
  const needle = normalizeArabic(query).replace(/\s+/g, ' ').trim();
  if (!needle) return 0;
  const name = normalizeArabic(product.name || '').replace(/\s+/g, ' ').trim();
  const code = normalizeArabic(product.code || '');
  const category = normalizeArabic(product.category || '');
  const colors = (product.variants || []).map(variant => normalizeArabic(variant.color || '')).filter(Boolean);
  const sizes = (product.variants || []).map(variant => normalizeArabic(variant.size || '')).filter(Boolean);
  const skus = (product.variants || []).map(variant => normalizeArabic(variant.sku || '')).filter(Boolean);
  // Colour, size, SKU and category are all searchable: a colour on its own has to find the pieces in it.
  const rest = [category, ...colors, ...sizes, ...skus].join(' ');
  const words = `${name} ${code} ${rest}`.split(' ').filter(Boolean);
  if (code === needle) return 100;
  if (name === needle) return 95;
  if (name.startsWith(needle)) return 85;
  if (name.includes(needle)) return 70;
  if (code.includes(needle)) return 60;
  // Two words count whether they sit next to each other or not, as long as every one of them is found.
  const tokens = needle.split(' ').filter(Boolean);
  if (tokens.length > 1 && tokens.every(token => words.some(word => word.startsWith(token)))) return 55;
  if (colors.some(color => color === needle)) return 52;
  if (words.some(word => word.startsWith(needle))) return 50;
  if (rest.includes(needle)) return 45;
  // A near miss in spelling still finds the piece; nonsense scores nothing and returns nothing.
  const near = Math.max(
    similarity(needle, name), similarity(needle, code),
    ...words.map(word => similarity(needle, word)),
    ...colors.map(color => similarity(needle, color)),
  );
  return near >= 0.45 ? 40 * near : 0;
}

/** Egyptian numbers read best locally: +201000000000 shows as 0100 000 0000, while links keep the full number. */
export function formatPhoneDisplay(raw?: string): string {
  const value = (raw || '').trim();
  const digits = value.replace(/\D/g, '');
  const local = digits.startsWith('0020') ? digits.slice(4) : digits.startsWith('20') ? digits.slice(2) : digits;
  if (local.length === 10 && local.startsWith('1')) return `0${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`;
  return value;
}

/**
 * The home page draws four featured cards, four new arrivals and one cover per collection, yet the server
 * used to hand it the whole catalogue: 432 KB of HTML on a first visit with every product's photo list
 * inlined, and the browser then fetched the whole catalogue again to replace it. This keeps only the
 * products the home page can actually show. Category covers borrow a photo, so one photo-bearing product
 * per collection is kept for that.
 */
export function homeCatalogSlice(products: Product[]): Product[] {
  const keep = new Map<string, Product>();
  const add = (product?: Product) => { if (product && !keep.has(product.id)) keep.set(product.id, product); };
  const featured = products.filter(product => product.featured).slice(0, 4);
  (featured.length ? featured : products.slice(0, 4)).forEach(add);
  products.filter(product => product.isNewArrival).slice(0, 4).forEach(add);
  const covered = new Set<string>();
  for (const product of products) {
    // The fallback picture is not a photo: a category whose only candidate has none gets no cover from it.
    if (!hasRealPhoto(product) || covered.has(product.categorySlug)) continue;
    covered.add(product.categorySlug);
    add(product);
  }
  return [...keep.values()];
}
