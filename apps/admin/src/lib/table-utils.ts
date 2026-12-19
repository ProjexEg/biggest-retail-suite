// Pure helpers shared by ServerTable (kept free of React so they can be unit-tested).

export const CAIRO_TZ = 'Africa/Cairo';

/** UTC offset (minutes) of Africa/Cairo at the given instant — handles Egypt's DST rules through Intl instead of a fixed +2. */
function cairoOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: CAIRO_TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** ISO instant of 00:00 Cairo time on a `YYYY-MM-DD` date. */
export function cairoStartOfDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) throw new Error('INVALID_DATE');
  const guess = new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
  let offset = cairoOffsetMinutes(guess);
  let instant = new Date(guess.getTime() - offset * 60000);
  const corrected = cairoOffsetMinutes(instant); // the offset can differ at the DST boundary
  if (corrected !== offset) { offset = corrected; instant = new Date(guess.getTime() - offset * 60000); }
  return instant.toISOString();
}

/** ISO instant of 00:00 Cairo time on the day AFTER the given date (exclusive upper bound). */
export function cairoNextDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return cairoStartOfDay(`${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`);
}

/** Characters that make spreadsheet software execute a cell as a formula (CSV / formula injection). */
const FORMULA_START = /^[=+\-@\t\r]/;

/** One CSV cell, safe for Excel / Sheets: formulas are neutralised with a leading apostrophe, quotes/newlines escaped.
 *  Plain numbers (including negatives) are exported untouched so amounts stay numeric. */
export function csvCell(value: unknown): string {
  let s = value == null ? '' : String(value);
  const isPlainNumber = typeof value === 'number' || /^-?\d+(\.\d+)?$/.test(s);
  if (!isPlainNumber && FORMULA_START.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Arabic search input as a person actually pastes it: harakat, tatweel and the presentation marks that come with
 *  text copied from WhatsApp or Word are dropped, so «بَلِيزر» and «بلـيزر» both find «بليزر» instead of returning an
 *  empty list. Only the typed term is normalised; the stored names are already plain. */
export function stripArabicMarks(value: string): string {
  return value.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '');
}

/** The same fold the database applies in models.name_normalized / customers.name_normalized / profiles.full_name_normalized:
 *  harakat, tatweel and the presentation marks dropped, then أ إ آ ٱ ى ة folded to ا ا ا ا ي ه. The typed term and the
 *  stored name end up in the same shape, so «أوفر» finds «اوفر» and the other way round. */
export function foldArabic(value: string): string {
  const stripped = stripArabicMarks(value);
  return stripped.replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627').replace(/\u0649/g, '\u064A').replace(/\u0629/g, '\u0647');
}

/**
 * What actually goes to the server as a search term.
 *
 * A pasted cell can be a whole spreadsheet row - tabs, a name, a price, a note - and every one of those characters
 * ends up in a query string. The term is folded, stripped of the characters that mean something to PostgREST, and
 * cut at eighty characters: a search longer than that matches nothing a person meant, and it makes every request
 * that carries it heavier for no answer.
 */
export const SEARCH_TERM_LIMIT = 80;
export function safeSearch(value: string): string {
  // `_` is a single-character wildcard and `"` closes the quoted value PostgREST builds from the term; both would
  // let a typed name match rows it does not name, or end the filter early. The term is still cut at the length a
  // pasted spreadsheet row made necessary: stripping is not a reason to carry two hundred characters to the server.
  return foldArabic(value).replace(/[%,()*\\_"']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, SEARCH_TERM_LIMIT);
}

export function pageWindow(current: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const out: (number | '…')[] = [1];
  const from = Math.max(2, current - 1);
  const to = Math.min(total - 1, current + 1);
  if (from > 2) out.push('…');
  for (let p = from; p <= to; p += 1) out.push(p);
  if (to < total - 1) out.push('…');
  out.push(total);
  return out;
}

/** Reads EVERY row of a query in pages (PostgREST returns at most ~1000 rows per request, so a single `.select()` silently truncates).
 *  `page(from, to)` must run the same ordered query each time; order by a unique key. Throws instead of returning partial data. */
export async function fetchAllPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, pageSize = 1000, ceiling = 200_000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < ceiling; from += pageSize) {
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < pageSize) return out;
  }
  throw new Error(`عدد السجلات أكبر من ${ceiling.toLocaleString('en')}؛ استخدم جدولًا بترقيم خادمي.`);
}
