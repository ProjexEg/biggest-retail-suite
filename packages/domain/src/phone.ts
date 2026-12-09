const ARABIC = '٠١٢٣٤٥٦٧٨٩';
export function normalizeDigits(value: string): string {
  return value.replace(/[٠-٩]/g, d => String(ARABIC.indexOf(d))).replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
}
export function normalizePhone(value: string, countryCode = '20'): string {
  let digits = normalizeDigits(value).replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith(countryCode)) digits = digits.slice(countryCode.length);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return digits ? countryCode + digits : '';
}
