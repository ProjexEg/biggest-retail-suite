// Pages that ask for one capped page of the catalogue have to say when there is more.
//
// The API answers sixty pieces in one page (`STORE_PAGE_MAX`). The offers page asked for exactly sixty and then printed
// «القطع اللي عليها خصم دلوقتي» over whatever arrived: a shop running a sale on more than sixty pieces showed sixty and
// never said so, and the customer had no way to know the rest existed. It now reads the total the same answer carries
// and names the difference.
//
// This reads the source, so a rewrite that drops the count fails here instead of quietly going back to a page that
// contradicts its own heading.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../app/offers/page.tsx', import.meta.url), 'utf8');

test('the offers page reads the total the catalogue answers with', () => {
  assert.match(page, /const \{[^}]*\btotal\b[^}]*\} = await getServerStoreData/, 'the capped page needs the total beside it');
});

test('the offers page says how many offers it is not showing', () => {
  assert.match(page, /const moreOffers = Math\.max\(0, Number\(total \|\| 0\) - offers\.length\)/);
  assert.match(page, /\{moreOffers > 0 &&/, 'and draws that difference when it is not zero');
});
