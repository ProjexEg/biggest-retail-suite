/**
 * Keep the console's session warm, so opening it is not the moment the token expires.
 *
 * The slow first load was a token refresh happening inside getSession() on the way in. A refresh that runs while the
 * person is on another screen costs nothing; the same refresh on the way in costs the length of the call.
 *
 * Two rules, both cheap:
 *  - before a call that needs a session, if the access token expires within five minutes, refresh it now;
 *  - every few minutes while the tab is visible, do the same check, so the token is renewed before it is needed.
 *
 * The refresh is a promise the caller can ignore: if it fails the session is simply left as it was, and the next call
 * deals with it the way it always did.
 */
export const REFRESH_MARGIN_MS = 5 * 60 * 1000;
export const KEEPALIVE_INTERVAL_MS = 4.5 * 60 * 1000;

/** The expiry of a JWT access token in milliseconds, or null when the token cannot be read. */
export function tokenExpiryMs(accessToken: unknown): number | null {
  if (typeof accessToken !== 'string' || !accessToken) return null;
  const parts = accessToken.split('.');
  if (parts.length < 2) return null;
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload?.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** True when the token is inside the refresh margin - or when it cannot be read, which is not a reason to keep it. */
export function needsRefresh(expiresAtMs: number | null, now = Date.now(), marginMs = REFRESH_MARGIN_MS): boolean {
  if (expiresAtMs === null) return true;
  return expiresAtMs - now <= marginMs;
}

type KeepaliveOptions = {
  getSession: () => Promise<any>;
  refresh: () => Promise<any>;
  now?: () => number;
  marginMs?: number;
  intervalMs?: number;
  setInterval?: (fn: () => void, ms: number) => any;
  clearInterval?: (handle: any) => void;
  isVisible?: () => boolean;
};

/**
 * Start the warm-up. Returns a stop function; call it when the screen goes away.
 * The returned object also exposes `tick`, so a caller (or a test) can run one check without waiting for the clock.
 */
export function startKeepalive(options: KeepaliveOptions) {
  const {
    getSession, refresh,
    now = () => Date.now(),
    marginMs = REFRESH_MARGIN_MS,
    intervalMs = KEEPALIVE_INTERVAL_MS,
    setInterval: schedule = (fn: () => void, ms: number) => setInterval(fn, ms),
    clearInterval: unschedule = (handle: any) => clearInterval(handle),
    isVisible = () => true,
  } = options;

  let stopped = false;
  let running: Promise<boolean> | null = null;

  const tick = async (): Promise<boolean> => {
    if (stopped || !isVisible()) return false;
    if (running) return running;
    running = (async () => {
      try {
        const answer = await getSession();
        const token = answer?.data?.session?.access_token;
        if (!token) return false;
        if (!needsRefresh(tokenExpiryMs(token), now(), marginMs)) return false;
        await refresh();
        return true;
      } catch {
        return false;
      } finally {
        running = null;
      }
    })();
    return running;
  };

  const handle = schedule(() => { void tick(); }, intervalMs);
  return {
    tick,
    stop() { stopped = true; unschedule(handle); },
  };
}
