// What the operator reads when a request fails.
//
// Supabase answers an expired or tampered session with English protocol text — «JWT expired», «JWT cryptographic
// operation failed», «permission denied for table …» — and that used to land in the table's error bar verbatim. The
// person reading it needs to know what to do, so the protocol text is translated and the original is kept for the
// console.
export function friendlyDbError(message: unknown): string {
  const raw = String(message ?? '').trim();
  const m = raw.toLowerCase();
  if (m.includes('jwt') || m.includes('not authenticated') || m.includes('401')) {
    return 'انتهت جلسة الدخول. سجّل الدخول من جديد ثم أعد المحاولة.';
  }
  if (m.includes('permission denied') || m.includes('42501') || m.includes('insufficient privilege')) {
    return 'حسابك لا يسمح بهذا الإجراء. اطلب من مدير النظام مراجعة صلاحيتك.';
  }
  if (m.includes('failed to fetch') || m.includes('networkerror') || m.includes('load failed')) {
    return 'تعذر الوصول إلى الخادم. تحقق من الاتصال ثم أعد المحاولة.';
  }
  if (raw) console.error('[admin] database request failed',raw);
  return 'تعذر تنفيذ الطلب. أعد المحاولة، وإذا تكرر الخطأ تواصل مع مدير النظام.';
}
