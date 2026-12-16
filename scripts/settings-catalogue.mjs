// Regenerates the table in docs/SETTINGS-CATALOGUE.md from the one list the console also reads
// (apps/admin/src/lib/settings-consumers.json). Run: node scripts/settings-catalogue.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const rows = JSON.parse(readFileSync('apps/admin/src/lib/settings-consumers.json', 'utf8'));
const STATE = { wired: 'wired', till: 'carried to the till', removed: 'removed' };
const table = [
  '| Key | Type | Default | Read by | State |',
  '|---|---|---|---|---|',
  ...rows.map((r) => `| \`${r.key}\` | ${r.type} | ${r.default} | ${r.consumer} | ${STATE[r.state] || r.state} |`),
].join('\n');
const path = 'docs/SETTINGS-CATALOGUE.md';
const doc = readFileSync(path, 'utf8');
const start = doc.indexOf('| Key | Type | Default | Read by | State |');
const end = doc.indexOf('\n\n', start);
if (start < 0 || end < 0) { console.error('catalogue table not found'); process.exit(1); }
writeFileSync(path, doc.slice(0, start) + table + doc.slice(end));
console.log(`wrote ${rows.length} rows`);
