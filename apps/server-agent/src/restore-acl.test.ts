// The post-restore rules are the migrations' own access statements, and this test is what keeps the copy honest.
//
// A dump taken with --no-acl carries no ACLs, so a restore hands PostgreSQL's default back: EXECUTE on every function
// to PUBLIC, and PUBLIC includes `anon` - the publishable key that ships in the storefront bundle. 0246 closed that
// door on 37 functions; 0248 opened the eight policy helpers a visitor's row-level check needs, and 0250-0285 opened
// the console's own functions to authenticated and shut the rest. The list below is replayed after every restore, so a
// migration that changes a function's access and does not reach this file is a rule the next restore loses in silence.
//
// This test reads every migration from 0246 onward, not 0246 alone: the version that read 0246 alone passed while
// 0248's eight anon grants were missing, and a restore in that state took the storefront down.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { POST_RESTORE_ACL } from './restore-acl.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(here, '../../../supabase/migrations');
const FROM = '0246';

/** The access statements of a migration, in file order: what a restore has to reproduce. */
function aclStatements(sql: string): string[] {
  return sql.split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('--'))
    .filter((line) => /^(revoke|grant|alter default privileges)\b/i.test(line))
    .map((line) => (line.endsWith(';') ? line : `${line};`))
    .map((line) => line.replace(/\s+/g, ' '));
}

/** Every access statement from 0246 onward, in migration order. */
function expectedAcl(): string[] {
  return fs.readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql') && /^\d{4}/.test(file) && file.slice(0, 4) >= FROM)
    .sort()
    .flatMap((file) => aclStatements(fs.readFileSync(path.join(migrationsDir, file), 'utf8')));
}

test('the restore replays every access statement from 0246 onward, in order', () => {
  const expected = expectedAcl();
  assert.ok(expected.length > 80, `expected the access statements of every later migration, found ${expected.length}`);
  assert.deepEqual(POST_RESTORE_ACL.map((statement) => statement.replace(/\s+/g, ' ')), expected,
    'restore-acl.ts and the migrations disagree: a rule the restore does not replay is a door a restore leaves open');
});

test('the policy helpers a visitor needs are granted, and the blanket grants still do not name anon', () => {
  const anonGrants = POST_RESTORE_ACL.filter((statement) => /^grant execute on function/i.test(statement) && / to (anon|anon,|.* anon[;,])/i.test(statement));
  // The two storefront doors (0246) and the eight policy helpers a row-level check calls as a visitor (0248).
  for (const name of ['store_catalog_page', 'create_store_order', 'current_company_id', 'current_app_role',
    'can_access_branch', 'can_see_notification', 'can_edit_storefront_setting', 'my_stock_locations']) {
    assert.ok(anonGrants.some((statement) => statement.includes(name)), `anon lost its grant on ${name}`);
  }
  for (const statement of POST_RESTORE_ACL) {
    if (/^grant execute on all functions/i.test(statement)) {
      assert.ok(!/\banon\b/.test(statement), `a blanket function grant names anon: ${statement}`);
    }
  }
});
