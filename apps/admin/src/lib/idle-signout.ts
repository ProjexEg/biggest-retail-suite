'use client';
// A console left open on a shop desk is a signed-in session anyone walking past can use. The decision is thirty
// minutes: half an hour with no hand on the screen ends the session, and the sign-in card then says the session
// ended rather than looking like a first visit (session-end.ts). Activity is a pointer, a key, the wheel or a touch,
// never the clock alone - a person reading a report for ten minutes is not idle in the way this rule means.
//
// A tab that was hidden and comes back is checked at once rather than at the next tick, so the answer to "is this
// still mine" arrives with the screen, not thirty seconds later.

const EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

export const IDLE_SIGNOUT_MS = 30 * 60 * 1000;
export const IDLE_CHECK_MS = 30 * 1000;

/** True when the last sign of a person is at least `limitMs` behind now. */
export function idleExpired(lastActivityMs: number, nowMs: number = Date.now(), limitMs: number = IDLE_SIGNOUT_MS): boolean {
  if (!Number.isFinite(lastActivityMs) || !Number.isFinite(nowMs)) return false;
  return nowMs - lastActivityMs >= limitMs;
}

type IdleOptions = {
  signOut: () => void;
  limitMs?: number;
  checkMs?: number;
  now?: () => number;
  win?: any;
  doc?: any;
};

export type IdleWatch = { stop: () => void; touch: () => void; check: () => void };

/** Watch for a session nobody is using. `signOut` runs at most once, after the idle limit passed with no activity. */
export function startIdleSignout({
  signOut,
  limitMs = IDLE_SIGNOUT_MS,
  checkMs = IDLE_CHECK_MS,
  now = () => Date.now(),
  win = typeof window === 'undefined' ? null : window,
  doc = typeof document === 'undefined' ? null : document,
}: IdleOptions): IdleWatch {
  if (!win) return { stop: () => {}, touch: () => {}, check: () => {} };
  let last = now();
  let done = false;
  let timer: any = null;

  const cleanup = () => {
    for (const event of EVENTS) win.removeEventListener?.(event, touch);
    if (timer !== null) win.clearInterval?.(timer);
    doc?.removeEventListener?.('visibilitychange', onVisible);
  };
  const touch = () => {
    last = now();
  };
  const check = () => {
    if (done) return;
    if (!idleExpired(last, now(), limitMs)) return;
    done = true;
    cleanup();
    signOut();
  };
  const onVisible = () => {
    if (doc?.visibilityState === 'visible') check();
  };

  for (const event of EVENTS) win.addEventListener?.(event, touch, { passive: true });
  timer = win.setInterval ? win.setInterval(check, checkMs) : null;
  doc?.addEventListener?.('visibilitychange', onVisible);

  return {
    stop: () => {
      done = true;
      cleanup();
    },
    touch,
    check,
  };
}
