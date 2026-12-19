// One way to write a number in the console, and the same way the paper writes it.
//
// The printed invoice has always used Western digits, while screens used Arabic-Indic ones, so the same
// figure read ١٢٧ on a table and 127 on the receipt the customer was holding. Every screen now formats
// through here: Western digits, thousands separator, currency on the same line.
const CAIRO_TZ = 'Africa/Cairo';
import { cairoStartOfDay } from './table-utils';

const INT = new Intl.NumberFormat('en-US');
const MONEY = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const fmt = (value: unknown): string => INT.format(Number(value ?? 0) || 0);
// Figures that carry a fraction (usage units, gigabytes): same Western digits, up to three decimals.
const DECIMAL = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
export const fmtDecimal = (value: unknown): string => DECIMAL.format(Number(value ?? 0) || 0);
export const fmtMoney = (minor: unknown): string => {
  const value = (Number(minor ?? 0) || 0) / 100;
  return `${Number.isInteger(value) ? INT.format(value) : MONEY.format(value)} ج.م`;
};

// ---- Dates and times -------------------------------------------------------------------------------
//
// Same principle as the numbers above, extended to time. Two rules:
//  - Latin digits, in the one shape the console and the paper both use: `18/12/2026 5:17 م`. A date and a
//    figure on the same row then agree, and a reprint reads exactly like the screen it came from.
//  - Cairo time: the company works on Cairo wall-clock, so a browser set to another zone must not
//    shift a shift time or a sale time by an hour.
const TZ = 'Africa/Cairo';
const DATE_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: true });
const DATE_ONLY = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const TIME_ONLY = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const TWO_DIGITS = new Intl.NumberFormat('en-US', { minimumIntegerDigits: 2, useGrouping: false });

const asDate = (value: unknown): Date | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const partsOf = (formatter: Intl.DateTimeFormat, date: Date): Record<string, string> =>
  Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));

const dayText = (date: Date): string => {
  const p = partsOf(DATE_ONLY, date);
  return `${p.day}/${p.month}/${p.year}`;
};

/** Date and time: «18/12/2026 5:17 م». */
export const fmtDateTime = (value: unknown, fallback = '—'): string => {
  const date = asDate(value);
  if (!date) return fallback;
  const p = partsOf(DATE_TIME, date);
  const hour = Number(p.hour) % 12 || 12;
  return `${p.day}/${p.month}/${p.year} ${hour}:${p.minute} ${p.dayPeriod === 'am' ? 'ص' : 'م'}`;
};

/** Date only: «18/12/2026». */
export const fmtDate = (value: unknown, fallback = '—'): string => {
  const date = asDate(value);
  return date ? dayText(date) : fallback;
};

/**
 * A calendar day stored as a plain date (`2026-12-17`). Read as midnight in Cairo, which is the clock the day was
 * stored on: the old version read noon in the browser's own timezone, so a date-only value could still land on the day
 * before or after for a browser far enough east or west of Cairo.
 */
export const fmtDay = (value: unknown, fallback = '—'): string => {
  if (value === null || value === undefined || value === '') return fallback;
  try {
    const date = asDate(cairoStartOfDay(String(value).slice(0, 10)));
    return date ? dayText(date) : fallback;
  } catch { return fallback; }
};

/** Time only, 24-hour clock: «17:05». */
export const fmtTime = (value: unknown, fallback = '—'): string => {
  const date = asDate(value);
  if (!date) return fallback;
  const p = partsOf(TIME_ONLY, date);
  return `${p.hour}:${p.minute}`;
};

/** The printed documents write a date exactly as the screen does, so a reprint matches what was reviewed. */
export const fmtLongDateTime = (value: unknown, fallback = '—'): string => fmtDateTime(value, fallback);

/** Today's calendar day in Cairo, as the `YYYY-MM-DD` a date input and a date column both take. A browser set to
 *  another timezone would otherwise file today's absence, or today's attendance, on the wrong day. */
export const cairoToday = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: CAIRO_TZ }).format(new Date());

/** Minutes since midnight on Cairo's clock, which is the clock a branch's opening window is written in. */
export const cairoMinutesOfDay = (): number => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: CAIRO_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  return Number(parts.slice(0, 2)) * 60 + Number(parts.slice(3, 5));
};

/** Two-digit counter for timers: 09, 14, 60. */
export const fmtTwoDigits = (value: unknown): string => TWO_DIGITS.format(Number(value) || 0);
