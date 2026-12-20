// The local screen prints what the server says, so it has to print it as text.
//
// The message line was written with `innerHTML` and the raw string: `say(e.message,'bad')` put a server error straight
// into the page as markup. Those messages carry file names from the backups folder and Postgres's own wording, and this
// is the one screen that can read the backup encryption key - a name with a `<` in it was enough to change the page
// rather than describe it. `say` escapes now, and the callers that used to escape on their way in no longer do, so
// nothing is escaped twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'ui', 'index.html'), 'utf8');

test('the message line escapes what it prints', () => {
  const say = html.match(/const say=\(t,k='ok'\)=>\{([\s\S]*?)\};/);
  assert.ok(say, 'the say helper has to stay readable');
  assert.match(say[1], /\$\{esc\(t\)\}/, 'say must escape its text before innerHTML');
  assert.doesNotMatch(say[1], /\$\{t\}/, 'and never insert it raw');
});

test('no caller escapes twice on the way in', () => {
  const doubled = [...html.matchAll(/say\([^;]*?esc\(/g)].map(match => match[0]);
  assert.deepEqual(doubled, [], `these calls escape before say escapes again: ${doubled.join(' | ')}`);
});
