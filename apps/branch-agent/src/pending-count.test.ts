// The uninstaller offers to delete this branch's data folder, and it cannot open SQLite to ask how much is in it. The
// service writes the number beside the database instead; this holds that number to what the outbox actually says.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'biggest-pending-'));
process.env.BRANCH_DATA_DIR = dir;
// The outbox table is created by the mirror module, the same way the running service gets it.
await import('./mirror.js');
const { db, pendingCountPath, writePendingCountFile } = await import('./db.js');
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('the uninstaller reads how many movements have not reached the website', () => {
  writePendingCountFile();
  assert.equal(readFileSync(pendingCountPath, 'utf8'), '0');
  const insert = db.prepare('insert into cloud_outbox(id,kind,payload,created_at,status) values(?,?,?,?,?)');
  insert.run('a', 'sale', '{}', new Date().toISOString(), 'pending');
  insert.run('b', 'sale', '{}', new Date().toISOString(), 'pending');
  insert.run('c', 'sale', '{}', new Date().toISOString(), 'settled');
  writePendingCountFile();
  assert.equal(readFileSync(pendingCountPath, 'utf8'), '2');
});
