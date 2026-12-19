import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cairoNextDay, cairoStartOfDay, csvCell, pageWindow, safeSearch } from './table-utils';

test('CSV cells neutralise formula injection but keep numbers numeric', () => {
  for (const evil of ['=HYPERLINK("http://x","y")', '+1+1', '-2+3', '@SUM(A1)', '\tcmd', '\rcmd']) assert.ok(csvCell(evil).replace(/^"/, '').startsWith("'"), evil);
  assert.equal(csvCell(-250), '-250');
  assert.equal(csvCell('-12.50'), '-12.50');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('line1\nline2'), '"line1\nline2"');
});

test('Cairo day boundaries respect Egypt DST (UTC+2 winter, UTC+3 summer)', () => {
  assert.equal(cairoStartOfDay('2026-01-15'), '2026-01-14T22:00:00.000Z');
  assert.equal(cairoStartOfDay('2026-07-15'), '2026-07-14T21:00:00.000Z');
  assert.equal(cairoNextDay('2026-01-15'), '2026-01-15T22:00:00.000Z');
  assert.equal(cairoNextDay('2026-12-31'), cairoStartOfDay('2027-01-01'));
  assert.equal(cairoNextDay('2026-02-28'), cairoStartOfDay('2026-03-01'));
});

test('a date range is inclusive of the whole last day', () => {
  const from = Date.parse(cairoStartOfDay('2026-03-10')); const to = Date.parse(cairoNextDay('2026-03-10'));
  assert.ok(to - from >= 23 * 3600e3 && to - from <= 25 * 3600e3);
});

test('search text cannot break a PostgREST or() filter', () => {
  assert.equal(safeSearch(' a%,b(c)*d\\e '), 'a b c d e');
});

test('a pasted row is cut to a search term, not carried into the query', () => {
  // A spreadsheet cell pasted into a search box arrives with tabs, a price and a note attached. The whole thing
  // used to travel to the server on every keystroke pause.
  const pasted = 'SKU-0001\tمنتج رقم 1\t1200.00\tملاحظة\t' + 'x'.repeat(200);
  const term = safeSearch(pasted);
  assert.ok(term.length <= 80, 'the term is cut at eighty characters');
  assert.ok(term.startsWith('SKU-0001 منتج رقم 1'));
});

test('a wildcard or a quote in the typed term cannot widen or end the filter', () => {
  assert.equal(safeSearch('هودي_قطن'), 'هودي قطن');
  assert.equal(safeSearch('say "hi"'), 'say hi');
  assert.equal(safeSearch("it's"), 'it s');
});

test('page window always includes first, last, current and neighbours', () => {
  assert.deepEqual(pageWindow(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(pageWindow(10, 100), [1, '…', 9, 10, 11, '…', 100]);
  assert.deepEqual(pageWindow(1, 100), [1, 2, '…', 100]);
  assert.deepEqual(pageWindow(100, 100), [1, '…', 99, 100]);
});

import { fetchAllPages } from './table-utils';
test('fetchAllPages returns every row across page boundaries, with no duplicates', async () => {
  const all = Array.from({ length: 2503 }, (_, i) => ({ id: i }));
  let calls = 0;
  const rows = await fetchAllPages(async (from, to) => { calls++; return { data: all.slice(from, to + 1), error: null }; }, 1000);
  assert.equal(rows.length, 2503); assert.equal(new Set(rows.map((r) => r.id)).size, 2503); assert.equal(calls, 3);
});
test('fetchAllPages handles an exact multiple of the page size and propagates errors', async () => {
  const all = Array.from({ length: 2000 }, (_, i) => ({ id: i }));
  assert.equal((await fetchAllPages(async (f, t) => ({ data: all.slice(f, t + 1), error: null }), 1000)).length, 2000);
  await assert.rejects(() => fetchAllPages(async () => ({ data: null, error: { message: 'boom' } })), /boom/);
  await assert.rejects(() => fetchAllPages(async (f, t) => ({ data: all.slice(0, 5), error: null }), 5, 10), /أكبر من/);
});
