import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './index';
import { readStoreVisit } from './store-insights';
import { readProviderUsage, vercelMetrics } from './provider-usage';

const model = '44444444-4444-4444-8444-444444444444';
const company = '55555555-5555-4555-8555-555555555555';
const event = {
  id: '11111111-1111-4111-8111-111111111111',
  visitor: '22222222-2222-4222-8222-222222222222',
  visit: '33333333-3333-4333-8333-333333333333',
  entry: '/shop', path: '/products/قميص-١', product: model,
};
const req = (body: unknown) => new Request('http://worker.test/v1/store/insights', { method: 'POST', body: JSON.stringify(body) });
test('accepts an Arabic product route; rejects identifiers outside the schema, search queries and oversized input', async () => {
  assert.deepEqual(await readStoreVisit(req(event)), event);
  for (const bad of [{ ...event, entry: '/search?q=secret' }, { ...event, phone: '123' }, { ...event, path: '/shop' }, { ...event, product: undefined }, { ...event, entry: 'x'.repeat(2200) }]) {
    assert.equal(await readStoreVisit(req(bad)), undefined);
  }
});

test('public beacons are best effort, with the store origin and privacy signals checked before any DB read', async t => {
  const calls: { url: string; body?: unknown }[] = [];
  t.mock.method(globalThis, 'fetch', async (request: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(request), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response('', { status: 200 });
  });
  const send = (origin: string, privacy?: string) => worker.fetch(new Request('https://worker.test/v1/store/insights', {
    method: 'POST', headers: { Origin: origin, ...(privacy ? { 'Sec-GPC': privacy } : {}) }, body: JSON.stringify(event),
  }), { SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SECRET_KEY: 'local-only', STORE_COMPANY_ID: company, STORE_ORIGIN: 'https://store.test' });
  assert.equal((await send('https://different.test')).status, 204);
  assert.equal((await send('https://store.test', '1')).status, 204);
  assert.equal(calls.length, 0);
  assert.equal((await send('https://store.test')).status, 204);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /rpc\/record_store_visit_event$/);
  assert.deepEqual(calls[0].body, { p_company: company, p_id: event.id, p_visitor: event.visitor, p_visit: event.visit, p_entry: event.entry, p_path: event.path, p_product: model });
});

test('usage API refuses anonymous, admin, wrong-company and inactive calls before fetching providers', async t => {
  let role = 'admin'; let active = true; let profileCompany = company;
  let providerRequests = 0;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/auth/v1/user')) {
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer authenticated-user');
      return Response.json({ id: model });
    }
    if (url.pathname.endsWith('/rest/v1/profiles')) {
      assert.equal(url.searchParams.get('active'), 'eq.true');
      return Response.json(active ? [{ id: model, company_id: profileCompany, role, active }] : []);
    }
    providerRequests++;
    return new Response('pg_database_size_bytes{datname="postgres"} 3.2618163e+07');
  });
  const attempt = (token?: string) => worker.fetch(new Request('https://worker.test/v1/admin/provider-usage', { headers: token ? { Authorization: `Bearer ${token}` } : {} }), {
    SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SECRET_KEY: 'local-only', STORE_COMPANY_ID: company,
  });
  assert.equal((await attempt()).status, 401);
  assert.equal((await attempt('authenticated-user')).status, 403);
  role = 'super_admin'; profileCompany = model;
  assert.equal((await attempt('authenticated-user')).status, 403);
  profileCompany = company; active = false;
  assert.equal((await attempt('authenticated-user')).status, 403);
  assert.equal(providerRequests, 0);
  active = true;
  const result = await attempt('authenticated-user');
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal(providerRequests, 1);
  const json = await result.json() as { providers: { id: string; status: string }[] };
  assert.equal(json.providers.find(p => p.id === 'supabase')?.status, 'ok');
});

test('provider parser preserves timestamps and partial results without inventing missing figures', async t => {
  const account = '123456789abcdef0123456789abcdef0';
  const at = '2025-12-21T12:30:00Z';
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const host = new URL(String(input)).hostname;
    if (host === 'api.cloudflare.com') return new Response('', { status: 403 });
    if (host === 'test.supabase.co') return new Response('pg_database_size_bytes{datname="postgres"} 32000000\npg_database_size_bytes{datname="template1"} 7000000');
    assert.fail(`Unexpected usage request: ${host}`);
  });
  const result = await readProviderUsage({ SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SECRET_KEY: 'test', USAGE_CLOUDFLARE_ACCOUNT_ID: account, USAGE_CLOUDFLARE_R2_TOKEN: 'no-scope', USAGE_CLOUDFLARE_LAST_SNAPSHOT: JSON.stringify({ account, at, standardBytes: 121, infrequentBytes: 12, pendingBytes: 73 }), USAGE_VERCEL_HOBBY_DASHBOARD: 'https://vercel.com/example/~/usage' });
  assert.deepEqual(result.map(r => [r.id, r.status]), [['cloudflare', 'last_known'], ['supabase', 'ok'], ['vercel', 'not_supported']]);
  const [cf, sb] = result;
  assert.ok(cf.status === 'last_known' && sb.status === 'ok');
  assert.equal(cf.measuredAt, '2025-12-21T12:30:00.000Z');
  assert.equal(cf.metrics[0].value, 133);
  assert.equal(cf.needsReadToken, true);
  assert.equal(sb.metrics[0].value, 32_000_000);
});

test('Vercel FOCUS totals combine only matching usage SKU and unit, never cost or subscriptions', async t => {
  const row = { ChargeCategory:'Usage', SkuId:'sku1', SkuDescription:'Transfer', ConsumedUnit:'GB', ConsumedQuantity:1.25 };
  t.mock.method(globalThis, 'fetch', async () => new Response([
    row, { ...row, ConsumedQuantity: 0.75 }, { ...row, ConsumedUnit: 'MB' }, { ...row, ChargeCategory: 'Purchase' },
  ].map(value => JSON.stringify(value)).join('\n')));
  const metrics = await vercelMetrics({ SUPABASE_URL: '', USAGE_VERCEL_TEAM_ID:'team_example', USAGE_VERCEL_TOKEN:'test' }, '2026-11-17', '2026-12-17');
  assert.deepEqual(metrics, [{ label:'Transfer', value:2, unit:'GB' }, { label:'Transfer', value:1.25, unit:'MB' }]);
});
