/**
 * Asking again for a permission that ran out.
 *
 * The screen listed every request a person had made and nothing else: an expired grant sat there with no way to ask
 * for it again, so the person had to retype the permission and the reason from memory. A renewal is the same request
 * with the same permission and the same words, and it goes through the same database function, so the manager still
 * decides it.
 */
export function canRenewGrant(status: string | null | undefined): boolean {
  return ['expired', 'used'].includes(String(status || ''));
}

/** The reason a renewal carries: the original one when it says enough, otherwise a sentence that does. */
export function renewReason(previous: unknown): string {
  const text = String(previous || '').trim();
  return text.length >= 8 ? `تجديد: ${text}` : 'تجديد طلب صلاحية انتهت مدتها.';
}
