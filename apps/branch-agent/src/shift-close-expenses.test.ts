// Closing the drawer subtracts the expenses recorded in the console. It never did: the sum read camelCase keys
// (amountMinor, occurredAt) from rows the mirror stores as amount_minor / created_at, and no row was ever mirrored
// at all, so the clause added nothing. A shop that records an expense in the console during the day closed short
// by that amount - a variance the cashier could not explain and the office could not see.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUERIES, expensesQuery } from './mirror.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const server = fs.readFileSync(path.join(here, 'server.ts'), 'utf8');

/** The columns the close reads out of each mirrored expense row. */
function closeKeys() {
  const line = server.split('\n').find((text) => text.includes('const mirroredExpenses'));
  assert.ok(line, 'the shift close still has an expenses clause');
  return [...line!.matchAll(/json_extract\(payload,'\$\.(\w+)'\)/g)].map((match) => match[1]);
}

test('the close reads the columns the mirror actually stores', () => {
  const keys = closeKeys();
  assert.ok(keys.length > 0, 'the close reads at least one column of the mirrored expense');
  const selection = expensesQuery('11111111-1111-1111-1111-111111111111').split('&')[0].replace(/^[^=]*=/, '');
  const selected = new Set(selection.split(','));
  for (const key of keys) {
    assert.ok(selected.has(key), `the close reads ${key}, but the mirror never asks the website for it`);
  }
});

test('expenses are mirrored for this branch, and the query is the one the schema test checks', () => {
  assert.ok(QUERIES.expenses !== undefined, 'expenses are part of the mirror');
  const branch = '11111111-1111-1111-1111-111111111111';
  assert.match(expensesQuery(branch), new RegExp(`branch_id=eq\\.${branch}`), 'a branch till mirrors its own expenses only');
  // No branch (a company-wide till) still mirrors, unscoped, rather than dropping the table.
  assert.ok(!expensesQuery('').includes('branch_id=eq.'), 'a company-wide till mirrors every branch');
  assert.match(expensesQuery(''), /limit=\d+/);
});
