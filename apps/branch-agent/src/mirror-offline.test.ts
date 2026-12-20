// The offline copy has to survive a cloud that answers with nothing.
//
// store() used to delete every row of a mirrored table and then write the fresh answer. A scoped account, a filter
// or a permissions change can answer with no rows while the device already holds a perfectly good copy, and wiping
// it there is what left a synced till saying "مفيش نسخة محفوظة" the moment the network dropped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('an empty answer from the cloud keeps the copy already on the device', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'branch-mirror-'));
  process.env.BRANCH_DATA_DIR = dir;
  const { db } = await import('./db.js');
  const { store, readMirror } = await import('./mirror.js');

  store('returns', [{ id: 'r1', document_no: 'RET-1' }]);
  assert.equal(readMirror('returns').length, 1, 'the first sync writes the copy');

  store('returns', []);
  assert.equal(readMirror('returns').length, 1, 'an empty answer keeps the copy instead of wiping it');

  store('returns', [{ id: 'r1', document_no: 'RET-1' }, { id: 'r2', document_no: 'RET-2' }]);
  assert.equal(readMirror('returns').length, 2, 'a real answer still replaces the copy');
  assert.equal((db.prepare('select count(*) n from cloud_rows where table_name=?').get('returns') as { n: number }).n, 2);
});
