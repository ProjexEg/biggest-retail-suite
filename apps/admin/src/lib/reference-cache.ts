// The lists every screen shares - locations, branches, cashboxes, categories - kept for a minute.
//
// They are read once per console load and they change when somebody edits a branch, not while a person walks between
// screens. A minute of them is enough to stop paying a round trip each for data that is already on the screen, and any
// write in the console throws them away, so a saved change is visible on the next read.
type Payload = Record<string, unknown>;
type Entry = { at: number; data: Payload };

const TTL_MS = 60_000;
const store = new Map<string, Entry>();
const key = (userId: string) => `refs:${userId}`;

export function readReferenceCache(userId: string): Payload | null {
  const hit = store.get(key(userId));
  if (!hit) return null;
  if (Date.now() - hit.at > TTL_MS) { store.delete(key(userId)); return null; }
  return hit.data;
}

export function writeReferenceCache(userId: string, data: Payload) {
  store.set(key(userId), { at: Date.now(), data });
}

/** Any write: a branch, a cashbox or a category the person just saved may not sit behind a stale list. */
export function bustReferenceCache() {
  store.clear();
}
