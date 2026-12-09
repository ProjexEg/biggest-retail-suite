// Same normalization as the API (apps/api/src/index.ts normalizeEgyptPhone): digits only, Arabic/Persian digits converted,
// country prefix removed, stored as +20XXXXXXXXXX so admin-created customers match POS and storefront customers.
const ARABIC = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN = '۰۱۲۳۴۵۶۷۸۹';
export function normalizeEgypt(value: string): string {
  let digits = String(value || '')
    .replace(/[٠-٩]/g, (x) => String(ARABIC.indexOf(x)))
    .replace(/[۰-۹]/g, (x) => String(PERSIAN.indexOf(x)))
    .replace(/\D/g, '');
  if (digits.startsWith('0020')) digits = digits.slice(4);
  else if (digits.startsWith('20') && digits.length > 10) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return `+20${digits}`;
}
