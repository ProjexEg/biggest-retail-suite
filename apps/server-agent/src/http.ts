// Every outbound call from the local server goes through here. Cloudflare's managed rule refuses
// scripty or missing User-Agents with a 1010 page, which reads like a broken server; an explicit
// product User-Agent keeps the program on the API side of that rule.
import { createRequire } from 'node:module';

const require_ = createRequire(import.meta.url);
const version = (() => { try { return String(require_('../package.json').version || '0.0.0'); } catch { return '0.0.0'; } })();

export const userAgent = `RetailSuiteServer/${version} (Windows NT 10.0; Win64; x64)`;

export function apiFetch(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
  const headers = new Headers(init.headers || {});
  if (!headers.has('user-agent')) headers.set('user-agent', userAgent);
  headers.set('accept', headers.get('accept') || 'application/json');
  return fetch(url, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(timeoutMs) });
}

/** True when the response is Cloudflare's 1010 refusal rather than our API. */
export function isBlockedPage(response: Response, bodyText: string): boolean {
  if (response.status !== 403 && response.status !== 1020) return false;
  return /error code:?\s*1010|cloudflare|attention required/i.test(bodyText || '');
}
