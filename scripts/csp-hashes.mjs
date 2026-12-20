// Hash-based CSP for prerendered pages.
//
// A per-request nonce cannot work here: these pages are generated at build time, so the HTML the browser
// receives is fixed and never carries a fresh nonce. Instead this script runs after `next build`, reads
// every prerendered HTML file, hashes the inline scripts it contains, and writes a Content-Security-Policy
// meta tag into that page's <head>. Each page therefore allows exactly the inline scripts it actually has.
//
// style-src keeps 'unsafe-inline' on purpose: the storefront writes inline style attributes from settings an
// admin enters, and the console's tables and charts set inline widths. That is a known, accepted exception,
// not an oversight. script-src has no 'unsafe-inline'.
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

const app = process.argv[2];
if (!app) { console.error('usage: csp-hashes.mjs <app-dir>'); process.exit(1); }

// .env.local is Next's file, not this script's, so the build's public values are read from it directly.
const envFile = join(resolve(app), '.env.local');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

const COMMON = {
  store: [
    "img-src 'self' data: blob: https://pub-d2261e5d24b44836b200c522409791d7.r2.dev https://xegpvzfdrcreufgkuzzg.supabase.co",
    "font-src 'self' data: https://fonts.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "connect-src 'self' https://xegpvzfdrcreufgkuzzg.supabase.co wss://xegpvzfdrcreufgkuzzg.supabase.co https://retail-suite-api.biggest.workers.dev https://www.facebook.com https://connect.facebook.net",
    "frame-src https://www.facebook.com",
    "script-src 'self' https://connect.facebook.net",
  ],
  admin: [
    "img-src 'self' data: blob: https://xegpvzfdrcreufgkuzzg.supabase.co https://pub-d2261e5d24b44836b200c522409791d7.r2.dev",
    "font-src 'self' data: https://fonts.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "connect-src 'self' https://xegpvzfdrcreufgkuzzg.supabase.co wss://xegpvzfdrcreufgkuzzg.supabase.co https://retail-suite-api.biggest.workers.dev https://biggest-store.vercel.app",
    "frame-src 'none'",
    "script-src 'self'",
  ],
};
// The hosts come from the build's environment, so the same source serves a local stack, a staging project or
// production; the production values stay the defaults.
const origin = (value, fallback) => { try { const u = new URL(value || fallback); return u.origin; } catch { return new URL(fallback).origin; } };
const wsOrigin = (value, fallback) => { const o = origin(value, fallback); return o.startsWith('https:') ? 'wss:' + o.slice(6) : 'ws:' + o.slice(5); };
const SUPA_ORIGIN = origin(process.env.NEXT_PUBLIC_SUPABASE_URL, 'https://xegpvzfdrcreufgkuzzg.supabase.co');
const SUPA_WS = wsOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL, 'https://xegpvzfdrcreufgkuzzg.supabase.co');
const API_ORIGIN = origin(process.env.NEXT_PUBLIC_API_URL, 'https://retail-suite-api.biggest.workers.dev');
const STORE_ORIGIN = origin(process.env.NEXT_PUBLIC_STORE_URL, 'https://biggest-store.vercel.app');
for (const key of Object.keys(COMMON)) {
  COMMON[key] = COMMON[key].map(line => line
    .replaceAll('wss://xegpvzfdrcreufgkuzzg.supabase.co', SUPA_WS)
    .replaceAll('https://xegpvzfdrcreufgkuzzg.supabase.co', SUPA_ORIGIN)
    .replaceAll('https://retail-suite-api.biggest.workers.dev', API_ORIGIN)
    .replaceAll('https://biggest-store.vercel.app', STORE_ORIGIN));
}

const kind = resolve(app).includes('/apps/admin') ? 'admin' : 'store';

function htmlFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) htmlFiles(full, out);
    else if (name.endsWith('.html')) out.push(full);
  }
  return out;
}

const root = join(app, '.next', 'server', 'app');
let files = [];
try { files = htmlFiles(root); } catch { console.log('no prerendered html in', root); process.exit(0); }

let written = 0;
// The home page is ISR: its document is regenerated at runtime, so build-time hashes would go stale and
// block its own scripts. It is skipped here and named in the report as uncovered.
const SKIP = kind === 'store' ? ['/index.html'] : [];
for (const file of files) {
  if (SKIP.some((suffix) => file.endsWith(suffix))) { console.log(`skip (ISR, no stable hashes): ${file.replace(app + '/', '')}`); continue; }
  const html = readFileSync(file, 'utf8');
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const hashes = [...new Set(inline.filter((body) => body.trim().length).map((body) => `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`))];
  const policy = [
    "default-src 'self'",
    `${COMMON[kind][5]} ${hashes.join(' ')}`.trim(),
    ...COMMON[kind].slice(0, 5),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // frame-ancestors is ignored in a meta tag, so framing stays with the X-Frame-Options header.
    'upgrade-insecure-requests',
  ].join('; ');
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy.replace(/"/g, '&quot;')}"/>`;
  const cleaned = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*\/?>/g, '');
  const withMeta = cleaned.includes('</head>') ? cleaned.replace('</head>', `${meta}</head>`) : meta + cleaned;
  if (withMeta !== html) { writeFileSync(file, withMeta); written += 1; }
  console.log(`${file.replace(app + '/', '')}: ${hashes.length} inline hash(es)`);
}
console.log(`${app}: rewrote ${written} of ${files.length} prerendered page(s)`);
