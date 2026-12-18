/**
 * Dates a person types. The browser's own date field formats by the browser's locale, not by the page, so an
 * Arabic console on an English browser read mm/dd/yyyy. These helpers take the day the way people here write
 * it and hand the query the ISO day the native field used to produce.
 */
const pad2 = (n: number) => String(n).padStart(2, '0');

/** ISO day -> what the field shows: 2026-12-09 -> 09/12/2026 */
export const toDisplay = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? `${m[3]}/${m[2]}/${m[1]}` : iso; };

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
 * A date and time the way the console writes them: 18/12/2026 5:17 م. Day first, Latin digits, the same shape in
 * every table, card and receipt, so a screen never shows two date styles side by side.
 */
export function dateTimeText(value: unknown): string {
  if (!value) return '—';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  const hour24 = date.getHours();
  const hour = hour24 % 12 || 12;
  const suffix = hour24 < 12 ? 'ص' : 'م';
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${hour}:${pad(date.getMinutes())} ${suffix}`;
}

/** The same date without the time: 18/12/2026. */
export function dateText(value: unknown): string {
  if (!value) return '—';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}
