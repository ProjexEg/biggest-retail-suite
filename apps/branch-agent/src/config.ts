// Where the branch program connects.
//
// The values ship inside the installer (cloud.config.json next to dist/) so a freshly installed copy
// reaches the same API and the same Supabase project as the website without anyone typing a URL.
// An environment variable or a saved setting still wins, for a staging company or a different API.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type Shipped = { apiUrl?: string; supabaseUrl?: string; supabaseAnonKey?: string };

let shipped: Shipped | null = null;

function shippedConfig(): Shipped {
  if (shipped) return shipped;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, '..', 'cloud.config.json'),
    path.join(here, '..', '..', 'cloud.config.json'),
    path.join(process.cwd(), 'cloud.config.json'),
  ];
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as Shipped;
      shipped = parsed;
      return parsed;
    } catch { /* try the next location */ }
  }
  shipped = {};
  return shipped;
}

const clean = (value: string) => value.trim().replace(/\/$/, '');

export function apiUrl(): string { return clean(process.env.CLOUD_API_URL || shippedConfig().apiUrl || ''); }
export function supabaseUrl(): string { return clean(process.env.BRANCH_SUPABASE_URL || shippedConfig().supabaseUrl || ''); }
export function supabaseAnonKey(): string { return (process.env.BRANCH_SUPABASE_ANON_KEY || shippedConfig().supabaseAnonKey || '').trim(); }
export function supabaseReady(): boolean { return Boolean(supabaseUrl() && supabaseAnonKey()); }
