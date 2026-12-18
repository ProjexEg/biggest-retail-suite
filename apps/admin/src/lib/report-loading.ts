const reportSections = ['stock','online','pending','attendance_today'] as const;
const financeSections = ['sales','profit'] as const;
export function isOverviewResult(value: any, withFinance: boolean): boolean {
  return !!value && !Array.isArray(value) && [...reportSections,...(withFinance ? financeSections : [])]
    .every(key => !!value[key] && typeof value[key] === 'object' && !Array.isArray(value[key])) &&
    (!withFinance || ['series','by_branch','top_models'].every(key => Array.isArray(value[key])));
}
export function reportLoadMessage(error: unknown) {
  const code = error instanceof Error ? error.message : String((error as any)?.message || '');
  if (code.includes('RANGE_TOO_LARGE')) return 'اختار فترة أقصر من ٤٠٠ يوم أو تساويها، ثم حدّث النتائج.';
  if (code.includes('INVALID_RANGE')) return 'خلي تاريخ البداية قبل تاريخ النهاية أو في نفس اليوم.';
  if (code.includes('FORBIDDEN')) return 'حسابك لا يسمح بعرض التقرير. اطلب من مدير النظام مراجعة صلاحيتك.';
  console.error('[admin] report load failed', error);
  return 'تعذر تحميل التقرير. اضغط تحديث لإعادة المحاولة.';
}

export function isProductSalesResult(value: any): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && !!value.totals && typeof value.totals === 'object'
    && Array.isArray(value.columns) && Array.isArray(value.rows);
}
