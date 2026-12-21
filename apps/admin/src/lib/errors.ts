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
    // Returns and invoices.
    RETURN_EXCEEDS_SOLD: 'الكمية المرتجعة أكبر من اللي اتباع على الفاتورة دي.',
    RETURN_EXCEEDS_ON_HAND: 'مش ممكن ترجّع كمية أكبر من اللي في المخزن.',
    RETURN_EXCEEDS_DELIVERY: 'الكمية المرتجعة أكبر من الكمية المستلمة.',
    RETURN_SALE_NOT_FOUND: 'الفاتورة الأصلية مش موجودة في شركتك.',
    SALE_NOT_FOUND: 'الفاتورة مش موجودة في شركتك.',
    SALE_IS_VOID: 'الفاتورة دي ملغاة — مفيش مرتجع عليها.',
    SALE_NOT_IN_BRANCH: 'الفاتورة دي مش بتاعة فرعك.',
    POSTED_SALE_IS_IMMUTABLE: 'الفاتورة المرحّلة مش بتتعدل — سجّل مرتجع بدل التعديل.',
    RETURN_DOCUMENT_NO_EXISTS: 'رقم مستند المرتجع مستخدم بالفعل.',
    NO_RESERVATION_TO_RETURN: 'مفيش حجز على الطلب ده يترجع.',
    SALE_TOTAL_MISMATCH: 'إجمالي الفاتورة مش مطابق لبنودها.',
    TWO_DISCOUNTS_ON_ONE_INVOICE: 'مفيش خصمين على نفس الفاتورة.',
    PRICE_CHANGED: 'السعر اتغيّر — راجع الفاتورة قبل الحفظ.',
    // Shift and cash.
    OUTSIDE_BRANCH_HOURS: 'العملية دي متاحة داخل مواعيد عمل الفرع بس.',
    SHIFT_STILL_OPEN: 'الوردية لسه مفتوحة — اقفلها الأول.',
    SHIFT_ALREADY_CLOSED: 'الوردية مقفولة بالفعل.',
    SHIFT_CASHIER_INVALID: 'الوردية دي مش بتاعة الكاشير ده.',
    CASHBOX_REQUIRED: 'اختار الخزنة الأول.',
    CASHBOX_NOT_ACTIVE: 'الخزنة مش مفعّلة.',
    CASHBOX_NOT_FOUND: 'الخزنة مش موجودة.',
    INVALID_OPENING_CASH: 'النقدية الافتتاحية مش صح.',
    // Permissions and staff.
    GRANT_REQUIRED: 'العملية دي محتاجة موافقة مدير النظام (تصريح) الأول.',
    SUPER_ADMIN_REQUIRED: 'العملية دي للسوبر أدمن بس.',
    SUPER_ADMIN_IS_FIXED: 'دور السوبر أدمن ثابت ومش بيتعدل.',
    LAST_SUPER_ADMIN: 'مينفعش تشيل آخر سوبر أدمن في الشركة.',
    CANNOT_CHANGE_OWN_ROLE_OR_STATUS: 'مش ممكن تغيّر دورك أو توقف حسابك بنفسك.',
    CANNOT_CHANGE_OWN_ROLE: 'مش ممكن تغيّر دورك بنفسك.',
    CANNOT_DECIDE_OWN_REQUEST: 'مش ممكن توافق على طلبك بنفسك.',
    PROFILE_ALREADY_EXISTS: 'فيه حساب بنفس البريد الإلكتروني بالفعل.',
    STAFF_NOT_FOUND: 'الموظف مش موجود.',
    EMPLOYEE_HAS_NO_BRANCH: 'الموظف مش متسجل على فرع.',
    NO_BRANCH: 'الحساب ده مش متسجل على فرع.',
    BRANCH_REQUIRED: 'اختار الفرع.',
    BRANCH_NOT_FOUND: 'الفرع مش موجود.',
    UNKNOWN_BRANCH: 'الفرع مش موجود.',
    AUTHENTICATION_REQUIRED: 'لازم تسجّل الدخول الأول.',
    NOT_A_SERVER_OPERATOR: 'الحساب ده مش مسؤول سيرفر.',
    // Attendance.
    ALREADY_CLOCKED_IN: 'انت مسجّل حضور بالفعل — سجّل الانصراف الأول.',
    NOT_CLOCKED_IN: 'مفيش حضور متسجل، فمينفعش تسجّل انصراف.',
    FUTURE_TIME_NOT_ALLOWED: 'الوقت في المستقبل.',
    FUTURE_DATE_NOT_ALLOWED: 'التاريخ في المستقبل.',
    MONTH_CLOSED: 'الشهر مقفول — التعديل محتاج تصريح تعديل بعد الإغلاق.',
    MONTH_ALREADY_CLOSED: 'الشهر مقفول بالفعل.',
    MONTH_NOT_FINISHED: 'الشهر لسه مخلصش.',
    LEAVE_OVERLAP: 'فيه إجازة أو إذن متداخل مع الفترة دي.',
    ALREADY_DECIDED: 'الطلب اتحسم بالفعل.',
    DISPUTE_WINDOW_CLOSED: 'مدة الاعتراض على الحدث ده خلصت.',
    REASON_REQUIRED: 'اكتب السبب (٣ حروف على الأقل).',
    REASON_REQUIRED_FOR_MANUAL_TIME: 'التسجيل اليدوي لوقت فات محتاج سبب مكتوب.',
    INVALID_POINTS: 'النقاط لازم تكون بين -50 و50.',
    // Catalog and documents.
    INVALID_AMOUNT: 'المبلغ مش صح.',
    INVALID_PRICE: 'السعر مش صح.',
    INVALID_NAME: 'الاسم مش صح.',
    INVALID_FULL_NAME: 'الاسم الكامل مش صح.',
    INVALID_CATEGORY: 'التصنيف مش موجود أو متوقف.',
    INVALID_BARCODE: 'الباركود مش صح.',
    INVALID_SIZE: 'المقاس مش صح.',
    INVALID_COLOR_NAME: 'اسم اللون مش صح.',
    INVALID_MODEL_CODE_FOR_TEMPLATE: 'كود الموديل مش مطابق للقالب.',
    DUPLICATE_DOCUMENT_NUMBER: 'رقم المستند مستخدم بالفعل.',
    UNKNOWN_VARIANT: 'الصنف مش موجود.',
    VARIANT_NOT_FOUND: 'الصنف مش موجود.',
    MODEL_NOT_FOUND: 'الموديل مش موجود.',
    VARIANT_NOT_IN_RECEIPT: 'الصنف مش موجود في إذن الاستلام.',
    INVALID_RECEIVED_QUANTITY: 'الكمية المستلمة مش صح.',
    INVALID_UNIT_COST: 'تكلفة الوحدة مش صح.',
    // Orders.
    INVALID_ORDER_TRANSITION: 'حالة الطلب مش بتسمح بالخطوة دي.',
    INVALID_PAYMENT_TRANSITION: 'حالة الدفع مش بتسمح بالخطوة دي — راجع حالة الطلب.',
    PAYMENT_STATUS_VIA_VERIFICATION_ONLY: 'حالة الدفع بتتغيّر من شاشة التحقق بس.',
    PAYMENT_TOTAL_MISMATCH: 'المبلغ المدفوع مش مطابق لإجمالي الطلب.',
    ORDER_CANCELLED: 'الطلب ملغي.',
    ORDER_NOT_RESERVABLE: 'الطلب مش قابل للحجز في حالته دي.',
    ORDER_RESERVATION_EXPIRED: 'حجز الطلب انتهى — لازم يتجدد الأول.',
    ORDER_NOT_FOUND: 'الطلب مش موجود.',
    PAYMENT_EVIDENCE_REQUIRED: 'محتاج إثبات الدفع الأول.',
    REFUND_REQUIRED: 'لازم استرداد المبلغ قبل الإلغاء.',
    REFUND_PAYMENT_FIRST: 'اعمل استرداد الدفع الأول.',
    IDEMPOTENCY_CONFLICT: 'الطلب ده اتسجل قبل كده بمفتاح مختلف — اعمل تحديث للصفحة.',
    OFFLINE_LIMIT_EXCEEDED: 'الكمية أكبر من حد البيع دون اتصال.',
    // Settings and roles.
    INVALID_SETTING_VALUE: 'القيمة مش مناسبة لنوع الإعداد.',
    SETTING_OUT_OF_RANGE: 'القيمة خارج المدى المسموح.',
    UNKNOWN_SETTING: 'الإعداد مش موجود.',
    INVALID_PERIOD: 'الفترة مش صح.',
    RANGE_TOO_LARGE: 'المدى كبير — قلّل الفترة.',
    DATE_TOO_OLD: 'التاريخ قديم أكتر من المسموح.',
    INVALID_ROLE_NAME: 'اسم الدور مش صح.',
    INVALID_ROLE_KEY: 'كود الدور مش صح.',
    ROLE_KEY_EXISTS: 'كود الدور مستخدم بالفعل.',
    ROLE_IN_USE: 'الدور مستخدم — مينفعش تمسحه.',
    EMPTY_PERMISSION_SET: 'اختار صلاحية واحدة على الأقل.',
    INVALID_COMPANY: 'الشركة مش موجودة.',
    INVALID_DISCOUNT: 'الخصم مش صح.',
    // The return screen: the invoice the person confirmed is not the row the form was holding.
    INVOICE_CHANGED: 'الفاتورة اللي اتاختارت اتغيّرت قبل الحفظ — راجع رقم الفاتورة، واختارها تاني من القائمة.',
    SALE_NOT_CHOSEN: 'اختار الفاتورة الأول.',
    RETURN_LINES_REQUIRED: 'حدّد كمية لصنف واحد على الأقل.',
    // The sale carries the till's own clock; a sale dated days ahead is a clock that is wrong, not a sale.
    SALE_DATED_AHEAD: 'ساعة الجهاز مش مظبوطة — تاريخ الفاتورة بعد النهاردة بيوم كامل. ظبّط ساعة الجهاز وارجع احفظ الفاتورة.',
  };
  for (const key of Object.keys(map)) if (raw.toUpperCase().includes(key)) return map[key];
  if (raw) console.error('[admin] database request failed', raw);
  // A refusal the map does not know yet still carries its code: show it so the person can report the exact one.
  if (/^[A-Z][A-Z0-9_]{2,}$/.test(raw)) return `الخادم رفض العملية (${raw}). راجع البيانات، ولو اتكرر ابعت الكود ده لمدير النظام.`;
  return 'تعذر تنفيذ الطلب. أعد المحاولة، وإذا تكرر الخطأ تواصل مع مدير النظام.';
}
