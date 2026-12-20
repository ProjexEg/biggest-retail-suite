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

test('the uninstaller reads every movement that has not reached the website, from both queues', () => {
  writePendingCountFile();
  assert.equal(readFileSync(pendingCountPath, 'utf8'), '0');
  const cloud = db.prepare('insert into cloud_outbox(id,kind,payload,created_at,status) values(?,?,?,?,?)');
  cloud.run('a', 'sale', '{}', new Date().toISOString(), 'pending');
  cloud.run('b', 'sale', '{}', new Date().toISOString(), 'pending');
  cloud.run('c', 'sale', '{}', new Date().toISOString(), 'settled');
  // A sale that never reached the website waits in `outbox`, not in `cloud_outbox`: counting only the second queue told
  // the uninstaller there was nothing to lose while the shop's invoices were still on the PC.
  const local = db.prepare('insert into outbox(id,device_id,event_type,payload,created_at,status) values(?,?,?,?,?,?)');
  local.run('d', 'device', 'sale.posted', '{}', new Date().toISOString(), 'pending');
  local.run('e', 'device', 'sale.posted', '{}', new Date().toISOString(), 'failed');
  local.run('f', 'device', 'sale.posted', '{}', new Date().toISOString(), 'sent');
  writePendingCountFile();
  assert.equal(readFileSync(pendingCountPath, 'utf8'), '4');
});
