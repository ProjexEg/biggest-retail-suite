/**
 * What the till does with an event the office refused.
 *
 * A refusal used to mean one thing - retry in an hour - so an event the office will never accept was pushed again
 * every hour for as long as the machine lived. The shift collision made that visible: one shift per branch per day
 * (0147), so a second till that opened its own drawer is refused for good, and retrying it changes nothing.
 *
 * A permanent refusal is kept on the issues bar as 'rejected' and taken out of the retry loop. Everything else keeps
 * its hourly retry, because the office can still fix what stopped it: a missing cashbox, an unset branch location.
 */
export type Refusal = { reason: string; permanent: boolean };

/** Codes that no amount of waiting will turn into an acceptance. */
export const PERMANENT_REFUSALS = new Set([
  // The branch already has its one shift of the day open on another device.
  'SHIFT_ALREADY_OPEN',
  // The cloud has no handler for this kind of event: a newer till pushing something an older office never learned.
  'UNSUPPORTED_BRANCH_EVENT',
  // The paper and the numbers will not change by being sent again.
  'RETURN_QUANTITY_EXCEEDED',
  'SALE_NOT_FOUND',
  'SHIFT_NOT_FOUND',
]);

/** The refusals the office named in its answer, keyed by event id, each with the decision it earns. */
export function refusalOutcomes(entries: unknown[]): Map<string, Refusal> {
  const out = new Map<string, Refusal>();
  for (const entry of entries) {
    const row = entry as { eventId?: unknown; code?: unknown; reason?: unknown } | null;
    const id = String(row?.eventId || '').trim();
    if (!id) continue;
    // The code may carry a detail after a colon (UNSUPPORTED_BRANCH_EVENT:sale.posted); the rule is the first part.
    const code = String(row?.code || 'NOT_APPLIED').split(':')[0];
    out.set(id, { reason: String(row?.reason || 'NOT_APPLIED').slice(0, 200), permanent: PERMANENT_REFUSALS.has(code) });
  }
  return out;
}
