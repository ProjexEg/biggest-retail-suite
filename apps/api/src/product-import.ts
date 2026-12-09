// Pure helpers for importing a product page into a DRAFT product. No network access in this file.
// Rule of the importer: it extracts what a page publicly declares (JSON-LD / OpenGraph / Shopify JSON); the admin must
// confirm the rights to use the text and pictures before anything is saved, and the result is never auto-published.

export type ImportedProduct = {
  sourceUrl: string;
  title: string;
  description: string;
  brand: string;
  sku: string;
  priceMinor: number | null;
  currency: string;
  images: string[];
  sizes: string[];
  colors: string[];
  extractedFrom: 'json-ld' | 'shopify-json' | 'open-graph';
};

const PRIVATE_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|example)$/i;

/** Accepts only public https URLs. IP literals, credentials, odd ports and internal host names are refused (SSRF guard). */
export function assertSafeImportUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('INVALID_URL'); }
  if (url.protocol !== 'https:') throw new Error('HTTPS_REQUIRED');
  if (url.username || url.password) throw new Error('CREDENTIALS_NOT_ALLOWED');
  if (url.port && url.port !== '443') throw new Error('PORT_NOT_ALLOWED');
  const host = url.hostname.toLowerCase();
  if (!host.includes('.') || PRIVATE_HOST.test(host) || /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[') || /[^a-z0-9.-]/.test(host)) throw new Error('HOST_NOT_ALLOWED');
  if (value.length > 2000) throw new Error('URL_TOO_LONG');
  return url;
}

/** "1,250.50" -> 125050. Returns null for anything that is not a sane non-negative price. */
export function toPriceMinor(value: unknown): number | null {
  if (value == null || /^\s*-/.test(String(value))) return null;
  const raw = String(value).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[^\d.,]/g, '');
  if (!raw) return null;
  let normalized = raw;
  if (raw.includes(',') && raw.includes('.')) normalized = raw.lastIndexOf(',') > raw.lastIndexOf('.') ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, '');
  else if (raw.includes(',')) normalized = /,\d{1,2}$/.test(raw) ? raw.replace(',', '.') : raw.replace(/,/g, '');
  const n = Number(normalized);
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) return null;
  return Math.round(n * 100);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export function cleanText(value: unknown, max = 2000): string {
  return String(value ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n').replace(/<[^>]*>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (ENTITIES[e.toLowerCase()]) return ENTITIES[e.toLowerCase()];
      const code = e[0] === '#' ? (e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : NaN;
      return Number.isFinite(code) && code > 31 && code < 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .replace(/[ \t\r\f\v]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, max);
}

function absoluteHttps(value: unknown, base: string): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const u = new URL(value.trim(), base);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.toString();
  } catch { return null; }
}

function collectImages(value: unknown, base: string, out: string[]) {
  if (!value) return;
  if (typeof value === 'string') { const u = absoluteHttps(value, base); if (u) out.push(u); return; }
  if (Array.isArray(value)) { for (const v of value) collectImages(v, base, out); return; }
  if (typeof value === 'object') collectImages((value as any).url ?? (value as any).contentUrl, base, out);
}

function flattenLd(node: any, out: any[]) {
  if (!node) return;
  if (Array.isArray(node)) { for (const n of node) flattenLd(n, out); return; }
  if (typeof node !== 'object') return;
  out.push(node);
  if (node['@graph']) flattenLd(node['@graph'], out);
}
const hasType = (node: any, type: string) => [].concat(node?.['@type'] ?? []).some((t: string) => String(t).toLowerCase() === type.toLowerCase());

function metaContent(html: string, key: string): string[] {
  const out: string[] = [];
  const re = /<meta\s+[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const name = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    if (name !== key) continue;
    const content = /content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i.exec(tag);
    const v = content?.[1] ?? content?.[2];
    if (v) out.push(v);
  }
  return out;
}

const dedupe = (list: string[], max: number) => [...new Set(list)].slice(0, max);

export function parseProductHtml(html: string, pageUrl: string): ImportedProduct | null {
  const nodes: any[] = [];
  const re = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) { try { flattenLd(JSON.parse(m[1].trim()), nodes); } catch { /* ignore broken block */ } }
  const product = nodes.find((n) => hasType(n, 'Product')) ?? nodes.find((n) => hasType(n, 'ProductGroup'));
  if (product) {
    const offers: any[] = [];
    const takeOffers = (o: any) => { if (!o) return; if (Array.isArray(o)) o.forEach(takeOffers); else { offers.push(o); if (o.offers) takeOffers(o.offers); } };
    takeOffers(product.offers);
    const variants: any[] = [].concat(product.hasVariant ?? []);
    for (const v of variants) takeOffers(v?.offers);
    const prices = offers.map((o) => toPriceMinor(o.price ?? o.lowPrice)).filter((p): p is number => p !== null);
    const images: string[] = [];
    collectImages(product.image, pageUrl, images);
    for (const v of variants) collectImages(v?.image, pageUrl, images);
    const sizes = [product.size, ...variants.map((v) => v?.size)].flat().filter(Boolean).map((s) => cleanText(s, 30));
    const colors = [product.color, ...variants.map((v) => v?.color)].flat().filter(Boolean).map((s) => cleanText(s, 40));
    const brand = typeof product.brand === 'string' ? product.brand : product.brand?.name;
    const title = cleanText(product.name, 160);
    if (title) {
      return {
        sourceUrl: pageUrl, title, description: cleanText(product.description, 4000), brand: cleanText(brand, 80), sku: cleanText(product.sku, 60),
        priceMinor: prices.length ? Math.min(...prices) : null, currency: cleanText(offers.find((o) => o.priceCurrency)?.priceCurrency, 3).toUpperCase(),
        images: dedupe(images, 8), sizes: dedupe(sizes, 30), colors: dedupe(colors, 30), extractedFrom: 'json-ld',
      };
    }
  }
  const ogTitle = metaContent(html, 'og:title')[0];
  if (!ogTitle) return null;
  const images: string[] = [];
  for (const v of metaContent(html, 'og:image')) collectImages(v, pageUrl, images);
  return {
    sourceUrl: pageUrl, title: cleanText(ogTitle, 160), description: cleanText(metaContent(html, 'og:description')[0] ?? '', 4000), brand: cleanText(metaContent(html, 'og:site_name')[0] ?? '', 80), sku: '',
    priceMinor: toPriceMinor(metaContent(html, 'product:price:amount')[0] ?? metaContent(html, 'og:price:amount')[0]),
    currency: cleanText(metaContent(html, 'product:price:currency')[0] ?? metaContent(html, 'og:price:currency')[0] ?? '', 3).toUpperCase(),
    images: dedupe(images, 8), sizes: [], colors: [], extractedFrom: 'open-graph',
  };
}

/** Shopify stores expose /products/<handle>.json; this maps that structure. */
export function parseShopifyProduct(json: any, pageUrl: string): ImportedProduct | null {
  const p = json?.product;
  if (!p || typeof p.title !== 'string') return null;
  const variants: any[] = Array.isArray(p.variants) ? p.variants : [];
  const optionNames: string[] = (Array.isArray(p.options) ? p.options : []).map((o: any) => String(o?.name ?? '').toLowerCase());
  const sizeIdx = optionNames.findIndex((n) => /size|مقاس/.test(n));
  const colorIdx = optionNames.findIndex((n) => /colou?r|لون/.test(n));
  const pick = (v: any, i: number) => (i >= 0 ? v?.[`option${i + 1}`] : undefined);
  const prices = variants.map((v) => toPriceMinor(v.price)).filter((x): x is number => x !== null);
  const images: string[] = [];
  for (const img of Array.isArray(p.images) ? p.images : []) collectImages(img?.src, pageUrl, images);
  return {
    sourceUrl: pageUrl, title: cleanText(p.title, 160), description: cleanText(p.body_html, 4000), brand: cleanText(p.vendor, 80), sku: cleanText(variants[0]?.sku, 60),
    priceMinor: prices.length ? Math.min(...prices) : null, currency: '',
    images: dedupe(images, 8), sizes: dedupe(variants.map((v) => cleanText(pick(v, sizeIdx), 30)).filter(Boolean), 30),
    colors: dedupe(variants.map((v) => cleanText(pick(v, colorIdx), 40)).filter(Boolean), 30), extractedFrom: 'shopify-json',
  };
}

/** The shop sells big & tall only: tops from 2XL up, trousers from waist 40 up. */
export function isBigTallSize(size: string): boolean {
  const s = size.trim().toUpperCase().replace(/\s+/g, '');
  const x = /^(\d{1,2})XL$/.exec(s);
  if (x) return Number(x[1]) >= 2;
  if (/^XXL$|^XXXL$|^XXXXL$/.test(s)) return true;
  const n = /^(\d{2,3})$/.exec(s);
  return n ? Number(n[1]) >= 40 && Number(n[1]) <= 70 : false;
}
export const filterBigTallSizes = (sizes: string[]) => sizes.map((s) => s.trim().toUpperCase().replace(/\s+/g, '').replace(/^XXXXL$/, '4XL').replace(/^XXXL$/, '3XL').replace(/^XXL$/, '2XL')).filter(isBigTallSize);

export function sniffImage(bytes: Uint8Array): 'jpeg' | 'png' | 'webp' | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'png';
  if (bytes.length > 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'webp';
  return null;
}
