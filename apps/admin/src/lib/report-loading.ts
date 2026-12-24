const reportSections = ['stock','online','pending','attendance_today'] as const;
const financeSections = ['sales','profit'] as const;
export function isOverviewResult(value: any, withFinance: boolean): boolean {
  return !!value && !Array.isArray(value) && [...reportSections,...(withFinance ? financeSections : [])]
    .every(key => !!value[key] && typeof value[key] === 'object' && !Array.isArray(value[key])) &&
    (!withFinance || ['series','by_branch','top_models'].every(key => Array.isArray(value[key])));
}
/** The reason a report call failed, kept short enough to sit under the sentence and to read in the console. */
export function reportErrorDetail(error: unknown): string {
  if (!error) return '';
  if (error instanceof Error) return error.message;
  const raw = error as any;
  const parts = [raw.code, raw.message, raw.details].map((part) => (part == null ? '' : String(part))).filter(Boolean);
  return parts.join(' · ');
}

/**
 * One sentence for the person, and the call's own name in the console.
 *
 * The screen used to print «تعذر تحميل التقرير» over a console line that named no request, so a failing tab could not
 * be traced from what was on screen: four different calls sit behind the four report tabs. The label says which call
 * it was, the code says why (a missing function, a denied permission, a rejected range), and the sentence carries the
 * reason when it is not one of the ranges we already explain.
 */
export function reportLoadMessage(error: unknown, call?: string) {
  const detail = reportErrorDetail(error);
  const named = call ? ` (${call})` : '';
  if (detail.includes('RANGE_TOO_LARGE')) return 'اختار فترة أقصر من ٤٠٠ يوم أو تساويها، ثم حدّث النتائج.';
  if (detail.includes('INVALID_RANGE')) return 'خلي تاريخ البداية قبل تاريخ النهاية أو في نفس اليوم.';
  if (detail.includes('FORBIDDEN')) return 'حسابك لا يسمح بعرض التقرير. اطلب من مدير النظام مراجعة صلاحيتك.';
  // PGRST202 is PostgREST's "no such function": the screen asks for a report the database does not have yet, which is
  // a release that was not applied, not a fault in the browser.
  if (detail.includes('PGRST202') || detail.includes('Could not find the function')) {
    console.error(`[admin] report load failed${named}`, detail, error);
    return `التقرير ده محتاج تحديث قاعدة البيانات${named}: الدالة مش موجودة على السيرفر. بلّغ مدير النظام قبل الاعتماد على الشاشة.`;
  }
  // 57014 is Postgres cancelling the statement on its own timeout. The same call answered in under a second a moment
  // later, so it is a busy server, not a broken report: say so instead of showing the database's English sentence.
  if (detail.includes('57014') || detail.includes('statement timeout')) {
    console.error(`[admin] report load failed${named}`, detail, error);
    return 'السيرفر اتأخر في حساب التقرير (مهلة). اضغط تحديث — البيانات نفسها سليمة، الحساب بس وقع تحت حمل.';
  }
  if (detail.includes('INCOMPLETE')) {
    console.error(`[admin] report load failed${named}`, detail, error);
    return `السيرفر رد بشكل ناقص${named}. اضغط تحديث، ولو تكرر بلّغ مدير النظام.`;
  }
  console.error(`[admin] report load failed${named}`, detail, error);
  return `تعذر تحميل التقرير${named}${detail ? ` — ${detail}` : ''}. اضغط تحديث لإعادة المحاولة.`;
}

export function isProductSalesResult(value: any): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && !!value.totals && typeof value.totals === 'object'
    && Array.isArray(value.columns) && Array.isArray(value.rows);
}
