// The two permission reads, once per browser session.
//
// `caller_permissions` and `effective_permissions` answer what the account may do. They do not change while the person
// is signed in, and they were read again on every reload and every navigation - two round trips before the sidebar
// could be drawn, at roughly a second each on this database. The answer is kept for the session and thrown away when a
// different account signs in.
type Perms = string[];

const key = (kind: string, userId: string) => `biggest.perms.${kind}.${userId}`;

export function readSessionPerms(kind: 'caller' | 'effective', userId: string): Perms | null {
  try {
    const raw = window.sessionStorage.getItem(key(kind, userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch { return null; }
}

export function writeSessionPerms(kind: 'caller' | 'effective', userId: string, perms: Perms) {
  try { window.sessionStorage.setItem(key(kind, userId), JSON.stringify(perms)); } catch { /* storage is a convenience */ }
}

export function clearSessionPerms() {
  try {
    for (const k of Object.keys(window.sessionStorage)) if (k.startsWith('biggest.perms.')) window.sessionStorage.removeItem(k);
  } catch { /* nothing to clear */ }
}
