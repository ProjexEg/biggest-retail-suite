// Where the branch program connects.
//
// The values ship inside the installer (cloud.config.json next to dist/) so a freshly installed copy
// reaches the same API and the same Supabase project as the website without anyone typing a URL.
// An environment variable or a saved setting still wins, for a staging company or a different API.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type Shipped = { apiUrl?: string; supabaseUrl?: string; supabaseAnonKey?: string; mediaUrl?: string };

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

let version: string | null = null;
/** An explicit User-Agent so the tills are identifiable, and never match a blocked signature. */
export function userAgent(): string {
  if (!version) {
    try {
      const here = path.dirname(fileURLToPath(import.meta.url));
      const pkg = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'));
      version = String(pkg.version || '0.0.0');
    } catch { version = '0.0.0'; }
  }
  return `BiggestBranchAgent/${version}`;
}

export function apiUrl(): string { return clean(process.env.CLOUD_API_URL || shippedConfig().apiUrl || ''); }

// Where this till sends its events: the cloud (default, unchanged) or the shop server on the local
// network. BRANCH_SYNC_TARGET=lan plus BRANCH_LAN_URL points the same contract at the shop's machine;
// nothing else in the program knows the difference. The cloud stays configured as the fallback.
export function syncTarget(): 'cloud' | 'lan' | 'auto' {
  const value = (process.env.BRANCH_SYNC_TARGET || '').trim().toLowerCase();
  if (value === 'lan') return 'lan';
  // auto: the internet first, exactly as today, and the shop server only while the internet is down.
  // The switch exists so the decision about a shop with no internet and a working LAN belongs to the
  // owner, not to this program.
  if (value === 'auto') return 'auto';
  return 'cloud';
}
export function lanUrl(): string { return clean(process.env.BRANCH_LAN_URL || ''); }
export function syncBaseUrl(): string { return syncTarget() === 'lan' ? lanUrl() : apiUrl(); }
export function supabaseUrl(): string { return clean(process.env.BRANCH_SUPABASE_URL || shippedConfig().supabaseUrl || ''); }
export function supabaseAnonKey(): string { return (process.env.BRANCH_SUPABASE_ANON_KEY || shippedConfig().supabaseAnonKey || '').trim(); }
export function supabaseReady(): boolean { return Boolean(supabaseUrl() && supabaseAnonKey()); }
/** The base the website builds image addresses from (its NEXT_PUBLIC_R2_PUBLIC_URL), shipped the same way. */
export function mediaUrl(): string { return clean(process.env.BRANCH_MEDIA_URL || shippedConfig().mediaUrl || ''); }
