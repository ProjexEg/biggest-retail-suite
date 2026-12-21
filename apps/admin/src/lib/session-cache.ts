/**
 * The console already knows who is signed in from the last time it opened; it should not have to ask the network again
 * before it can draw the sidebar.
 *
 * A stored session that needs refreshing left the console on «جارٍ التحقق من الجلسة…» for the length of that refresh -
 * measured at 45 seconds on a cold start - and then drew a sidebar the browser could have drawn from what it saved the
 * first time the person signed in. The profile is that answer: the id, the company, the branch and the role the screens
 * are filtered by. It is kept here, rendered immediately, and replaced the moment the server answers.
 *
 * What is stored is not a credential: no token, no email. The display name is kept only because the topbar draws its
 * first letter in the same frame; a wrong name cannot sign anyone in. A wrong cache cannot sign anyone in - the session
 * still has to answer, and an answer with no session clears it.
 */
export const PROFILE_CACHE_KEY = 'biggest.admin.profile.v1';
export const PROFILE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type CachedProfile = {
  id: string;
  company_id: string;
  branch_id: string | null;
  role: string;
  /** The chip in the topbar draws the first letter of it, so the frame needs it to render without the network. */
  full_name: string;
  savedAt: number;
};

type StorageLike = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };

const storageOf = (): StorageLike | null => {
  try {
    const store = (globalThis as any)?.localStorage;
    if (!store || typeof store.getItem !== 'function') return null;
    return store as StorageLike;
  } catch {
    return null;
  }
};

/** The cached profile, or null when there is none, it is malformed, or it is older than the TTL. */
export function readCachedProfile(storage: StorageLike | null = storageOf(), now = Date.now()): CachedProfile | null {
  if (!storage) return null;
  let raw: string | null = null;
  try { raw = storage.getItem(PROFILE_CACHE_KEY); } catch { return null; }
  if (!raw) return null;
  let parsed: any;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const { id, company_id, role, savedAt } = parsed;
  if (typeof id !== 'string' || !id) return null;
  if (typeof company_id !== 'string' || !company_id) return null;
  if (typeof role !== 'string' || !role) return null;
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) return null;
  if (now - savedAt > PROFILE_CACHE_TTL_MS) return null;
  return {
    id,
    company_id,
    branch_id: typeof parsed.branch_id === 'string' ? parsed.branch_id : null,
    role,
    full_name: typeof parsed.full_name === 'string' ? parsed.full_name : '',
    savedAt,
  };
}

export function saveCachedProfile(profile: any, storage: StorageLike | null = storageOf(), now = Date.now()): void {
  if (!storage || !profile || typeof profile.id !== 'string' || typeof profile.company_id !== 'string' || typeof profile.role !== 'string') return;
  const entry: CachedProfile = {
    id: profile.id,
    company_id: profile.company_id,
    branch_id: typeof profile.branch_id === 'string' ? profile.branch_id : null,
    role: profile.role,
    full_name: typeof profile.full_name === 'string' ? profile.full_name : '',
    savedAt: now,
  };
  try { storage.setItem(PROFILE_CACHE_KEY, JSON.stringify(entry)); } catch { /* a full or blocked store is not a failure */ }
}

export function clearCachedProfile(storage: StorageLike | null = storageOf()): void {
  if (!storage) return;
  try { storage.removeItem(PROFILE_CACHE_KEY); } catch { /* nothing to do */ }
}
