#!/usr/bin/env node
// Concatenates every migration (in order) into ONE file you can paste into the Supabase SQL Editor:
//   supabase/dist/all-migrations.sql
// Use it only on a project that has no BIGGEST tables yet (or after supabase/reset-project.sql).
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'supabase/migrations');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const out = files.map((f) => `-- ============ ${f} ============\n${readFileSync(path.join(dir, f), 'utf8')}`).join('\n\n');
mkdirSync(path.join(root, 'supabase/dist'), { recursive: true });
writeFileSync(path.join(root, 'supabase/dist/all-migrations.sql'), out);
console.log(`${files.length} migrations -> supabase/dist/all-migrations.sql (${Math.round(out.length / 1024)} KB)`);
