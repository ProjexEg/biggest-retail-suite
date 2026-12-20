// Every column the mirror asks the website for has to exist on the website.
//
// sale_lines.list_price_minor is a column of this device's own sqlite (db.ts), not of the cloud. Asking PostgREST
// for it answered 42703 "Perhaps you meant unit_price_minor", and because the reads were batched with Promise.all
// that one failure left every mirrored table empty - invoices, returns, attendance, shifts - while the network was
// perfectly fine. The screens then said "مفيش نسخة محفوظة" online.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUERIES } from './mirror.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const migrations = path.join(repo, 'supabase/migrations');

/** Every table and column the website's own migrations create. */
function websiteSchema() {
  const tables = new Set<string>();
  const columns = new Set<string>();
  const constraint = /^(primary|unique|constraint|foreign|check|exclude)$/i;
  for (const file of fs.readdirSync(migrations).filter((name) => name.endsWith('.sql'))) {
    const sql = fs.readFileSync(path.join(migrations, file), 'utf8');
    for (const match of sql.matchAll(/create table (?:if not exists )?public\.(\w+)\s*\(([\s\S]*?)\);/gi)) {
      tables.add(match[1]);
      // The definitions may be one long line or one column per line: split on commas that are not inside ().
      const body = match[2];
      const pieces: string[] = [];
      let depth = 0;
      let current = '';
      for (const char of body) {
        if (char === '(') depth += 1;
        if (char === ')') depth -= 1;
        if (char === ',' && depth === 0) { pieces.push(current); current = ''; continue; }
        current += char;
      }
      pieces.push(current);
      for (const piece of pieces) {
        const first = piece.trim().split(/\s+/)[0];
        if (!first || !/^[a-z_][a-z0-9_]*$/i.test(first) || constraint.test(first)) continue;
        columns.add(first.toLowerCase());
      }
    }
    // One statement may add several columns at once, comma separated.
    for (const match of sql.matchAll(/alter table (?:if exists )?public\.(\w+)([\s\S]*?);/gi)) {
      tables.add(match[1]);
      for (const added of match[2].matchAll(/add column (?:if not exists )?(\w+)/gi)) columns.add(added[1].toLowerCase());
    }
  }
  return { tables, columns };
}

test('the mirror only asks the website for columns the website has', () => {
  const { tables, columns } = websiteSchema();
  assert.ok(tables.size > 20, `expected to read the website schema, found ${tables.size} tables`);
  const allowed = new Set([...tables, ...columns].map((name) => name.toLowerCase()));
  const reserved = new Set(['select', 'order', 'limit', 'asc', 'desc', 'eq', 'null', 'true', 'false', 'count', 'exact', 'head']);

  for (const [table, query] of Object.entries(QUERIES)) {
    if (!query) continue; // built per branch at refresh time
    const selection = query.split('&')[0].replace(/^[^=]*=/, '');
    const tokens = selection
      .replace(/[\w]+:[\w]+/g, (alias) => alias.split(':')[1]) // alias:relation -> relation
      .replace(/![\w_]+/g, '') // foreign-key hints
      .match(/[a-z_][a-z0-9_]*/gi) ?? [];
    for (const token of tokens) {
      const name = token.toLowerCase();
      if (reserved.has(name)) continue;
      assert.ok(allowed.has(name), `${table} asks the website for "${token}", which no migration creates (device-only column or a typo)`);
    }
  }
});

test('the invoice query never asks for the device-only list price again', () => {
  assert.ok(!QUERIES.sales.includes('list_price_minor'), 'sale_lines.list_price_minor exists only in this device\'s sqlite; the website answers 42703 and every mirrored list goes empty');
});
