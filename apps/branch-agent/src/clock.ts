// What time it is, when the PC's clock is wrong.
//
// A till whose clock is an hour out writes every sale into the wrong day: the shop's report for
// today is short, and yesterday's grows after the shop has already been counted. The PC is not a
// reliable clock, so the till measures the difference against the server it talks to and applies it
// to everything it records. When there is no server to ask, it uses the PC's clock as before.
import { db } from './db.js';
import { syncBaseUrl } from './config.js';

const KEY = 'clock_offset_ms';
const state = (key: string) => (db.prepare('select value from sync_state where key=?').get(key) as any)?.value as string | undefined;

/** Called with the Date header of every answer the server gives. */
export function noteServerTime(httpDate: string | null | undefined) {
  if (!httpDate) return;
  const server = Date.parse(httpDate);
  if (!Number.isFinite(server)) return;
  const measured = server - Date.now();
  // Under two minutes is the request itself, not a wrong clock. Above it, believe the server.
  const next = Math.abs(measured) > 120_000 ? Math.round(measured / 1000) * 1000 : 0;
  const previous = Number(state(KEY) || 0);
  if (Math.abs(next - previous) >= 60_000 || (next === 0 && previous !== 0)) {
    db.prepare('insert into sync_state(key,value) values(?,?) on conflict(key) do update set value=excluded.value').run(KEY, String(next));
  }
}

export function offsetMs(): number {
  if (process.env.BRANCH_CLOCK_CORRECTION === 'off') return 0;
  return Number(state(KEY) || 0);
}

/** Ask the server what time it is, before anything is written that depends on the answer. */
export async function measureFromServer(): Promise<number> {
  try {
    // The server this till actually reports to. On a shop LAN that is the local server, and asking the cloud for the
    // time meant a branch with no internet kept the wrong clock it was trying to correct.
    const base = syncBaseUrl();
    if (!base) return offsetMs();
    const response = await fetch(`${base}/health`, { method: 'GET', signal: AbortSignal.timeout(4_000) });
    noteServerTime(response.headers.get('date'));
  } catch { /* no line, no correction: the PC's clock is all we have */ }
  return offsetMs();
}

/** Keep the correction fresh: a clock that is put right must not leave a stale offset behind. */
export function startWatching(everyMs = 60_000) {
  const timer = setInterval(() => { void measureFromServer(); }, Math.max(15_000, everyMs));
  timer.unref?.();
  return timer;
}

/** The time a sale is recorded at: the PC's clock corrected by what the server said. */
export function now(): Date { return new Date(Date.now() + offsetMs()); }
export function nowIso(): string { return now().toISOString(); }
/** The instant the shop's day began, in the shop's own timezone. */
export function dayStart(): string { const d = now(); d.setHours(0, 0, 0, 0); return d.toISOString(); }
/** How far the PC's clock is from the server, in minutes, for the screen to say out loud. */
export function skewMinutes(): number { return Math.round(offsetMs() / 60_000); }
