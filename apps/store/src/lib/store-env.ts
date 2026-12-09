export function getPublicApiBase() {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (!configured) return '';
  try {
    const parsed = new URL(configured);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return '';
    if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') return '';
    return parsed.origin + parsed.pathname.replace(/\/$/, '');
  } catch { return ''; }
}
