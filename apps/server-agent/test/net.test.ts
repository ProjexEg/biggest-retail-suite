// Which door a request came to, and who is behind it.
//
// The hole: the server listened on 127.0.0.1 only, so the tills on the shop's network could not reach it at all -
// while the management screen, which reads the backup key and writes the server's settings, sits on the same port.
// The fix opens the port to the shop and keeps that screen on this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { isLoopbackAddress, loopbackOnly } from '../src/net.js';
import { serve } from './helpers.js';

test('loopback addresses, in every shape Node hands them over', () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('127.0.1.1'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('::ffff:127.0.0.1'), true);
  assert.equal(isLoopbackAddress('192.168.1.20'), false);
  assert.equal(isLoopbackAddress('10.0.0.5'), false);
  assert.equal(isLoopbackAddress('::ffff:192.168.1.20'), false);
  assert.equal(isLoopbackAddress(undefined), false, 'an unknown peer is not a local one');
});

test('the shop screen is refused from the network and answered on this machine', async () => {
  const app = express();
  app.use((req, _res, next) => {
    const address = req.headers['x-test-address'];
    if (address) Object.defineProperty(req.socket, 'remoteAddress', { value: String(address), configurable: true });
    next();
  });
  app.use(loopbackOnly(['/', '/ui', '/admin', '/health']));
  app.get('/', (_req, res) => { res.json({ screen: true }); });
  app.get('/ui/api/state', (_req, res) => { res.json({ screen: true }); });
  app.get('/health', (_req, res) => { res.json({ health: true }); });
  app.get('/v1/lan/health', (_req, res) => { res.json({ lan: true }); });
  const { url, close } = await serve(app);
  try {
    // Each request gets its own connection: the address is pinned on the socket, and a reused socket would keep
    // the first request's address.
    const remote = { 'x-test-address': '192.168.1.20', connection: 'close' };
    const local = { connection: 'close' };
    assert.equal((await fetch(`${url}/ui/api/state`, { headers: remote })).status, 403);
    assert.equal((await fetch(`${url}/`, { headers: remote })).status, 403);
    assert.equal((await fetch(`${url}/health`, { headers: remote })).status, 403);
    assert.equal((await fetch(`${url}/v1/lan/health`, { headers: remote })).status, 200, 'the till still reaches the shop server');

    assert.equal((await fetch(`${url}/ui/api/state`, { headers: local })).status, 200, 'the screen on this machine still works');
    assert.equal((await fetch(`${url}/`, { headers: local })).status, 200);
  } finally { await close(); }
});
