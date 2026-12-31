/**
 * The reasons a return is taken for.
 *
 * Every till typed its own words: «المقاس مش مناسب» and «مقاس غير مناسب» are the same return, and the report that
 * counts returns by reason showed them as two. The list below is what the console offers and what the old rows are
 * folded into when they are read; the raw text stays in the row, so nothing is lost and nothing is rewritten.
 */
export const RETURN_REASONS = [
  'المقاس مش مناسب',
  'اللون مختلف عن الصورة',
  'القطعة فيها عيب',
  'القطعة اتأخرت',
  'طلب بالغلط',
  'سبب آخر',
] as const;

const FOLD: Array<[RegExp, string]> = [
  [/مقاس|size/i, 'المقاس مش مناسب'],
  [/لون|color/i, 'اللون مختلف عن الصورة'],
  [/عيب|مقطوع|خرم|damage|defect|torn/i, 'القطعة فيها عيب'],
  [/اتأخر|تأخير|متأخر|late|delay/i, 'القطعة اتأخرت'],
  [/بالغلط|غلط|خطأ|wrong|mistake/i, 'طلب بالغلط'],
];

/** The canonical reason a free-text one belongs to, or the text itself when nothing matches. */
export function canonicalReturnReason(raw: unknown): string {
  const text = String(raw || '').trim();
  if (!text) return '—';
  for (const [pattern, label] of FOLD) if (pattern.test(text)) return label;
  return text;
}
