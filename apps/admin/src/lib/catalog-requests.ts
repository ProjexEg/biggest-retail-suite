import { workerFetch } from './authed-fetch';
const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8787').replace(/\/$/, '');

/** Only explicitly written messages cross from request handling into the UI. */
export class CatalogActionMessage extends Error {}
const messages: Record<string, string> = {
  AUTH_REQUIRED: 'سجّل الدخول من جديد ثم أعد المحاولة.',
  INVALID_SESSION: 'انتهت جلسة الدخول. سجّل الدخول من جديد ثم أعد المحاولة.',
  FORBIDDEN: 'حسابك لا يسمح بهذا التعديل. اطلب من مدير النظام مراجعة صلاحية تعديل المتجر.',
  PERMISSION_CHECK_FAILED: 'تعذر التحقق من صلاحيتك الآن. أعد المحاولة بعد قليل.',
  MODEL_NOT_FOUND: 'المنتج غير موجود. حدّث قائمة المنتجات واختره من جديد إن ظهر.',
  INVALID_PRODUCT_DETAILS: 'راجع اسم المنتج والرابط المختصر والسعر ووصف ظهوره في نتائج البحث، ثم احفظ مرة أخرى.',
  INVALID_COMPARE_PRICE: 'اكتب سعرًا قبل الخصم لا يقل عن سعر البيع، أو اتركه فارغًا.',
  INVALID_PRODUCT_PRICE: 'اكتب سعر بيع أكبر من صفر.',
  PRODUCT_DESCRIPTION_REQUIRED: 'أضف وصفًا للمنتج لا يقل عن 30 حرفًا ثم أعد النشر.',
  INVALID_CATEGORY: 'اختر تصنيفًا من تصنيفات الشركة.',
  BASE_PRICE_BELOW_VARIANTS: 'سعر المنتج أقل من أرخص مقاس. عدّل سعر المنتج أو سعر المقاس ثم احفظ.',
  PRODUCT_CATEGORY_REQUIRED: 'اختر تصنيفًا نشطًا وظاهرًا في المتجر ثم أعد النشر.',
  PRODUCT_NOT_READY: 'أضف صورة ومقاسًا ولونًا متاحين على الأقل، ثم أعد النشر.',
  INVALID_CATEGORY_DETAILS: 'راجع اسم التصنيف والرابط والصورة، ثم أعد المحاولة.',
  CATEGORY_SLUG_EXISTS: 'هذا الرابط مستخدم لتصنيف آخر. اختر رابطًا مختلفًا.',
  PRODUCT_SLUG_EXISTS: 'الرابط مستخدم لمنتج آخر. اكتب رابطًا مختصرًا مختلفًا.',
  RATE_LIMITED: 'محاولات كثيرة في وقت قصير. انتظر دقيقة ثم أعد المحاولة.',
  IMAGE_REQUIRED: 'اختر ملف صورة ثم أعد الرفع.',
  IMAGE_EMPTY: 'الصورة فارغة. اختر ملف صورة آخر.',
  IMAGE_TYPE_NOT_ALLOWED: 'اختر صورة بصيغة JPG أو PNG أو WebP.',
  IMAGE_CONTENT_INVALID: 'محتوى الملف غير صالح. احفظ الصورة مرة أخرى بصيغة JPG أو PNG أو WebP ثم ارفعها.',
  IMAGE_SIZE_INVALID: 'الصورة أكبر من الحجم المسموح. صغّرها أو اختر صورة أصغر ثم أعد الرفع.',
  IMAGE_LIMIT_UNAVAILABLE: 'تعذر التحقق من الحجم المسموح. أعد المحاولة بعد قليل.',
  PRODUCT_MEDIA_NOT_CONFIGURED: 'رفع الصور غير متاح الآن. تواصل مع مدير النظام.',
  STOREFRONT_MEDIA_NOT_CONFIGURED: 'رفع الصور غير متاح الآن. تواصل مع مدير النظام.',
  IMAGE_NOT_FOUND: 'الصورة غير موجودة. حدّث قائمة الصور.',
};
export function catalogFailure(payload: unknown, fallback: string): string {
  const value = payload as { error?: unknown; message?: unknown } | null;
  const code = typeof value?.error === 'string' ? value.error : '';
  if (code === 'IMAGE_SIZE_INVALID' && typeof value?.message === 'string') {
    const number = /أكبر من (?:الحد الأقصى للرفع \()?([1-9]|10) ميجابايت/.exec(value.message)?.[1];
    if (number) return `حجم الصورة أكبر من ${number} ميجابايت. صغّرها أو اختر صورة أصغر ثم أعد الرفع.`;
  }
  return Object.hasOwn(messages, code) ? messages[code] : fallback;
}

/**
 * @param timeoutMs how long this call may take. Pictures are the reason it is a parameter: a 4 MB upload on a shop's
 *   line needs more than the 30 seconds a JSON call gets, and a picture that timed out used to read as one that was
 *   never sent.
 */
export async function catalogRequest(db: any, path: string, init: RequestInit, fallback: string, timeoutMs = 30_000) {
  // The session is read at the moment of the request and refreshed once on a 401, so a token that turned over while
  // the dialog was open does not turn into a silent failed save.
  const { data, error } = await db.auth.getSession();
  if (error || !data?.session?.access_token) throw new CatalogActionMessage(messages.AUTH_REQUIRED);
  let response: Response;
  try {
    response = await workerFetch(db, `${API_BASE}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (cause) {
    console.error('[catalog] request failed', { path, method: init.method, cause });
    throw new CatalogActionMessage('تعذر الوصول للخادم. تحقق من اتصال الإنترنت ثم أعد المحاولة.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) {
    if (response.status >= 500 || !body?.error) console.error('[catalog] unexpected response', { path, status: response.status, requestId: response.headers.get('X-Request-Id'), code: body?.error });
    throw new CatalogActionMessage(catalogFailure(body, fallback));
  }
  return body;
}

export type CatalogMediaScope = 'catalog' | 'brand' | 'homepage' | 'seo';
export async function validateCatalogImage(db: unknown, file: File, settingKey: CatalogMediaScope) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type.toLowerCase())) throw new CatalogActionMessage(messages.IMAGE_TYPE_NOT_ALLOWED);
  if (!file.size) throw new CatalogActionMessage(messages.IMAGE_EMPTY);
  await catalogRequest(db, '/v1/admin/media/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settingKey, size: file.size, type: file.type }) }, 'تعذر فحص الصورة. أعد المحاولة بعد قليل.');
}
