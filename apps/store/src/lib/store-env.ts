// A local build (LOCAL-STACK.md) talks to the API on http://127.0.0.1:8787; only a real host has to be https.
function isLoopback(hostname: string) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

export function getPublicApiBase() {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (!configured) return '';
  try {
    const parsed = new URL(configured);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      console.error('[store] NEXT_PUBLIC_API_URL is not a plain http(s) URL; the storefront is running without an API');
      return '';
    }
    if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:' && !isLoopback(parsed.hostname)) {
      console.error('[store] NEXT_PUBLIC_API_URL must use HTTPS in production; the storefront is running without an API');
      return '';
    }
    return parsed.origin + parsed.pathname.replace(/\/$/, '');
  } catch { return ''; }
}
