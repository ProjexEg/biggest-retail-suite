// A 45-second copy of the overview, per person.
//
// The overview is fifteen aggregates over the company's sales, orders, expenses and stock, and the console re-asks for
// all of them every time somebody walks back to the first screen. The figures do not change by the second, so a copy
// that lives forty-five seconds is enough to make moving between screens instant - and it is thrown away the moment
// anything is written, so nobody reads a number older than their own last action.
//
// It is keyed by the person's own id as well as the range and the branch: a branch account's copy can never be handed
// to somebody else, and a company-wide account's copy can never be read by a branch.
type Entry = { at: number; data: unknown };
const TTL_MS = 45_000;
const store = new Map<string, Entry>();

export const overviewKey = (userId: string, from: string, to: string, branch: string | null) =>
  `${userId}|${from}|${to}|${branch || '-'}`;

export function readOverviewCache(key: string): unknown | null {
  const hit = store.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > TTL_MS) { store.delete(key); return null; }
  return hit.data;
}

export function writeOverviewCache(key: string, data: unknown) {
  store.set(key, { at: Date.now(), data });
}

/** A write anywhere in the console: no copy may outlive it. */
export function bustOverviewCache() {
  store.clear();
}
