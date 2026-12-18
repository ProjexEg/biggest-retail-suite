import test from 'node:test';
import assert from 'node:assert/strict';
import { GET } from '../app/api/keepalive/route';

/** The route keeps the database awake; it is not a public read of whether the database is up. */
const call = (headers: Record<string, string> = {}) => GET(new Request('https://admin.example.com/api/keepalive', { headers }));

test('a caller that is not the schedule gets nothing', async () => {
  const previous = { ...process.env };
  delete process.env.CRON_SECRET;
  delete process.env.NEXT_PUBLIC_API_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  try {
    const res = await call({ 'user-agent': 'Mozilla/5.0' });
    assert.equal(res.status, 401);
    assert.equal((await res.json()).ok, false);
  } finally { process.env = previous; }
});

test('the Vercel cron is let through while no secret is configured', async () => {
  const previous = { ...process.env };
  delete process.env.CRON_SECRET;
  delete process.env.NEXT_PUBLIC_API_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  try {
    const res = await call({ 'user-agent': 'vercel-cron/1.0' });
    assert.equal(res.status, 500); // no URL configured in the test, but the guard let it in
    assert.match(String((await res.json()).reason), /no api or supabase url/);
  } finally { process.env = previous; }
});

test('with a secret, only the bearer is accepted', async () => {
  const previous = { ...process.env };
  process.env.CRON_SECRET = 's3cret';
  delete process.env.NEXT_PUBLIC_API_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  try {
    assert.equal((await call({ 'user-agent': 'vercel-cron/1.0' })).status, 401);
    assert.equal((await call({ authorization: 'Bearer wrong' })).status, 401);
    assert.equal((await call({ authorization: 'Bearer s3cret' })).status, 500);
  } finally { process.env = previous; }
});
