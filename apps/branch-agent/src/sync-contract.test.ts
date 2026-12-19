// The till, the LAN server and the cloud have to agree on the names of the things a bootstrap asks for.
//
// They did not. The till asked the cloud for `settings`; the cloud serves `setting_definitions` and
// `settings_versions` and answers anything else 400 INVALID_BOOTSTRAP_ENTITY, which the bootstrap reads as "this
// server has no settings". A till installed against the cloud therefore came up with no discount cap, no
// phone-visibility rule and no reprint limit, and nothing on screen said so. This test reads both servers' own
// lists out of their source and fails when either drifts from what the till asks for, which is exactly the
// silence that let the bug ship.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAN_BOOTSTRAP_ENTITIES, CLOUD_BOOTSTRAP_ENTITIES, entitiesFor } from './bootstrap.js';
import { pushPathFor, syncPathFor } from './sync-url.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const quoted = (list: string) => [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);

function apiEntities(): string[] {
  const src = fs.readFileSync(path.join(repo, 'apps/api/src/index.ts'), 'utf8');
  const m = src.match(/const BOOTSTRAP_ENTITIES = \[([^\]]*)\]/);
  assert.ok(m, 'apps/api/src/index.ts no longer declares BOOTSTRAP_ENTITIES');
  return quoted(m![1]);
}

function lanEntities(): string[] {
  const src = fs.readFileSync(path.join(repo, 'apps/server-agent/src/lan.ts'), 'utf8');
  const m = src.match(/\[([^\]]*)\]\.includes\(entity\)/);
  assert.ok(m, 'apps/server-agent/src/lan.ts no longer declares the entities it serves');
  return quoted(m![1]);
}

test('the till asks the cloud for exactly the entities the cloud serves', () => {
  assert.deepEqual([...CLOUD_BOOTSTRAP_ENTITIES], apiEntities());
});

test('the till asks the LAN server for exactly the entities the LAN server serves', () => {
  assert.deepEqual([...LAN_BOOTSTRAP_ENTITIES], lanEntities());
});

test('the base URL decides which dialect is spoken', () => {
  assert.deepEqual(entitiesFor('http://192.168.1.10:4318/v1/lan'), LAN_BOOTSTRAP_ENTITIES);
  assert.deepEqual(entitiesFor('https://retail-suite-api.biggest.workers.dev'), CLOUD_BOOTSTRAP_ENTITIES);
});

test('settings are asked for under a name each server actually serves', () => {
  // The bug in one line: `settings` is a LAN name. Against the cloud it was a 400 that read as "no settings".
  assert.ok(LAN_BOOTSTRAP_ENTITIES.includes('settings'));
  assert.ok(!CLOUD_BOOTSTRAP_ENTITIES.includes('settings'));
  assert.ok(CLOUD_BOOTSTRAP_ENTITIES.includes('settings_versions'));
  assert.ok(CLOUD_BOOTSTRAP_ENTITIES.includes('setting_definitions'));
});

test('the push is asked for at a path each server actually serves', () => {
  // Same defect on the other half of the cycle: the push was built as base + /sync/push, which the API answers 404.
  // Every event the till recorded was refused, went to failed and then blocked, and because the push runs before the
  // pull the throw stopped the pull too - so a branch with this build sent nothing and heard nothing.
  assert.equal(pushPathFor('https://api.example', 'cloud'), 'https://api.example/v1/sync/push');
  assert.equal(pushPathFor('http://192.168.1.10:4318', 'lan'), 'http://192.168.1.10:4318/v1/lan/sync/push');
  assert.equal(pushPathFor('https://api.example', 'auto'), 'https://api.example/v1/sync/push');
  // The routes the servers themselves declare, read out of their source, so a rename on either side fails here.
  const api = fs.readFileSync(path.join(repo, 'apps/api/src/index.ts'), 'utf8');
  assert.ok(api.includes("app.post('/v1/sync/push'"), 'the API no longer serves POST /v1/sync/push');
  const lanServer = path.join(repo, 'apps/server-agent/src');
  if (fs.existsSync(lanServer)) {
    const source = fs.readdirSync(lanServer).filter((f) => f.endsWith('.ts')).map((f) => fs.readFileSync(path.join(lanServer, f), 'utf8')).join('\n');
    assert.ok(source.includes('/v1/lan/sync/push'), 'the LAN server no longer serves /v1/lan/sync/push');
  }
});

test('the pull is asked for at a path each server actually serves', () => {
  // It was not. The pull was built as `${base}/sync/pull`, so against the cloud the till asked for a path that
  // does not exist, got 404 NOT_FOUND every cycle, and never heard another change after its first install.
  assert.equal(syncPathFor('https://api.example', 'cloud', '/sync/pull?cursor=1'), 'https://api.example/v1/sync/pull?cursor=1');
  assert.equal(syncPathFor('http://192.168.1.10:4318', 'lan', '/sync/pull?cursor=1'), 'http://192.168.1.10:4318/v1/lan/sync/pull?cursor=1');
  assert.equal(syncPathFor('https://api.example', 'auto', '/sync/pull?cursor=1'), 'https://api.example/v1/sync/pull?cursor=1');
});
