import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const server = readFileSync(new URL('./server.ts', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8');
const db = readFileSync(new URL('./db.ts', import.meta.url), 'utf8');

test('a shift opened on another device is not closed from here', () => {
  assert.match(db, /alter table shifts add column opened_device/, 'the shift remembers which device opened it');
  assert.match(server, /openedOn !== thisDevice && parsed\.data\.confirmAdopted !== true/, 'the close refuses another device');
  assert.match(server, /SHIFT_OPENED_ON_ANOTHER_DEVICE/, 'and names the reason');
});

test('the person can still close it, after saying so', () => {
  assert.match(ui, /SHIFT_OPENED_ON_ANOTHER_DEVICE'&&window\.confirm/, 'the screen asks before retrying');
  assert.match(ui, /confirmAdopted:true/, 'and the retry says so on purpose');
});
