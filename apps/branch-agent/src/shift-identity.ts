/**
 * Which shift id this till must work under.
 *
 * One shift per branch per day (0147). When the office already holds the branch's shift, that shift's id is the only
 * one the cloud will accept: a till that opened its own drawer - while the line was down, or before it could see the
 * other machine - carries an id the cloud never saw, and its close is refused as SHIFT_NOT_FOUND, so the drawer's
 * money never reaches the office. The till therefore adopts the office's id, at open and again at close, rather than
 * keeping one of its own.
 */
export function shiftIdToUse(localId: string, cloudOpen: { id?: unknown } | null | undefined): string {
  const cloudId = String((cloudOpen as { id?: unknown } | null | undefined)?.id ?? '').trim();
  return cloudId && cloudId !== String(localId) ? cloudId : String(localId);
}
