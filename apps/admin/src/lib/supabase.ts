import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { perfLog, perfSummary, recordRequest } from './perf';

let client: SupabaseClient | null = null;
let clientFingerprint = '';

export type SupabaseConfigStatus = {
  ready: boolean;
  reason?: 'missing-url' | 'missing-key' | 'invalid-url' | 'invalid-key';
  url?: string;
};

export function getSupabaseConfigStatus(): SupabaseConfigStatus {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const key = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  if (!url) return { ready: false, reason: 'missing-url' };
  if (!key) return { ready: false, reason: 'missing-key', url };
  if (/service_role|sb_secret_/i.test(key)) return { ready: false, reason: 'invalid-key', url };
  try {
    const parsed = new URL(url);
    if (!['https:', 'http:'].includes(parsed.protocol) || !parsed.hostname) return { ready: false, reason: 'invalid-url' };
  } catch {
    return { ready: false, reason: 'invalid-url' };
  }
  return { ready: true, url };
}

export function getSupabase(): SupabaseClient | null {
  const config = getSupabaseConfigStatus();
  if (!config.ready || !config.url) return null;
  const key = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  const fingerprint = `${config.url}|${key}`;
  if (!client || fingerprint !== clientFingerprint) {
    client = createClient(config.url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        // supabase-js takes a browser-wide lock to read the stored session. When another tab holds it - or a tab that
        // was closed mid-refresh left it behind - getSession() waits, and the console sat on «جارٍ التحقق من الجلسة…»
        // until its watchdog gave up eight seconds later and showed the login screen. The lock buys nothing here: this
        // client reads one stored session and one refresh at a time, and the auth event still fires.
        lock: async (_name: string, _acquire: number, run: () => Promise<any>) => run(),
      },
      // Every read goes to the server. A cached GET showed a voided invoice as «مرحّلة» after a reload, so the
      // browser's HTTP cache could hand back a row set the database had already moved past.
      global: {
        headers: { 'X-Client-Info': 'biggest-admin/2.4.0' },
        // Every request is timed here before it leaves the browser: the database answers these queries in
        // milliseconds, so a screen that takes a minute is spending it on the wire or on a request that never
        // answers. The numbers are readable from the console with `window.__biggestPerf()`.
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          const method = init?.method || (typeof input === 'object' && !(input instanceof URL) ? (input as Request).method : 'GET') || 'GET';
          // A request that never answers is worse than a slow one: the screen waits for ever and the person cannot
          // tell a hung call from a dead button. Forty-five seconds is far past any query this console sends, and a
          // caller that brought its own signal keeps it.
          const signal = init?.signal || (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(45_000) : undefined);
          try {
            const response = await fetch(input, { ...init, cache: 'no-store', ...(signal ? { signal } : {}) });
            recordRequest(url, method, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started, response.status);
            return response;
          } catch (error) {
            recordRequest(url, method, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started, 0);
            throw error;
          }
        },
      },
    });
    clientFingerprint = fingerprint;
    if (typeof window !== 'undefined') {
      // The screen can be measured without opening devtools: `__biggestPerf()` prints the last requests, and
      // `__biggestPerf(5000)` only those from the last five seconds.
      (window as any).__biggestPerf = (sinceMs?: number) => {
        const summary = typeof sinceMs === 'number' ? perfSummary(Date.now() - sinceMs) : { entries: perfLog() };
        console.table(summary);
        return summary;
      };
    }
  }
  return client;
}
