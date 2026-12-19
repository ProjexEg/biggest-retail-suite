// The backup envelope's checksum has to cover the settings, not only the database and the meta block.
//
// It did not. A backup could have its branch id, its device token or its cloud address edited and still pass as
// untouched, and a restore would then point the till at somebody else's branch. The sum covers the settings now, and a
// backup written by an older build - whose sum could not - is still accepted, because every shop that already has one
// in a drawer would otherwise be holding a file this program refuses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildEnvelope, readBackup, checksumOf, metaOf } = require('../backup.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'biggest-backup-'));
fs.writeFileSync(path.join(dir, 'branch.sqlite'), 'not-a-real-database');
const settings = { branchId: 'branch-one', deviceToken: 'device-token', cloudApiUrl: 'https://api.example', dataDir: dir };
const envelope = buildEnvelope({ snapshotPath: path.join(dir, 'branch.sqlite'), settings, counts: {}, appVersion: '2.9.15' });
const write = (name: string, value: unknown) => { const file = path.join(dir, name); fs.writeFileSync(file, JSON.stringify(value)); return file; };

test('a backup this build writes reads back', () => {
  assert.equal(readBackup(write('v2.json', envelope), { appVersion: '2.9.15' }).format, 'biggest-branch-backup');
});

test('editing a setting inside a backup is a tampered file, not a restore', () => {
  const tampered = { ...envelope, settings: { ...envelope.settings, branchId: 'branch-two' } };
  assert.throws(() => readBackup(write('bad.json', tampered), { appVersion: '2.9.15' }), /تالف/);
});

test('a backup written before the settings were summed still loads', () => {
  const legacy = { ...envelope, checksum: checksumOf(metaOf(envelope), envelope.files), checksumVersion: 1 };
  assert.equal(readBackup(write('old.json', legacy), { appVersion: '2.9.15' }).format, 'biggest-branch-backup');
});

test('a newer backup is refused on an older program', () => {
  assert.throws(() => readBackup(write('newer.json', envelope), { appVersion: '2.9.14' }), /أحدث/);
});
