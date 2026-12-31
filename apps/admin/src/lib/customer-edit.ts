import { normalizeEgypt } from './phone';

/**
 * Editing a customer.
 *
 * The customers screen could add a customer and could not change one: a phone typed wrong, or a governorate that
 * arrived as a guess, stayed wrong for ever and the row did not even open. The edit is held to the same rules the
 * insert is, and the row is read back afterwards, because an update that matched no row answers no error at all.
 */
export type CustomerDraft = { name: string; phone: string; governorate: string };

export function customerProblem(draft: CustomerDraft): string | null {
  if (draft.name.trim().length < 2) return 'اكتب اسم العميل (حرفين على الأقل).';
  if (normalizeEgypt(draft.phone).length < 12) return 'راجع رقم الهاتف: ١١ رقمًا يبدأ بـ 01، أو رقم دولي كامل.';
  return null;
}

/** The columns the row is written with, from what the person typed. */
export function customerPatch(draft: CustomerDraft) {
  const phone = normalizeEgypt(draft.phone);
  return {
    name: draft.name.trim(),
    phone_normalized: phone,
    phone_last4: phone.slice(-4),
    governorate: draft.governorate.trim() || null,
  };
}

/** The field that came back different, or null when the row holds what was sent. */
export function customerNotStored(row: Record<string, any> | null, draft: CustomerDraft): string | null {
  if (!row) return 'العميل';
  const sent = customerPatch(draft);
  if (String(row.name || '') !== sent.name) return 'الاسم';
  // The full number is no longer a column the console may read (0315): the row is checked on the four digits it does
  // carry, which is the part that identifies the person on this screen.
  if (String(row.phone_last4 || '') !== sent.phone_last4) return 'الهاتف';
  if ((row.governorate || null) !== sent.governorate) return 'المحافظة';
  return null;
}
