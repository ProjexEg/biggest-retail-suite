/** Arabic names for the permission keys the database stores. Internal keys are never rendered as labels. */
export const PERMISSION_LABELS: Record<string, string> = {
  'attendance.dispute_decide': 'اعتماد اعتراض حضور',
  'attendance.edit_closed_month': 'تعديل شهر حضور مغلق',
  'attendance.generate_absences': 'توليد الغياب التلقائي',
  'attendance.leave_decide': 'اعتماد طلبات الإجازة',
  'attendance.manage': 'إدارة الحضور',
  'attendance.recalculate': 'إعادة حساب النقاط',
  'attendance.view_all': 'عرض حضور كل الفروع',
  'audit.view': 'عرض سجل النشاط',
  'backup.restore': 'استعادة نسخة احتياطية',
  'catalog.manage': 'إدارة الكتالوج',
  'catalog.view': 'عرض الكتالوج',
  'code.template.structure': 'تغيير بنية قالب الأكواد',
  'customers.export': 'تصدير بيانات العملاء',
  'customers.create': 'إضافة عميل',
  'customers.manage': 'إدارة العملاء',
  'customers.merge': 'دمج ملفات العملاء',
  'device.register': 'تسجيل جهاز فرع',
  'devices.manage': 'إدارة أجهزة الفروع',
  'finance.manage': 'إدارة الخزائن والمصروفات',
  'inventory.policy_change': 'تغيير سياسة المخزون',
  'invoice.template_change': 'تغيير قالب الفاتورة',
  'labels.design': 'تصميم ملصقات المنتجات',
  'orders.manage': 'إدارة الطلبات الإلكترونية',
  'orders.verify_payment': 'تأكيد دفع الطلبات',
  'price.change_large': 'تغيير سعر بفارق كبير',
  'record.delete': 'حذف سجل',
  'reports.view': 'عرض التقارير',
  'roles.manage': 'إدارة الأدوار والصلاحيات',
  'sales.create': 'إنشاء فاتورة',
  'sales.return': 'تسجيل المرتجعات',
  'sales.view': 'عرض الفواتير',
  'settings.attendance.accumulation': 'إعدادات تجميع الحضور',
  'settings.manage': 'إدارة الإعدادات',
  'settings.pos.max_discount_percent': 'أقصى خصم في نقطة البيع',
  'settings.returns.window_days': 'مدة الاسترجاع بالأيام',
  'shifts.force_close': 'إغلاق وردية جبريًا',
  'shifts.review': 'مراجعة الورديات',
  'staff.admin_manage': 'إدارة حسابات الموظفين',
  'staff.manage': 'إدارة الموظفين',
  'branches.view': 'عرض الفروع',
  'stock.adjust': 'تسوية المخزون',
  'stock.intake': 'إدخال بضاعة',
  'stock.transfer': 'تحويل بين الفروع',
  'storefront.branches': 'تحرير بيانات الفروع في المتجر',
  'storefront.brand': 'تحرير هوية البراند',
  'storefront.catalog': 'تحرير الكتالوج في المتجر',
  'storefront.contact': 'تحرير بيانات التواصل',
  'storefront.homepage': 'تحرير الصفحة الرئيسية',
  'storefront.manage': 'إدارة المتجر الإلكتروني',
  'storefront.marketing': 'تحرير إعدادات التسويق',
  'storefront.navigation': 'تحرير قائمة التنقل',
  'storefront.policies': 'تحرير سياسات المتجر',
  'storefront.seo': 'تحرير بيانات SEO',
  'storefront.size_guide': 'تحرير دليل المقاسات',
  'storefront.theme': 'تحرير ألوان المتجر',
  'sync.resolve_conflicts': 'حل تعارضات المزامنة',
  'server.account_issue': 'إصدار حساب للسيرفر المحلي',
  'server.backup_restore': 'استرجاع نسخة من السيرفر المحلي',
  'server.backup_run': 'تشغيل النسخ الاحتياطي',
  'server.report_read': 'عرض تقارير السيرفر المحلي',
  'server.settings': 'تعديل إعدادات السيرفر المحلي',
  'sync.retry_outbox': 'إعادة إرسال المزامنة',
};
export const permissionLabel = (key: string) => Object.hasOwn(PERMISSION_LABELS, key) ? PERMISSION_LABELS[key] : 'صلاحية غير موثّقة';

export const PERMISSION_GROUPS = ['البيع والطلبات', 'البضاعة والمخزون', 'المتجر الإلكتروني', 'العملاء', 'الحسابات والتقارير', 'الفريق والحضور', 'إدارة النظام'] as const;
const groups = PERMISSION_GROUPS;
type PermissionInfo = { group: typeof groups[number]; meaning: string; sensitive?: string };
const detail: Record<string, PermissionInfo> = {};
const register = (n: number, rows: Record<string, [string, string?]>) => {
  for (const [key, [meaning, sensitive]] of Object.entries(rows)) detail[key] = { group: groups[n], meaning, sensitive };
};
register(0, {
  'sales.create': ['ينشئ فاتورة بيع جديدة ويسجّل الأصناف اللي اشتراها العميل.', 'الفاتورة تغيّر المخزون والمبلغ المسجّل في الوردية.'],
  'sales.view': ['يشوف فواتير البيع وتفاصيل الأصناف والأسعار فيها.'],
  'sales.return': ['يسجل إرجاع أو استبدال قطعة مرتبطة بفاتورة بيع.', 'المرتجع يغيّر المبلغ والمخزون.'],
  'orders.manage': ['يتابع طلبات الموقع ويغيّر حالة تجهيزها وشحنها وتسليمها.'],
  'orders.verify_payment': ['يؤكد أو يعدّل حالة دفع الطلب الإلكتروني.', 'بيحدد إذا كان الطلب محسوب كمدفوع.'],
  'price.change_large': ['يغيّر سعرًا أو يوافق على خصم يتعدّى الحد العادي.', 'بيغيّر المبلغ اللي بيدفعه العميل.'],
  'invoice.template_change': ['يغيّر شكل الفاتورة والبيانات اللي بتظهر فيها عند الطباعة.', 'التغيير يؤثر على الفواتير الجديدة والحقول الضريبية.'],
  'settings.pos.max_discount_percent': ['يحدد أكبر نسبة خصم مسموحة عند البيع من الكاشير.', 'الحد الجديد يؤثر على خصومات المبيعات القادمة.'],
  'settings.returns.window_days': ['يحدد عدد الأيام اللي يقدر فيها العميل يرجّع مشترياته.', 'يغيّر آخر موعد لقبول المرتجع.'],
});
register(1, {
  'catalog.manage': ['يدير الأصناف والأكواد والمقاسات والألوان في سجل البضاعة.'],
  'catalog.view': ['يفتح سجل البضاعة ويشوف الأصناف والأكواد والأسعار من غير تعديل.', 'التعديل محتاج صلاحية إدارة الكتالوج.'],
  'stock.intake': ['يسجل البضاعة اللي وصلت ويضيف كمياتها لرصيد المكان المستلم.'],
  'stock.transfer': ['يطلب أو يتابع نقل بضاعة بين المواقع المسموح له بها حسب دوره.'],
  'stock.adjust': ['يصحّح رصيد قطعة لو العدد الحقيقي مختلف عن المسجل.', 'التسوية تغيّر الرصيد الفعلي المسجّل.'],
  'inventory.policy_change': ['يختار من أنهي مخزون يبيع الموقع ومتى يحرّر الحجز.', 'يغيّر الرصيد المعروض ومكان الخصم من المخزون.'],
  'code.template.structure': ['يغيّر طريقة تكوين أكواد الأصناف والمقاسات والألوان.', 'الأكواد المستخدمة بالفعل تدخل في البيع والمخزون.'],
  'labels.design': ['يضبط شكل ملصق المنتج: الشعار والحقول اللي تظهر عليه وحجمه وخطه.', 'الملصقات المطبوعة بعد الحفظ تطلع بالشكل الجديد، وده بيغيّر ورق الفرع كلها.'],
});
register(2, {
  'storefront.manage': ['يفتح إدارة محتوى الموقع؛ بعض الأقسام تتطلب صلاحية تعديل منفصلة.'],
  'storefront.catalog': ['يعدّل بيانات وصور المنتجات والتصنيفات اللي تظهر على الموقع.'],
  'storefront.brand': ['يعدّل اسم البراند والشعار ووصفه على الموقع.'],
  'storefront.homepage': ['يغيّر الصورة الرئيسية والإعلان ورسائل الصفحة الرئيسية.'],
  'storefront.contact': ['يغيّر أرقام الاتصال وواتساب الطلبات وروابط التواصل.', 'الرقم الجديد يستقبل طلبات العملاء.'],
  'storefront.branches': ['يعدّل العناوين ومواعيد العمل اللي العميل يشوفها على الموقع.'],
  'storefront.navigation': ['يغيّر روابط القائمة أعلى صفحات الموقع وأسفلها.'],
  'storefront.size_guide': ['يعدّل جدول القياسات وطريقة اختيار المقاس.'],
  'storefront.seo': ['يغيّر العنوان والوصف والصورة في نتائج البحث ومعاينة الروابط.'],
  'storefront.theme': ['يغيّر ألوان واجهة الموقع.'],
  'storefront.policies': ['يغيّر ما يقرأه العميل عن الشحن والاستبدال والاسترجاع.', 'السياسة المعروضة بتأثر على قرارات الشراء والاسترجاع.'],
  'storefront.marketing': ['يضبط أدوات قياس الإعلانات وزيارات الموقع.', 'بيأثر على البيانات المرسلة لأدوات القياس.'],
});
register(3, {
  'customers.create': ['يضيف ملف عميل جديد ببيانات التواصل.', 'الملف بيربط الطلبات والمبيعات بالعميل.'],
  'customers.manage': ['يشوف ملفات العملاء ويحدّث بيانات التواصل المسموح له بها.'],
  'customers.export': ['ينزّل ملفًا يحتوي على بيانات العملاء.', 'الملف يتضمن بيانات شخصية ويمكن مشاركته خارج النظام.'],
  'customers.merge': ['يجمع ملفين لنفس العميل في ملف واحد.', 'الدمج يغيّر ارتباط البيانات والطلبات بملف العميل.'],
});
register(4, {
  'finance.manage': ['يسجل مصروفات وحركات الخزنة المسموح له بها.', 'التسجيل يغيّر رصيد الخزنة.'],
  'reports.view': ['يشوف ملخصات المبيعات والمخزون في حدود الفرع أو الشركة حسب دوره.'],
  'audit.view': ['يشوف مين عمل كل تغيير وإمتى في سجل النشاط.'],
  'shifts.review': ['يشوف تفاصيل تسجيل الوردية وإقفال الخزنة والفروق.'],
  'shifts.force_close': ['يقفل وردية مفتوحة بدل الموظف المسؤول عنها.', 'الإقفال يؤثر على الرصيد والفروق المسجلة.'],
});
register(5, {
  'staff.manage': ['يشوف ملفات الموظفين ويعدّل البيانات المسموح له بها.'],
  'branches.view': ['يفتح شاشة الفروع ويشوف بياناتها. التعديل يحتاج صلاحية الموظفين.'],
  'staff.admin_manage': ['ينشئ أو يعدّل حساب مدير نظام.', 'الحساب يقدر يدير أجزاء مهمة من النظام.'],
  'attendance.manage': ['يراجع ويدير تسجيلات الحضور والانصراف المتاحة له.'],
  'attendance.view_all': ['يشوف حضور وانصراف الموظفين في كل الفروع.'],
  'attendance.dispute_decide': ['يقبل أو يرفض اعتراض موظف على تسجيل حضوره.'],
  'attendance.edit_closed_month': ['يصحّح حضور موظف بعد إقفال الشهر.', 'التصحيح يؤثر على السجل والنقاط بعد الإقفال.'],
  'attendance.generate_absences': ['يسجل الغياب من المواعيد وحركات الحضور الموجودة.'],
  'attendance.leave_decide': ['يقبل أو يرفض طلبات الإجازة.'],
  'attendance.recalculate': ['يعيد حساب نقاط الحضور من الحركات والقواعد المعتمدة.'],
  'settings.attendance.accumulation': ['يغيّر طريقة حساب وتجميع نقاط الحضور.', 'قد تتغيّر النقاط اللي تظهر للموظفين.'],
});
register(6, {
  'roles.manage': ['يحدد أي شاشات وإجراءات مسموحة لكل دور حسب صلاحياته.', 'التغيير يوسّع أو يضيّق وصول الموظفين.'],
  'settings.manage': ['يفتح ويعدّل إعدادات التشغيل المسموح له بها.'],
  'settings.change': ['يطلب تصريحًا لتعديل إعداد من إعدادات الشركة.', 'بعض الإعدادات تغيّر طريقة التشغيل لكل الفروع.'],
  'device.register': ['يربط جهاز فرع جديد بالنظام.', 'الجهاز الجديد يقدر يرسل بيانات الفرع.'],
  'devices.manage': ['يشوف أجهزة الفروع ويدير اتصالها حسب صلاحياته.'],
  'sync.resolve_conflicts': ['يختار السجل اللي يعتمد لو اتسجلت نسختين مختلفتين.', 'القرار يحدد أي بيانات تظل معتمدة.'],
  'server.account_issue': ['يصدر حسابًا مخصصًا لتشغيل السيرفر المحلي.', 'الحساب الجديد يمكنه تشغيل أدوات السيرفر المحلي.'],
  'server.backup_restore': ['يسترجع نسخة بيانات من خلال السيرفر المحلي.', 'النسخة ممكن تستبدل بيانات أحدث.'],
  'server.backup_run': ['يشغّل أخذ نسخة احتياطية من السيرفر المحلي.'],
  'server.report_read': ['يشوف تقارير تشغيل السيرفر المحلي وحالة النسخ.'],
  'server.settings': ['يغيّر إعدادات تشغيل السيرفر المحلي.', 'التغيير قد يؤثر على اتصال الفروع أو النسخ الاحتياطي.'],
  'sync.retry_outbox': ['يعيد إرسال العمليات اللي لم تصل من جهاز الفرع.'],
  'backup.restore': ['يرجّع بيانات النظام لنسخة محفوظة.', 'الاستعادة ممكن تستبدل البيانات الأحدث.'],
  'record.delete': ['يحذف سجلًا أو يعدّل فاتورة سبق اعتمادها إذا سمح النظام.', 'العملية تمس السجل المعتمد.'],
});
PERMISSION_LABELS['settings.change'] = 'تعديل إعدادات الشركة';
export function permissionInfo(key: string): PermissionInfo {
  return Object.hasOwn(detail, key) ? detail[key] : { group: groups[6], meaning: 'وصف هذه الصلاحية غير متاح. راجع مدير النظام قبل تغييرها.' };
}
export function groupedPermissions(keys: string[]) {
  const unique = [...new Set(keys)];
  return PERMISSION_GROUPS.map(group => ({ group, keys: unique.filter(key => permissionInfo(key).group === group)
    .sort((a, b) => permissionLabel(a).localeCompare(permissionLabel(b), 'ar')) })).filter(group => group.keys.length);
}
