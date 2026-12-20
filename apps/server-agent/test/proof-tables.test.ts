// The tables the backup proof counts have to be tables this schema actually has.
//
// proof-backup.mjs takes a backup, restores it into a scratch database and compares row counts, so the first thing it
// does is count rows in its table list. The default list named `products`, and the catalogue table in this schema has
// always been `models`: running the script the way its own header documents failed on the first count instead of
// proving the backup. The list is read here, and every name in it is checked against the migrations that create the
// schema - so a rename upstream fails in a test rather than in the one tool that is meant to prove a restore works.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const script = readFileSync(join(here, '..', 'scripts', 'proof-backup.mjs'), 'utf8');
const migrationsDir = join(here, '..', '..', '..', 'supabase', 'migrations');

function defaultTables(): string[] {
  const match = script.match(/PROOF_TABLES \|\| '([^']+)'/);
  assert.ok(match, 'the default table list has to stay readable');
  return match[1].split(',').map(name => name.trim()).filter(Boolean);
}

function createdTables(): Set<string> {
  const names = new Set<string>();
  for (const file of readdirSync(migrationsDir)) {
    if (!file.endsWith('.sql')) continue;
    const sql = readFileSync(join(migrationsDir, file), 'utf8');
    for (const match of sql.matchAll(/create table (?:if not exists )?public\.([a-z_]+)/gi)) names.add(match[1]);
  }
  return names;
}

test('every table the backup proof counts exists in the schema', () => {
  const created = createdTables();
  assert.ok(created.size > 20, `expected to read the schema, saw ${created.size} tables`);
  const missing = defaultTables().filter(name => !created.has(name));
  assert.deepEqual(missing, [], `proof-backup.mjs counts tables that no migration creates: ${missing.join(', ')}`);
});

test('the backup history is one of them, because the script reads the newest row of it', () => {
  assert.ok(defaultTables().includes('backup_runs'));
  assert.match(script, /from public\.backup_runs order by started_at desc/);
});
