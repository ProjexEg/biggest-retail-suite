// What the store is allowed to call in the browser.
//
// The shop is read on whatever phone the customer has, and two APIs the modern web hands out arrived after those
// phones did: `AbortSignal.any` (Chrome 116, Safari 17.4). It was used twice - once in the catalogue hook and once in
// the product page's stock refresh - and on an older browser the call throws instead of returning a signal. In the
// catalogue the page kept a server list while saying it was updating; in the product page the throw happened inside
// the effect, so the buy box went down with it. Both now use a controller with a plain `setTimeout` timeout, which
// every browser has.
//
// This test reads the source so the same call cannot come back quietly: it is a build-time rule, not a browser
// feature test, and it costs nothing to run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../', import.meta.url).pathname;

function sources(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, found);
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.test.ts')) found.push(path);
  }
  return found;
}

test('nothing in the store calls AbortSignal.any, which older phones do not have', () => {
  const offenders = sources(ROOT)
    .filter(path => /AbortSignal\.any\s*\(/.test(readFileSync(path, 'utf8')))
    .map(path => path.slice(ROOT.length));
  assert.deepEqual(offenders, [], `use a controller with setTimeout instead: ${offenders.join(', ')}`);
});

test('the stock refresh still gives up on its own', () => {
  const page = readFileSync(join(ROOT, 'components/pages/product-islands.tsx'), 'utf8');
  assert.match(page, /setTimeout\(\(\) => controller\.abort\(\), 12_000\)/, 'the availability request needs its own timeout');
  assert.match(page, /clearTimeout\(timeout\)/, 'and the timeout has to be cleared when the request settles');
});
