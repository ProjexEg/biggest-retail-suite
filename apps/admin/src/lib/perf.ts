/**
 * How long the console's requests actually take.
 *
 * A screen that takes a minute is a screen nobody uses, and until now the console could not say where the minute
 * went: the database answers these queries in milliseconds, so the time is spent on the wire, in a request that
 * never answers, or in a queue of requests nobody asked for. Every request the client makes is timed here, and the
 * last few dozen are readable from the browser console with `window.__biggestPerf()`.
 *
 * Nothing here changes what a request does: it wraps the fetch the client already uses, records the time, and hands
 * the response straight back.
 */

export type PerfEntry = { at: number; method: string; path: string; ms: number; status: number };

const LIMIT = 300;
const entries: PerfEntry[] = [];

/** The path without the origin or the query, so a summary groups by endpoint instead of by row id. */
export function perfPath(raw: string): string {
  try {
    const url = new URL(raw, 'http://localhost');
    return url.pathname;
  } catch {
    return raw.slice(0, 120);
  }
}

export function recordRequest(path: string, method: string, ms: number, status: number, now = Date.now()): void {
  entries.push({ at: now, method: method.toUpperCase(), path: perfPath(path), ms: Math.round(ms), status });
  if (entries.length > LIMIT) entries.splice(0, entries.length - LIMIT);
}

export type PerfSummary = {
  count: number;
  totalMs: number;
  slowest: PerfEntry | null;
  /** Paths that were asked for more than once, most repeated first: a screen that asks the same question five times
   *  is paying five times for one answer. */
  repeated: { path: string; count: number; totalMs: number }[];
  failures: number;
};

/** What the requests since `since` add up to, where `since` is a wall-clock instant (`Date.now()`). */
export function perfSummary(since = 0): PerfSummary {
  const window = entries.filter((entry) => entry.at >= since);
  const byPath = new Map<string, { count: number; totalMs: number }>();
  for (const entry of window) {
    const seen = byPath.get(entry.path) || { count: 0, totalMs: 0 };
    byPath.set(entry.path, { count: seen.count + 1, totalMs: seen.totalMs + entry.ms });
  }
  const repeated = [...byPath.entries()]
    .filter(([, value]) => value.count > 1)
    .map(([path, value]) => ({ path, count: value.count, totalMs: value.totalMs }))
    .sort((a, b) => b.count - a.count || b.totalMs - a.totalMs);
  const slowest = window.reduce<PerfEntry | null>((worst, entry) => (!worst || entry.ms > worst.ms ? entry : worst), null);
  return {
    count: window.length,
    totalMs: window.reduce((sum, entry) => sum + entry.ms, 0),
    slowest,
    repeated,
    failures: window.filter((entry) => entry.status === 0 || entry.status >= 400).length,
  };
}

/** The last requests, newest last. */
export function perfLog(): PerfEntry[] {
  return [...entries];
}

export function clearPerf(): void {
  entries.length = 0;
}
