// What the operator reads when a request fails.
//
// Supabase answers an expired or tampered session with English protocol text — «JWT expired», «JWT cryptographic
// operation failed», «permission denied for table …» — and that used to land in the table's error bar verbatim. The
// person reading it needs to know what to do, so the protocol text is translated and the original is kept for the
// console.
//
// The database's own refusals arrive as short codes (FORBIDDEN_DESTINATION, INVALID_QUANTITY, …). They are translated
// here too, so one function serves every screen: this file is the single map, and a screen that keeps its own copy
// drifts away from it.
export function friendlyDbError(message: unknown): string {
  const raw = String(message ?? '').trim();
  const m = raw.toLowerCase();
  if (m.includes('jwt') || m.includes('not authenticated') || m.includes('401')) {
    return 'انتهت جلسة الدخول. سجّل الدخول من جديد ثم أعد المحاولة.';
  }
  if (m.includes('permission denied') || m.includes('42501') || m.includes('insufficient privilege')) {
    return 'حسابك لا يسمح بهذا الإجراء. اطلب من مدير النظام مراجعة صلاحيتك.';
  }
  if (!raw || raw === '[object Object]' || raw === 'undefined' || raw === 'null') {
    return 'تعذر تنفيذ الطلب. راجع البيانات وجرب تاني.';
  }
  if (m.includes('failed to fetch') || m.includes('networkerror') || m.includes('network request failed') || m.includes('fetch failed') || m.includes('load failed') || m.includes('timeout') || m.includes('aborted')) {
    return 'تعذر الوصول إلى الخادم. تحقق من الاتصال، وتأكد من نتيجة العملية قبل إعادة الحفظ حتى لا تتكرر.';
  }
  // A branch code that came out empty or too short after the server strips everything but A-Z0-9_-.
  if (m.includes('invalid_branch_details')) {
    return 'كود الفرع لازم يكون حروف إنجليزي أو أرقام (من 2 لـ20 حرف)، واسم الفرع من حرفين لـ100.';
  }
  // Two branches cannot share a code inside one company.
  if (m.includes('duplicate key') && m.includes('branches')) {
    return 'الكود ده مستخدم لفرع تاني — اختار كود مختلف.';
  }
  const map: Record<string, string> = {
    FORBIDDEN_DESTINATION: 'الفرع بيطلب لنفسه بس — لازم يكون المخزن المستلم هو مخزون فرعك.',
    TRANSFER_FROM_OWN_BRANCH: 'مش ممكن تطلب من نفس فرعك — اختار المخزن أو فرع تاني.',
    FORBIDDEN: 'مالكش صلاحية العملية دي.',
    INVALID_LOCATIONS: 'اختار مكان مرسل ومكان مستلم مختلفين.',
    INVALID_LINES: 'راجع الصنف والكمية قبل الحفظ.',
    INVALID_TRANSFER_LINE: 'الصنف أو الكمية مش صح.',
    INVALID_QUANTITY: 'الكمية مش صح.',
    INVALID_VARIANT: 'الصنف مش موجود أو متوقف.',
    INVALID_DOCUMENT_NUMBER: 'رقم المستند غير صالح.',
    MODEL_CODE_MUST_END_WITH_DIGITS: 'كود الموديل لازم ينتهي بأرقام — مثال: BG-0142.',
    ADJUSTMENT_BELOW_RESERVED_STOCK: 'الرصيد أقل من المحجوز — مش ممكن التسوية دي.',
    STOCK_ENTERS_AT_THE_WAREHOUSE: 'إدخال البضائع بيتسجل في المخزن الرئيسي بس. الفرع بياخد بضاعته بتحويل من المخزن أو من فرع تاني.',
    BRANCH_STOCK_INCREASE_IS_A_TRANSFER: 'مش ممكن تزوّد رصيد فرع بتسوية. الزيادة بتحصل بتحويل من المخزن الرئيسي أو من فرع تاني؛ التسوية في الفرع للعجز والتلف بس.',
    RETURN_QUANTITY_EXCEEDED: 'الكمية المرتجعة أكبر من اللي اتباع.',
    SALE_NOT_RETURNABLE: 'الفاتورة دي مش قابلة للاسترجاع.',
    SALE_VOIDED: 'الفاتورة دي ملغاة — المخزون رجع والخزنة اتظبطت وقت الإلغاء، فمفيش مرتجع عليها.',
    RETURN_WINDOW_EXPIRED: 'فات الفترة المسموح بيها للاسترجاع على الفاتورة دي. راجع مدة الاسترجاع في الإعدادات.',
    SHIFT_REQUIRED: 'مفيش وردية مفتوحة على الفرع ده — افتح وردية الأول وبعدها سجّل المرتجع.',
    SHIFT_ALREADY_TODAY: 'وردية النهارده اتفتحت واتقفلت بالفعل، والنظام بيسمح بوردية واحدة في اليوم. راجع مدير النظام لو محتاج ترجّع الوردية.',
    SHIFT_ALREADY_OPEN: 'فيه وردية مفتوحة بالفعل للفرع ده النهارده.',
    FORBIDDEN_BRANCH: 'الوردية دي بتاعة فرع تاني — مش من صلاحيتك.',
    CASHBOX_NOT_CONFIGURED: 'الفرع ده مالوش خزنة مفعّلة — كلم الأدمن قبل ما تسجّل مرتجع كاش.',
    INVALID_TRANSFER_STATE: 'حالة التحويل مش بتسمح بالخطوة دي — اعمل تحديث للصفحة.',
    FORBIDDEN_NOT_SENDER: 'التحويل ده مش صادر من مكانك — الاعتماد والإرسال من ناحية المرسل بس.',
    TRANSFER_MUST_BE_APPROVED_FIRST: 'التحويل لازم يتعتمد الأول قبل الإرسال.',
    TRANSFER_NOT_IN_TRANSIT: 'التحويل مش في حالة بتسمح بالخطوة دي — اعمل تحديث للصفحة.',
    INSUFFICIENT_STOCK: 'الرصيد مش كافي في المكان المرسل.',
    BRANCH_LOCATION_MISSING: 'فرعك مالوش مخزن متسجل — كلم الأدمن.',
    RATE_LIMITED: 'محاولات كتير في وقت قصير — استنى شوية وجرب تاني.',
  };
  for (const key of Object.keys(map)) if (raw.toUpperCase().includes(key)) return map[key];
  if (raw) console.error('[admin] database request failed', raw);
  return 'تعذر تنفيذ الطلب. أعد المحاولة، وإذا تكرر الخطأ تواصل مع مدير النظام.';
}
