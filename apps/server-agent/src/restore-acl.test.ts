// The post-restore rules are copied from 0246, and this test is what keeps the copy honest.
//
// A dump taken with --no-acl carries no ACLs, so a restore hands PostgreSQL's default back: EXECUTE on every function
// to PUBLIC, and PUBLIC includes `anon` - the publishable key that ships in the storefront bundle. 0246 closed that
// door on 37 functions. The list below is replayed after every restore, so a migration that closes one more function
// and does not reach this file is a function the next restore reopens in silence. This test reads 0246 itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { POST_RESTORE_ACL } from './restore-acl.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const migration = path.resolve(here, '../../../supabase/migrations/0246_a_function_is_private_until_a_role_is_named.sql');

/** The access statements of a migration, in file order: what a restore has to reproduce. */
function aclStatements(sql: string): string[] {
  return sql.split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('--'))
    .filter((line) => /^(revoke|grant|alter default privileges)\b/i.test(line))
    .map((line) => (line.endsWith(';') ? line : `${line};`))
    .map((line) => line.replace(/\s+/g, ' '));
}

test('the restore replays 0246 exactly, statement for statement and in its order', () => {
  const expected = aclStatements(fs.readFileSync(migration, 'utf8'));
  assert.ok(expected.length > 40, `expected 0246's access statements, found ${expected.length}`);
  assert.deepEqual(POST_RESTORE_ACL.map((statement) => statement.replace(/\s+/g, ' ')), expected,
    'restore-acl.ts and 0246 disagree: a rule the restore does not replay is a door a restore leaves open');
});

test('every function 0246 makes private is revoked in the restore list, and anon keeps only the two doors', () => {
  const revokes = POST_RESTORE_ACL.filter((statement) => /^revoke execute on function/i.test(statement));
  assert.ok(revokes.length >= 30, `expected the explicit revokes, found ${revokes.length}`);
  const anonGrants = POST_RESTORE_ACL.filter((statement) => /^grant execute on function/i.test(statement) && / to anon;/i.test(statement));
  assert.equal(anonGrants.length, 2, 'the storefront has exactly two doors anon may call');
  assert.ok(anonGrants.some((statement) => statement.includes('store_catalog_page')));
  assert.ok(anonGrants.some((statement) => statement.includes('create_store_order')));
  // The blanket grants must not hand functions back to anon: only the two doors above name it.
  for (const statement of POST_RESTORE_ACL) {
    if (/^grant execute on all functions/i.test(statement)) {
      assert.ok(!/\banon\b/.test(statement), `a blanket function grant names anon: ${statement}`);
    }
  }
});
