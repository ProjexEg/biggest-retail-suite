// Every field on the settings screen has to reach the saved settings.
//
// The screen is the only place a shop can point the till at a network printer or correct the cloud address, and it
// builds the object it saves by hand. Three fields were on the screen and missing from that object - the network
// printer's host among them - so the card asked for an address and saving it threw it away: a shop with a network
// printer could never finish setting it up, and the screen said «تم الحفظ» over an unchanged file.
//
// The field list is read from the HTML rather than written here, so a new input cannot be added to the screen and
// forgotten in the save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'ui', 'settings.html'), 'utf8');

/** The fields the form actually shows, in order. */
function formFields(): string[] {
  const start = html.indexOf('<form id="form"');
  assert.ok(start > 0, 'the settings form is still there');
  const form = html.slice(start, html.indexOf('</form>', start));
  return [...form.matchAll(/name="([A-Za-z][A-Za-z0-9]*)"/g)].map((match) => match[1]);
}

/** The object save() builds: the loop over names, plus every `values.x = ...` written by hand. */
function savedFields(): Set<string> {
  const start = html.indexOf('async function save(relaunch)');
  assert.ok(start > 0, 'save() is still there');
  const body = html.slice(start, html.indexOf("say(relaunch?", start));
  const saved = new Set<string>();
  for (const match of body.matchAll(/values\[k\]=/g)) void match;
  const loop = body.match(/for\s*\(const k of \[([^\]]*)\]\)values\[k\]=f\[k\]\.value/);
  assert.ok(loop, 'save() still copies the listed fields off the form');
  for (const match of loop[1].matchAll(/'([^']+)'/g)) saved.add(match[1]);
  for (const match of body.matchAll(/values\.([A-Za-z][A-Za-z0-9]*)=/g)) saved.add(match[1]);
  return saved;
}

test('every field on the settings screen is sent when the screen saves', () => {
  const saved = savedFields();
  // The new PIN is not part of the settings object: it travels as the third argument, because it is hashed, not stored.
  const passedSeparately = new Set(['newPin']);
  const missing = formFields().filter((name) => !saved.has(name) && !passedSeparately.has(name));
  assert.deepEqual(missing, [], 'these fields are on the screen and never saved: ' + missing.join(', '));
});

test('the network printer address and the cloud address are both saved', () => {
  const saved = savedFields();
  for (const name of ['printerHost', 'supabaseUrl', 'supabaseAnonKey']) {
    assert.ok(saved.has(name), `${name} is on the screen, so saving it has to reach the settings file`);
  }
});

test('a message on the settings screen is text, never markup', () => {
  // say() writes into the page with innerHTML. Its text carries a file path after an export and the local service's
  // own error, so it is escaped like every other value this screen renders.
  const start = html.indexOf('const say=');
  assert.ok(start > 0, 'say() is still there');
  const body = html.slice(start, html.indexOf('\n', start));
  assert.match(body, /esc\(t\)/, 'say() must escape what it is given');
});
