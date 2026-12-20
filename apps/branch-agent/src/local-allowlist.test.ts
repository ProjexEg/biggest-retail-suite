// Every local route the screens call has to be on the Electron bridge's allow-list.
//
// main.cjs refuses any path it does not recognise with LOCAL_ROUTE_NOT_ALLOWED. The local service serves those routes
// all along, so a route missing from that list is a button that answers «المسار المطلوب غير مسموح» in the installed
// program while every test of the service passes: the whole «المنتجات والصور» screen was dead this way, and so was
// sending a transfer back to its sender.
//
// A call built from a variable alone (`'/v1/cloud/' + name`) cannot be turned into one path here; those are skipped,
// and the list they belong to is checked by the same regexes the bridge uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(here, '..');
const main = fs.readFileSync(path.join(app, 'main.cjs'), 'utf8');
const UUID = '11111111-1111-1111-1111-111111111111';

/** The allow-list as main.cjs writes it, read from the two arrays the function returns. */
function allowList(method: string): RegExp[] {
  const start = main.indexOf(`if (method === '${method}') return [`);
  assert.ok(start > 0, `main.cjs still answers ${method} from an allow-list`);
  const end = main.indexOf('].some((rule) => rule.test(pathname));', start);
  const body = main.slice(start, end);
  const rules: RegExp[] = [];
  for (const match of body.matchAll(/\/((?:\\.|[^/\n])+)\/([a-z]*)/g)) {
    try { rules.push(new RegExp(match[1], match[2])); } catch { /* a slash inside a comment */ }
  }
  return rules;
}
const GET = allowList('GET');
const POST = allowList('POST');

const screens = ['ui/index.html', 'ui/office.js', 'ui/parity.js', 'ui/prints.js', 'ui/invoice.js', 'ui/labels.js', 'ui/permit.js', 'ui/receipt.js', 'ui/settings.html', 'settings.cjs'];

/** Text from `from` up to the bracket that closes the call that opened just before it. */
function callBody(text: string, from: number): string {
  let depth = 0;
  let quote = '';
  for (let index = from; index < text.length; index += 1) {
    const char = text[index];
    if (quote) { if (char === quote && text[index - 1] !== '\\') quote = ''; continue; }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue; }
    if (char === '(' || char === '[' || char === '{') depth += 1;
    if (char === ')' || char === ']' || char === '}') { if (depth === 0) return text.slice(from, index); depth -= 1; }
  }
  return text.slice(from);
}

/** The first argument of a call: the part before the comma that opens the options object. */
function firstArgument(body: string): string {
  let depth = 0;
  let quote = '';
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (quote) { if (char === quote && body[index - 1] !== '\\') quote = ''; continue; }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue; }
    if (char === '(' || char === '[' || char === '{') depth += 1;
    if (char === ')' || char === ']' || char === '}') depth -= 1;
    if (char === ',' && depth === 0) return body.slice(0, index);
  }
  return body;
}

/** One concrete local path per call the screens make, with every id filled in. */
function calls(): { file: string; route: string; post: boolean }[] {
  const out: { file: string; route: string; post: boolean }[] = [];
  for (const file of screens) {
    const full = path.join(app, file);
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, 'utf8');
    for (const match of text.matchAll(/(?:request|api)\(/g)) {
      const start = (match.index || 0) + match[0].length;
      const body = callBody(text, start);
      const expression = firstArgument(body);
      const literals = [...expression.matchAll(/'([^']*)'|`([^`]*)`|"([^"]*)"/g)].map((piece) => piece[1] ?? piece[2] ?? piece[3] ?? '');
      if (!literals.some((piece) => piece.startsWith('/v1/'))) continue;
      // A hole that is not an id (`/v1/cloud/${name}`) is a whole table's route, and only the table's own test can say
      // which names are real; those calls are checked below, name by name.
      const holes = [...expression.matchAll(/\$\{([^}]*)\}/g)].map((piece) => piece[1] || '');
      if (holes.some((hole) => !/id/i.test(hole))) continue;
      // `'/v1/sales/' + id + '/receipt'` and `/v1/sales/${id}/receipt` both become one path with a real uuid in it.
      // Two holes side by side (`/v1/cloud/${name}${suffix}`) are one value with a query on it, not two ids.
      const route = literals.map((piece) => piece.replace(/(?:\$\{[^}]*\})+/, UUID)).join(UUID).split('#')[0];
      // Built from a variable on its own: nothing to check against a pattern here.
      if (!route.startsWith('/v1/') || route.endsWith('/')) continue;
      out.push({ file, route, post: /method:\s*'POST'/.test(body) });
    }
  }
  return out;
}

test('the screens only call routes the bridge allows', () => {
  const found = calls();
  assert.ok(found.length > 40, `expected to find the screens' local calls, found ${found.length}`);
  const refused = found
    .filter((call) => !(call.post ? POST : GET).some((rule) => rule.test(call.route)))
    .map((call) => `${call.post ? 'POST' : 'GET'} ${call.route} (${call.file})`);
  assert.deepEqual([...new Set(refused)], [], 'these routes answer LOCAL_ROUTE_NOT_ALLOWED in the installed program');
});

test('every table the mirror screen reads is a route the bridge allows', () => {
  const office = fs.readFileSync(path.join(app, 'ui/office.js'), 'utf8');
  const names = [...new Set([...office.matchAll(/fetchMirror\('([a-z-]+)'/g)].map((piece) => piece[1]))];
  assert.ok(names.length > 5, `expected the mirror tables, found ${names.length}`);
  const refused = names.filter((name) => !GET.some((rule) => rule.test(`/v1/cloud/${name}?refresh=1`)));
  assert.deepEqual(refused, [], 'these mirror tables answer LOCAL_ROUTE_NOT_ALLOWED in the installed program');
});
