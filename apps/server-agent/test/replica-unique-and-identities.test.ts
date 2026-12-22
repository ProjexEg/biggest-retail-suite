// Two ways the shop's copy of the cloud database could stop for good, and the retired roles the seed kept handing out.
//
// 1) A duplicate key that is not the primary key. The catch-up replaces a clashing row by the columns of the index
//    the database named - but it read those columns from pg_constraint, and a `create unique index` (thirteen in
//    the cloud, notifications_dedupe_idx among them) has no pg_constraint row. The row failed on every pass, the
//    window was kept unacknowledged forever, and the copy stopped moving.
// 2) auth.identities. The accounts were copied and the identity rows were not, so the machine held 23 users and
//    nothing that ties a sign-in to one of them.
// 3) cashier and accountant are retired roles: the seed must not create permission rows for them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'src', 'replica.ts'), 'utf8');
const migrationsDir = join(here, '..', '..', '..', 'supabase', 'migrations');

function methodBody(name: string): string {
  const start = source.indexOf(`async ${name}(`);
  assert.ok(start > 0, `${name} has to exist`);
  const end = source.indexOf('\n  }\n', start);
  return source.slice(start, end);
}

test('a clashing row is found through the unique index the database named, not only through a constraint', () => {
  const body = methodBody('uniqueColumns');
  assert.match(body, /pg_index/, 'the columns of a plain unique index are read from pg_index');
  assert.match(body, /indisunique/);
  assert.doesNotMatch(body, /from pg_constraint con where con\.conname = \$1 limit 1/,
    'pg_constraint alone finds no columns for a create unique index, which is how the copy stopped');
});

test('a row replaced after a unique clash still waits for a parent it has not got yet', () => {
  const body = methodBody('writeRow');
  const clash = body.slice(body.indexOf('uniqueColumns'));
  assert.match(clash, /23503/, 'the insert after the delete answers a missing parent the same way any other insert does');
  assert.match(clash, /MissingParentRow/);
});

test('the identities behind the logins are copied, after the users they point at', () => {
  assert.match(source, /private async copyAuthIdentities\(/, 'the copy has to carry auth.identities');
  const snapshot = source.slice(source.indexOf('private async snapshot('), source.indexOf('private async syncSequences('));
  const users = snapshot.indexOf('copyAuthUsers(');
  const identities = snapshot.indexOf('copyAuthIdentities(');
  assert.ok(users > 0 && identities > users, 'users first, then the identities that reference them');
  const body = methodBody('copyAuthIdentities');
  assert.match(body, /is_generated/, 'email is generated in the cloud and is never written there');
});

test('no migration seed creates permission rows for the retired roles', () => {
  const offenders: string[] = [];
  for (const file of readdirSync(migrationsDir)) {
    if (!file.endsWith('.sql')) continue;
    const sql = readFileSync(join(migrationsDir, file), 'utf8');
    for (const statement of sql.split(';')) {
      if (!/insert into public\.role_permissions/i.test(statement)) continue;
      if (/\(\s*'cashier'\s*\)|\(\s*'accountant'\s*\)/.test(statement)) offenders.push(file);
    }
  }
  assert.deepEqual(offenders, [], 'cashier and accountant are not part of the matrix any more');
});

test('a machine with no copy starts the first one itself, with nobody at the screen', () => {
  const body = methodBody('resumeIfReady');
  assert.match(body, /this\.start\(\)/, 'booting with the settings in place has to start the copy, not wait for a person');
  assert.doesNotMatch(body, /status\.phase !== 'catchup'/, 'the old guard resumed only a copy that had already finished once');
  assert.match(body, /'stopped'/, 'a copy a person stopped stays stopped');
  assert.match(body, /'needs_resnapshot'/, 'a new copy after a pruned window stays a decision');
});
