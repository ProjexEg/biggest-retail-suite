// What the order tracker answers a customer. A wrong order number, a phone the form could not have sent, or a request
// that is missing a field are answers to a person typing, not a broken request. They come back as 200 with ok:false so a
// mistyped digit does not paint a red error in the browser console and the network log; the page reads the message and
// shows it. Rate limits and server failures keep their status codes, because those really are failures.
export type TrackingMiss = 'INVALID_TRACKING_REQUEST' | 'INVALID_PHONE' | 'ORDER_NOT_FOUND';

const MESSAGES: Record<TrackingMiss, string> = {
  INVALID_TRACKING_REQUEST: 'أدخل رقم الطلب ورقم الموبايل بشكل صحيح.',
  INVALID_PHONE: 'رقم الموبايل غير صحيح.',
  ORDER_NOT_FOUND: 'لم يتم العثور على طلب يطابق رقم الطلب ورقم الموبايل.',
};

export function trackingMiss(code: TrackingMiss) {
  return { ok: false as const, error: code, message: MESSAGES[code] };
}
