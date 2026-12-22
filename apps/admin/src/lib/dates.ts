/**
 * Dates a person types. The browser's own date field formats by the browser's locale, not by the page, so an
 * Arabic console on an English browser read mm/dd/yyyy. These helpers take the day the way people here write
 * it and hand the query the ISO day the native field used to produce.
 *
 * Writing a date OUT is not here any more: every screen and every printed document goes through
 * `lib/format`, so there is one shape in the console and it matches the paper.
 */
import { fmtDate, fmtDateTime } from './format';

const pad2 = (n: number) => String(n).padStart(2, '0');

/** ISO day -> what the field shows: 2026-12-09 -> 09/12/2026 */
export const toDisplay = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? `${m[3]}/${m[2]}/${m[1]}` : iso; };

/** True only for the shape the panels hand the database: a real ISO day, never an empty or half-typed one. */
export const isIsoDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Accepts dd/mm/yyyy, d/m/yyyy, dd-mm-yyyy, dd.mm.yyyy and yyyy-mm-dd; returns the ISO day or null. */
export const parseDay = (raw: string): string | null => {
  const t = raw.trim().replace(/[\s.\-]+/g, '/');
  let y = 0, mo = 0, d = 0;
  let m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(t);
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else {
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(t);
    if (!m) return null;
    d = +m[1]; mo = +m[2]; y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
  }
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null; // 31/02 and friends
  return `${y}-${pad2(mo)}-${pad2(d)}`;
};

/**
 * A date and time the way the console writes them: 18/12/2026 5:17 م. Kept as the name the screens already
 * import; the shape itself lives in `lib/format` so a screen and a printed invoice cannot drift apart.
 */
export function dateTimeText(value: unknown): string {
  return fmtDateTime(value);
}

/** The same date without the time: 18/12/2026. */
export function dateText(value: unknown): string {
  return fmtDate(value);
}
