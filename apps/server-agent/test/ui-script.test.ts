import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * The screen's script has to parse before anything on it can work.
 *
 * Measured on 22 Dec: a stray `)` in the connection test left the whole script unparseable, so every button on the
 * local server's screen was dead - including «بدء النسخ الكامل», which is why the replica sat at idle with no error
 * to show for it. Nothing in the program's own tests touched the UI, so the build shipped it.
 */
const html = readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

test('every script on the screen parses', () => {
  assert.ok(scripts.length > 0, 'the screen carries no script at all');
  const dir = mkdtempSync(path.join(tmpdir(), 'ui-check-'));
  scripts.forEach((script, index) => {
    const file = path.join(dir, `script-${index}.js`);
    writeFileSync(file, script);
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  });
});

test('every button the script wires up exists on the screen', () => {
  // A handler for an element that is not there is the same dead button from the other side.
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const wired = new Set([...scripts.join('\n').matchAll(/\$\('#([A-Za-z0-9_-]+)'\)/g)].map((m) => m[1]));
  const missing = [...wired].filter((id) => !ids.has(id) && !['msg', 'app', 'form'].includes(id));
  assert.deepEqual(missing, [], `handlers point at ids that are not on the screen: ${missing.join(', ')}`);
});
