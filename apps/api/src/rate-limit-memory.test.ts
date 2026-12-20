import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { hitRateLimit, limitForPath, RATE_LIMIT_MAX_KEYS } from './rate-limit.ts';

const here = dirname(fileURLToPath(import.meta.url));
let seq = 0;
const key = (name: string) => `${name}:${Date.now()}:${seq++}`;

test('a burst over the budget is refused, and the window lets it back in afterwards', async () => {
  const k = key('burst');
  let allowed = 0;
  for (let i = 0; i < 12; i++) if (await hitRateLimit(k, 10, 60_000)) allowed++;
  assert.equal(allowed, 10);
  assert.equal(await hitRateLimit(k, 10, 60_000), false);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(await hitRateLimit(k, 10, 100), true);
});

test('a flood of invented keys no longer hands back the counter that is being enforced', async () => {
  // The map used to be emptied whole at 5000 keys, so 5000 made-up device tokens bought a clean slate for the order
  // and the tracking budgets. Past the ceiling only the keys that went quietest are dropped now.
  const guarded = key('guarded');
  for (let i = 0; i < 3; i++) assert.equal(await hitRateLimit(guarded, 3, 60_000), true);
  for (let i = 0; i < RATE_LIMIT_MAX_KEYS + 10; i++) {
    await hitRateLimit(`flood:${i}:${seq++}`, 60, 60_000);
    if (i % 100 === 0) await hitRateLimit(guarded, 3, 60_000);
  }
  assert.equal(await hitRateLimit(guarded, 3, 60_000), false);
  assert.equal(await hitRateLimit(key('after-the-flood'), 60, 60_000), true);
});

test('the budgets per path are the ones the routes had before', () => {
  assert.deepEqual(limitForPath('/v1/sync/pull'), { perIp: 300, perDevice: 600, windowMs: 60_000 });
  assert.deepEqual(limitForPath('/v1/store/orders'), { perIp: 30, perDevice: 30, windowMs: 60_000 });
  assert.deepEqual(limitForPath('/v1/store/order-status'), { perIp: 30, perDevice: 30, windowMs: 60_000 });
  assert.deepEqual(limitForPath('/v1/admin/staff/credentials'), { perIp: 10, perDevice: 10, windowMs: 60_000 });
  assert.deepEqual(limitForPath('/v1/server-operator/reset-password'), { perIp: 10, perDevice: 10, windowMs: 60_000 });
  assert.deepEqual(limitForPath('/v1/admin/models/m1'), { perIp: 240, perDevice: 240, windowMs: 60_000 });
});

test('the four sensitive counters still refuse at their own tighter limits', async () => {
  // The route-level counters, as the routes call them: order creation 5/min, order tracking 8/min, import 10/min.
  const cases: Array<[string, number]> = [['store', 5], ['order-track', 8], ['import', 10]];
  for (const [name, max] of cases) {
    const k = key(name);
    let allowed = 0;
    for (let i = 0; i < max + 2; i++) if (await hitRateLimit(k, max, 60_000)) allowed++;
    assert.equal(allowed, max, name);
  }
  // Staff credentials carry their budget through limitForPath, applied per IP and per device.
  const budget = limitForPath('/v1/admin/staff/credentials');
  let allowed = 0;
  const k = key('credentials');
  for (let i = 0; i < budget.perIp + 2; i++) if (await hitRateLimit(k, budget.perIp, budget.windowMs)) allowed++;
  assert.equal(allowed, budget.perIp);
});

test('no source file or the worker config refers to KV any more', () => {
  const forbidden = [/\bkv_namespaces\b/, /\bRATE_LIMIT\b/, /\bKV\b/, /env\.KV/];
  const files = readdirSync(here).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  files.push('../wrangler.toml');
  for (const f of files) {
    // Comments may explain the history; only code and config are checked.
    const raw = readFileSync(join(here, f), 'utf8');
    const text = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter((line) => !/^\s*(\/\/|#)/.test(line))
      .join('\n');
    for (const pattern of forbidden) {
      assert.equal(pattern.test(text), false, `${f} still matches ${pattern}`);
    }
  }
});
