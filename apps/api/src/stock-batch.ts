/**
 * A catalogue page asks for the stock of every variant on it in one PostgREST filter, and that filter travels in the
 * request line. Sixty models carry about 1,260 variants, which is a 45 KB URL: the edge answers "Request headers too
 * large" and the whole page becomes CATALOG_UNAVAILABLE, at exactly the page size the API advertises as its maximum.
 * The list is split into batches small enough to travel, and the answers are merged.
 */
export const STOCK_ID_BATCH = 120;

export function batches<T>(items: T[], size: number = STOCK_ID_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
