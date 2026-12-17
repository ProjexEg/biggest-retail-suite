export type UsageMetric = { label: string; value: number; unit: string; reference?: number };
type Source = 'cloudflare' | 'supabase' | 'vercel';
type Status = 'not_configured' | 'unauthorized' | 'unavailable' | 'not_supported';
type UsageCard = { id: Source; status: 'ok'; metrics: UsageMetric[]; measuredAt: string; from?: string; to?: string } | { id: Source; status: Status; dashboardUrl?: string }
  | { id: 'cloudflare'; status: 'last_known'; metrics: UsageMetric[]; measuredAt: string; needsReadToken: boolean };
export type ProviderUsageEnv = {
  USAGE_CLOUDFLARE_ACCOUNT_ID?: string;
  USAGE_CLOUDFLARE_R2_TOKEN?: string;
  USAGE_CLOUDFLARE_LAST_SNAPSHOT?: string;
  USAGE_VERCEL_HOBBY_DASHBOARD?: string;
  USAGE_VERCEL_TEAM_ID?: string;
  USAGE_VERCEL_TOKEN?: string;
  SUPABASE_URL: string;
  SUPABASE_SECRET_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
};

class UsageFailure extends Error {
  constructor(readonly status: Status) { super(status); }
}
const number = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new UsageFailure('unavailable');
  return value;
};
async function request(url: string, authorization: string, notSupportedOn404 = false) {
  const res = await fetch(url, { headers: { Authorization: authorization }, signal: AbortSignal.timeout(6500), redirect: 'error' });
  if (res.status === 401 || res.status === 403) throw new UsageFailure('unauthorized');
  if (notSupportedOn404 && res.status === 404) throw new UsageFailure('not_supported');
  if (!res.ok) throw new UsageFailure('unavailable');
  return res;
}

export async function cloudflareMetrics(env: ProviderUsageEnv): Promise<UsageMetric[]> {
  const id = env.USAGE_CLOUDFLARE_ACCOUNT_ID || '';
  const token = env.USAGE_CLOUDFLARE_R2_TOKEN;
  if (!/^[\da-f]{32}$/i.test(id) || !token) throw new UsageFailure('not_configured');
  const r = await request(`https://api.cloudflare.com/client/v4/accounts/${id}/r2/metrics`, `Bearer ${token}`);
  const body = await r.json() as { success?: boolean; result?: Record<string, Record<string, { payloadSize?: number; metadataSize?: number }>> };
  if (body.success !== true || !body.result?.standard?.published) throw new UsageFailure('unavailable');
  const bytes = (usage?: { payloadSize?: number; metadataSize?: number }) => usage ? number(usage.payloadSize) + number(usage.metadataSize) : 0;
  const standard = bytes(body.result.standard.published);
  const infrequent = bytes(body.result.infrequentAccess?.published);
  const pending = bytes(body.result.standard.uploaded) + bytes(body.result.infrequentAccess?.uploaded);
  return cloudflareValues(standard, infrequent, pending);
}

function cloudflareValues(standard: number, infrequent: number, pending: number): UsageMetric[] {
  return [
    { label: 'إجمالي التخزين المنشور', value: standard + infrequent, unit: 'bytes' },
    { label: 'التخزين العادي', value: standard, unit: 'bytes', reference: 10_000_000_000 },
    { label: 'التخزين قليل الاستخدام', value: infrequent, unit: 'bytes' },
    { label: 'الرفع غير المنشور', value: pending, unit: 'bytes' },
  ];
}

export async function supabaseMetrics(env: ProviderUsageEnv): Promise<UsageMetric[]> {
  const origin = env.SUPABASE_URL?.replace(/\/$/, '') || '';
  const secret = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(origin) || !secret) throw new UsageFailure('not_configured');
  const r = await request(`${origin}/customer/v1/privileged/metrics`, `Basic ${btoa(`service_role:${secret}`)}`);
  const source = await r.text();
  const rows = source.split(/\r?\n/).flatMap(line => {
    const m = /^pg_database_size_bytes\{([^}]*)\}\s+([^\s]+)(?:\s+\d+)?$/.exec(line);
    return m && /(?:^|,)datname="postgres"(?:,|$)/.test(m[1]) ? [number(Number(m[2]))] : [];
  });
  if (rows.length !== 1) throw new UsageFailure('unavailable');
  return [{ label: 'حجم قاعدة بيانات postgres', value: rows[0], unit: 'bytes' }];
}

export async function vercelMetrics(env: ProviderUsageEnv, from: string, to: string): Promise<UsageMetric[]> {
  const team = env.USAGE_VERCEL_TEAM_ID || '';
  const token = env.USAGE_VERCEL_TOKEN;
  if (!/^team_[A-Za-z0-9]+$/.test(team) || !token) throw new UsageFailure('not_configured');
  const qs = new URLSearchParams({ teamId: team, from, to });
  const r = await request(`https://api.vercel.com/v1/billing/charges?${qs}`, `Bearer ${token}`, true);
  const body = await r.text();
  const metrics = new Map<string, UsageMetric>();
  for (const line of body.split(/\r?\n/).filter(line => line.trim())) {
    const row = JSON.parse(line) as Record<string, unknown>;
    if (row.ChargeCategory !== 'Usage') continue;
    const { SkuId, SkuDescription, ServiceName, ConsumedUnit, ConsumedQuantity } = row;
    if (typeof SkuId !== 'string' || !SkuId || typeof ConsumedUnit !== 'string' || !ConsumedUnit) throw new UsageFailure('unavailable');
    const name = typeof SkuDescription === 'string' && SkuDescription ? SkuDescription : ServiceName;
    if (typeof name !== 'string' || !name) throw new UsageFailure('unavailable');
    const key = JSON.stringify([SkuId, ConsumedUnit]);
    const total = number((metrics.get(key)?.value || 0) + number(ConsumedQuantity));
    metrics.set(key, { label: name, value: total, unit: ConsumedUnit });
  }
  return Array.from(metrics.values()).sort((a,b) => a.label.localeCompare(b.label) || a.unit.localeCompare(b.unit));
}

function cloudflareSnapshot(env: ProviderUsageEnv, needsReadToken: boolean): UsageCard | undefined {
  try {
    if (!env.USAGE_CLOUDFLARE_LAST_SNAPSHOT || !env.USAGE_CLOUDFLARE_ACCOUNT_ID) return;
    const snap = JSON.parse(env.USAGE_CLOUDFLARE_LAST_SNAPSHOT) as Record<string, unknown>;
    if (snap.account !== env.USAGE_CLOUDFLARE_ACCOUNT_ID || typeof snap.at !== 'string') return;
    const date = new Date(snap.at);
    if (!Number.isFinite(date.getTime()) || date.getTime() > Date.now()) return;
    return { id: 'cloudflare', status: 'last_known', metrics: cloudflareValues(number(snap.standardBytes), number(snap.infrequentBytes), number(snap.pendingBytes)), measuredAt: date.toISOString(), needsReadToken };
  } catch { return; }
}

function hobbyDashboard(url?: string) {
  return url && /^https:\/\/vercel\.com\/[a-zA-Z0-9-]+\/~\/usage$/.test(url) ? url : undefined;
}

const datePacific = new Intl.DateTimeFormat('sv-SE',{ timeZone:'America/Los_Angeles', year:'numeric', month:'2-digit', day:'2-digit' });
export async function readProviderUsage(env: ProviderUsageEnv): Promise<UsageCard[]> {
  const now = new Date();
  const to = datePacific.format(now);
  const from = datePacific.format(new Date(now.getTime() - 30 * 86_400_000));
  const load = async (id: Source, action: () => Promise<UsageMetric[]>, range?: { from: string; to: string }): Promise<UsageCard> => {
    try { return { id, status: 'ok', metrics: await action(), measuredAt: new Date().toISOString(), ...range }; }
    catch (failure) { return { id, status: failure instanceof UsageFailure ? failure.status : 'unavailable' }; }
  };
  const dashboardUrl = hobbyDashboard(env.USAGE_VERCEL_HOBBY_DASHBOARD);
  const vercel = dashboardUrl ? Promise.resolve<UsageCard>({ id: 'vercel', status: 'not_supported', dashboardUrl })
    : load('vercel', () => vercelMetrics(env, from, to), { from, to });
  return Promise.all([
    load('cloudflare', () => cloudflareMetrics(env)).then(card => card.status === 'ok' ? card
      : cloudflareSnapshot(env, card.status === 'not_configured' || card.status === 'unauthorized') ?? card),
    load('supabase', () => supabaseMetrics(env)),
    vercel,
  ]);
}
