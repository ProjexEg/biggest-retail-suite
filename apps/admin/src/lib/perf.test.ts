import test from 'node:test';
import assert from 'node:assert/strict';
import { perfPath, recordRequest, perfSummary, perfLog, clearPerf } from './perf';

/**
 * The console could say a screen was slow but not where the time went. The database answers these queries in
 * milliseconds, so the measurement that matters is the one taken on the wire, per request.
 */

test('a path is the endpoint, not the row', () => {
  assert.equal(perfPath('https://xyz.supabase.co/rest/v1/stock_intakes?select=id&id=eq.5'), '/rest/v1/stock_intakes');
  assert.equal(perfPath('https://xyz.supabase.co/rest/v1/rpc/post_stock_intake'), '/rest/v1/rpc/post_stock_intake');
});

test('what a save cost: requests, total, slowest, and the ones asked for twice', () => {
  clearPerf();
  const now = 1_000_000;
  recordRequest('https://x/rest/v1/stock_intakes?select=id', 'GET', 120, 200, now);
  recordRequest('https://x/rest/v1/stock_intakes?select=id&limit=25', 'GET', 340, 200, now);
  recordRequest('https://x/rest/v1/rpc/post_stock_intake', 'POST', 900, 201, now);
  recordRequest('https://x/rest/v1/locations?select=id', 'GET', 60, 500, now);
  const summary = perfSummary(0);
  assert.equal(summary.count, 4);
  assert.equal(summary.totalMs, 1420);
  assert.equal(summary.slowest?.ms, 900);
  assert.equal(summary.slowest?.method, 'POST');
  assert.equal(summary.failures, 1);
  assert.deepEqual(summary.repeated, [{ path: '/rest/v1/stock_intakes', count: 2, totalMs: 460 }]);
});

test('a request that never answered counts as a failure and keeps its time', () => {
  clearPerf();
  recordRequest('https://x/rest/v1/rpc/slow', 'POST', 45_000, 0, 5);
  const summary = perfSummary(0);
  assert.equal(summary.failures, 1);
  assert.equal(summary.slowest?.status, 0);
});

test('the window starts where the mark is, not where the clock is', () => {
  clearPerf();
  // Two requests at wall clock 1_000_000, one long after.
  recordRequest('https://x/rest/v1/a', 'GET', 10, 200, 1_000_000);
  recordRequest('https://x/rest/v1/b', 'GET', 20, 200, 1_000_000);
  recordRequest('https://x/rest/v1/c', 'GET', 30, 200, 1_009_000);
  // A mark taken just before the last request: only that one is inside the window.
  const summary = perfSummary(1_005_000);
  assert.equal(summary.count, 1);
  assert.equal(summary.slowest?.path, '/rest/v1/c');
});

test('the log keeps the newest and drops the oldest', () => {
  clearPerf();
  for (let i = 0; i < 320; i++) recordRequest(`https://x/rest/v1/r${i}`, 'GET', 1, 200, 1_000 + i);
  const log = perfLog();
  assert.equal(log.length, 300);
  assert.equal(log[log.length - 1].path, '/rest/v1/r319');
  assert.equal(log[0].path, '/rest/v1/r20');
});
