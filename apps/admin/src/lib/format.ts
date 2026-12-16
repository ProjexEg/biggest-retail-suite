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
