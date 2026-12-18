// One way to write a number in the console, and the same way the paper writes it.
//
// The printed invoice has always used Western digits, while screens used Arabic-Indic ones, so the same
// figure read ١٢٧ on a table and 127 on the receipt the customer was holding. Every screen now formats
// through here: Western digits, thousands separator, currency on the same line.
const INT = new Intl.NumberFormat('en-US');
const MONEY = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const fmt = (value: unknown): string => INT.format(Number(value ?? 0) || 0);
export const fmtMoney = (minor: unknown): string => {
  const value = (Number(minor ?? 0) || 0) / 100;
  return `${Number.isInteger(value) ? INT.format(value) : MONEY.format(value)} ج.م`;
};

// ---- Dates and times -------------------------------------------------------------------------------
//
// Same principle as the numbers above, extended to time. Two rules:
//  - Western digits, Arabic month names: `ar-EG-u-nu-latn` keeps «١٧ ديسمبر ٢٠٢٦» readable in Arabic
//    while the digits stay Western, so a date and a figure on the same row agree.
//  - Cairo time: the company works on Cairo wall-clock, so a browser set to another zone must not
//    shift a shift time or a sale time by an hour.
const TZ = 'Africa/Cairo';
const LOCALE = 'ar-EG-u-nu-latn';
const DATE_TIME = new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' });
const DATE_ONLY = new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, dateStyle: 'medium' });
const LONG_DATE_TIME = new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, dateStyle: 'long', timeStyle: 'short' });
const TIME_ONLY = new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const TWO_DIGITS = new Intl.NumberFormat('en-US', { minimumIntegerDigits: 2, useGrouping: false });

const asDate = (value: unknown): Date | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/** Date and time, medium: «١٧ ديسمبر ٢٠٢٦، ٦:٤٥ م» with Western digits. */
export const fmtDateTime = (value: unknown, fallback = '—'): string => {
  const d = asDate(value);
  return d ? DATE_TIME.format(d) : fallback;
};

/** Date only, medium. */
export const fmtDate = (value: unknown, fallback = '—'): string => {
  const d = asDate(value);
  return d ? DATE_ONLY.format(d) : fallback;
};

/**
 * A calendar day stored as a plain date (`2026-12-17`). Read at Cairo noon so a date-only value never
 * slips to the day before in a browser sitting west of Cairo.
 */
export const fmtDay = (value: unknown, fallback = '—'): string => {
  if (value === null || value === undefined || value === '') return fallback;
  const d = asDate(`${String(value).slice(0, 10)}T12:00:00`);
  return d ? DATE_ONLY.format(d) : fallback;
};

/** Time only, 24-hour clock. */
export const fmtTime = (value: unknown, fallback = '—'): string => {
  const d = asDate(value);
  return d ? TIME_ONLY.format(d) : fallback;
};

/** Long form, used on printed documents. */
export const fmtLongDateTime = (value: unknown, fallback = '—'): string => {
  const d = asDate(value);
  return d ? LONG_DATE_TIME.format(d) : fallback;
};

/** Two-digit counter for timers: 09, 14, 60. */
export const fmtTwoDigits = (value: unknown): string => TWO_DIGITS.format(Number(value) || 0);
