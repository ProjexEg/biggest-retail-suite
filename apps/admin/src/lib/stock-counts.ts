/**
 * What a stock count row can honestly say.
 *
 * The counts screen reads a count and its lines in one query. When the lines do not come back - a policy that hides
 * them, a partial answer - the row still arrives, and its own totals (stale_lines, stale_max_diff) are zero because
 * they are written from those same lines. A screen that reads that zero as «مطابق» invents an answer: it tells the
 * office the shelf matched the system when it could not see the shelf at all. A count with no readable line is not a
 * count of nothing; it is a count this screen cannot report on.
 */
export type CountLine = { expected?: number | null; counted?: number | null; delta?: number | null; cloud_on_hand?: number | null };

const linesOf = (lines: unknown): CountLine[] | null => (Array.isArray(lines) ? (lines as CountLine[]) : null);

/** «3 سطر · 1 تعديل», or the plain statement that the lines did not arrive. */
export function countLinesText(lines: unknown): string {
  const rows = linesOf(lines);
  if (!rows || !rows.length) return 'مش قادر أقرأ سطور الجرد';
  return `${rows.length} سطر · ${rows.filter((row) => Number(row.delta) !== 0).length} تعديل`;
}

export type ShelfVerdict = { tone: 'grey' | 'amber' | 'green'; text: string };

/**
 * Whether the counted shelf matched the system. Unknown - never «مطابق» - when the lines are missing: the count's
 * own totals cannot answer for lines nobody could read.
 */
export function shelfVerdict(lines: unknown, staleLines: unknown, staleMaxDiff: unknown): ShelfVerdict {
  const rows = linesOf(lines);
  if (!rows || !rows.length) return { tone: 'grey', text: 'مش معروف — الأسطر مش مقروءة' };
  const stale = Number(staleLines ?? 0);
  if (!Number.isFinite(stale) || stale <= 0) return { tone: 'green', text: 'مطابق' };
  const diff = Number(staleMaxDiff ?? 0);
  return { tone: 'amber', text: `${stale} سطر · فرق ${diff > 0 ? '+' : ''}${diff}` };
}
