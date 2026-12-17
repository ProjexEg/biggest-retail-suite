const orderErrors: Record<string,string> = {
  RATE_LIMITED: 'محاولات كثيرة في وقت قصير. استنى دقيقة ثم أعد المحاولة.',
  INVALID_ORDER: 'راجع الاسم والعنوان وكميات القطع قبل تأكيد الطلب مرة أخرى.',
  INVALID_PHONE: 'اكتب رقم موبايل صحيح من 11 رقمًا، ثم أعد المحاولة.',
  INSUFFICIENT_STOCK: 'بعض القطع خلصت بالكميات المطلوبة. ارجع لحقيبة التسوق وقلّل الكمية أو احذف القطعة غير المتوفرة.',
  PRODUCT_NOT_FOUND: 'بعض القطع لم تعد متوفرة. افتح حقيبة التسوق وحدّثها قبل الطلب.',
  ORDER_NOT_PRICED: 'سعر إحدى القطع غير متاح حاليًا. تواصل مع خدمة العملاء قبل إعادة الطلب.',
  DUPLICATE_ORDER: 'قد يكون الطلب وصل بالفعل. تواصل مع خدمة العملاء للتأكد قبل إرسال طلب جديد.',
};
export function customerOrderError(code: unknown) {
  return typeof code === 'string' && Object.hasOwn(orderErrors, code) ? orderErrors[code] : 'لم يظهر تأكيد الطلب. أعد المحاولة من نفس الصفحة، أو تواصل مع خدمة العملاء للتأكد قبل إنشاء طلب جديد.';
}
