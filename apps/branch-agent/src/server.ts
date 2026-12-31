import { readProgress } from './bootstrap.js';
import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { db, addOutbox, getBranchLocationId, setting, writePendingCountFile } from './db.js';
import { createSale, createReturn } from './sales.js';
import { startSync } from './sync.js';
import { startLocalBackup } from './backup.js';
import { printerConfig, buildReceiptJob, buildTestJob, sendJob, listPrinterQueues, savePrinterConfig, saveLabelPrinter } from './printer.js';
import { STAFF_SIGNIN_ENABLED, closeSession, hasCachedCredential, openSession, rememberCredential, resolveStaff, verifyCachedCredential, verifyOnline, type StaffSession } from './staff-auth.js';
import { CloudError, q, rpc, selectRows } from './cloud.js';
import { cacheStats, ensurePicture } from './media.js';
import { buildBundle, importBundle } from './provision.js';
import { permVerdict, type PermPolicy } from './permissions.js';
import { mirrorAge, mirrorRefreshWindowMs, pendingReplayCount, queueTransfer, queueTransferAction, queueWarehouseRequest, queuedTransfers, readMirror, readMirrorOne, refreshMirror, replayNow } from './mirror.js';
import { deviceStatus, ensureDeviceRegistered, loadDeviceIdentity, workingBranchId } from './device.js';
import { shiftIdToUse } from './shift-identity.js';
import { heartbeatBody, sendHeartbeat, settingsBlock } from './heartbeat.js';
import { apiUrl, supabaseReady, userAgent } from './config.js';
import * as oplog from './oplog.js';
import * as clock from './clock.js';

const app = express();
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(express.json({ limit: '256kb' }));
// The till's own page is opened from file://, so its requests arrive with «Origin: null» and the browser throws the
// answer away unless the service says who may read it. Without this header the screen said «تعذر الاتصال» while
// /health answered 200 to curl on the same machine, and signing in failed for the same reason. Only the packaged page
// (null) and a page served from this machine are allowed; anything else gets no CORS answer at all.
const localOrigin = (origin: string) => origin === 'null' || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
app.use((req, res, next) => {
  const origin = String(req.get('origin') || '');
  if (origin && localOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Branch-Token, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  }
  next();
});
const token = process.env.BRANCH_LOCAL_TOKEN || '';
if (process.env.NODE_ENV === 'production' && token.length < 32) {
  console.error('BRANCH_LOCAL_TOKEN must contain at least 32 characters before production use');
  process.exit(1);
}
app.use((req, res, next) => {
  if (req.path === '/health') return next();
  // A picture cannot carry a header: an <img> asks for its address and nothing else. This one route is answered
  // without the token, and what that can expose is bounded by construction - it is bound to loopback, and the only
  // thing it can ever return is a picture file from this machine's own cache folder, named by a storage key.
  if (req.path === '/v1/media') return next();
  if (!token || !req.get('x-branch-token') || !safeEqual(req.get('x-branch-token')!, token)) return res.status(401).json({ error: 'UNAUTHORIZED' });
  next();
});

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function normalizePhone(value: string) {
  let digits = value.replace(/[٠-٩]/g, (x) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(x))).replace(/[۰-۹]/g, (x) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(x))).replace(/\D/g, '');
  if (digits.startsWith('0020')) digits = digits.slice(4);
  else if (digits.startsWith('20') && digits.length > 11) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return `+20${digits}`;
}
function getTodayStart() { return clock.dayStart(); }

// --- The branch account ----------------------------------------------------------------
// One person, one account, the same email and password as the website. The device token above still
// gates the local API so another program on the PC cannot talk to it.
const STAFF_ROUTES = [/^\/v1\/(sales|returns|customers|shifts|attendance|summary|catalog|cloud|stock|cash|auth\/session)/];
const sessionToken = (req: express.Request) => req.get('x-session-token') || undefined;

/**
 * Who the till is for.
 *
 * Two jobs use this program: the branch account at the counter and the stock keeper in the warehouse. The office's
 * own accounts - an admin, the online account, an accountant - work on the website, and letting them in here would
 * give them a half-menu of somebody else's work. They are refused at the door with a sentence that says where to go.
 */
const TILL_ROLES = new Set(['branch', 'stock_keeper', 'cashier']);
const notATillAccount = (role: string | null | undefined) =>
  (role && !TILL_ROLES.has(String(role)) ? { error: 'ACCOUNT_NOT_FOR_TILL', message: 'الحساب ده للويب. برنامج الفرع بيستخدمه حساب الفرع أو حساب المخزن بس — افتح الموقع بالحساب ده.' } : null);

app.post('/v1/auth/login', async (req, res) => {
  const parsed = z.object({ email: z.string().trim().email().max(200), password: z.string().min(1).max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_SIGN_IN', message: 'أدخل البريد وكلمة المرور.' });
  // Know what time it really is before writing a session that expires: a PC an hour behind would
  // otherwise write an expiry that is already in the past the moment the clock is put right.
  await clock.measureFromServer();
  const online = await verifyOnline(parsed.data.email, parsed.data.password);
  if (online.staff) {
    const refused = notATillAccount(online.staff.role);
    if (refused) return res.status(403).json(refused);
    // The offline copy of this person is a convenience, never a condition of signing in: a cache that
    // cannot be written must not turn a good password into a 500 page in English.
    try { rememberCredential(online.staff, parsed.data.password); }
    catch (error) { console.error('[auth] credential cache not written:', (error as Error).message); }
    if (!process.env.BRANCH_ID && online.staff.branchId) process.env.BRANCH_ID = online.staff.branchId;
    const session = openSession(online.staff, online.tokens);
    // Provision this PC and start the offline copy before answering, so a fresh install can sell
    // straight away and the first screen already has data.
    const fresh = await resolveStaff(session.token);
    if (fresh) {
      // The context first: it resolves the place a company-wide account works from, and the device registers
      // under that place's branch instead of under none.
      await fetchContext(fresh).catch(() => null);
      const device = await ensureDeviceRegistered(fresh);
      if (device.registered) {
        // Learn the branch, its stock location and the other branches while the network is here, so an
        // offline day still knows them.
        await refreshMirror(fresh, { force: true });
      }
    }
    return res.json({ ...session, device: deviceStatus() });
  }
  if (online.error === 'INVALID_CREDENTIALS') return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'البريد أو كلمة المرور غير صحيحة.' });
  if (online.error === 'ACCOUNT_INACTIVE') return res.status(403).json({ error: 'ACCOUNT_INACTIVE', message: 'الحساب موقوف — كلم الإدارة.' });
  if (online.error === 'WRONG_BRANCH') return res.status(403).json({ error: 'WRONG_BRANCH', message: 'هذا الحساب مش تابع لفرع البرنامج.' });
  if (online.error === 'BRANCH_NOT_SET') return res.status(403).json({ error: 'BRANCH_NOT_SET', message: 'الجهاز ده لسه مش متسجل على فرع. اضبط فرع الجهاز من الإعدادات الأول، وبعدها ادخل بأي حساب فرع.' });
  if (online.error === 'NO_PROFILE') return res.status(403).json({ error: 'NO_PROFILE', message: 'الحساب مالوش ملف موظف — كلم الإدارة.' });
  const cached = verifyCachedCredential(parsed.data.email, parsed.data.password);
  if (cached) { const refused = notATillAccount(cached.role); if (refused) return res.status(403).json(refused); }
  if (cached && !process.env.BRANCH_ID && cached.branchId) process.env.BRANCH_ID = cached.branchId;
  if (!cached) {
    // A machine that knows this person and refused the password is a wrong password, not a missing
    // internet line: telling a cashier "first sign-in needs internet" for a typo sends them to the router.
    if (hasCachedCredential(parsed.data.email)) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'البريد أو كلمة المرور غير صحيحة.' });
    }
    return res.status(401).json({ error: 'SIGN_IN_NEEDS_INTERNET', message: 'أول دخول على الجهاز يحتاج إنترنت. اتأكد من الاتصال وجرب تاني.' });
  }
  // Never lock a working till out of its own data: an old credential still signs in, and the answer
  // carries how old it is so the screen can ask for a fresh sign-in when the internet returns.
  return res.json({
    ...openSession(cached), offline: true,
    credentialAgeDays: cached.credentialAgeDays ?? null,
    credentialExpired: cached.credentialExpired === true,
  });
});
app.post('/v1/auth/logout', (req, res) => {
  closeSession(sessionToken(req) || '');
  res.json({ ok: true });
});

/**
 * Is the person at this till still allowed to work?
 *
 * The office can stop an account, and a stopped account that keeps selling is the worst of both worlds: the office
 * believes it is closed and the shop keeps taking money under it. Once every ten minutes, and only when the cloud
 * actually answers, this asks for the account's own row. Three answers are possible and only one closes anything:
 *   - the row says active = false -> the session ends here and the till says «الحساب موقوف»;
 *   - the row says active = true  -> nothing happens;
 *   - no answer at all (no internet, a timeout, a refused token, a row this account may not read) -> nothing happens,
 *     because a shop that cannot reach the office must still be able to sell.
 */
const ACCOUNT_CHECK_MS = 10 * 60_000;
const accountChecks = new Map<string, number>();
async function accountStopped(session: StaffSession, token: string): Promise<boolean> {
  if (!session.accessToken) return false; // an offline sign-in has nothing to ask with, and nothing to prove
  const userId = session.staff.userId;
  const now = clock.now().getTime();
  if (now - (accountChecks.get(userId) || 0) < ACCOUNT_CHECK_MS) return false;
  accountChecks.set(userId, now);
  try {
    const rows = await selectRows(`profiles?select=active&id=eq.${encodeURIComponent(userId)}`, session.accessToken);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (row && row.active === false) {
      closeSession(token);
      accountChecks.delete(userId);
      console.log('[auth] the office stopped this account; its session ended on this device');
      return true;
    }
    return false;
  } catch {
    return false; // no answer is not an answer: the till keeps working
  }
}

app.use(async (req, res, next) => {
  if (!STAFF_SIGNIN_ENABLED || !STAFF_ROUTES.some((pattern) => pattern.test(req.path))) return next();
  const session = await resolveStaff(sessionToken(req));
  if (!session) return res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول بحساب الفرع.' });
  const wrongJob = notATillAccount(session.staff.role);
  if (wrongJob) return res.status(403).json(wrongJob);
  if (await accountStopped(session, sessionToken(req) || '')) {
    return res.status(403).json({ error: 'ACCOUNT_INACTIVE', message: 'الحساب موقوف — كلم الإدارة.' });
  }
  (req as any).staff = session;
  rememberSession(session);
  next();
});
const staffOf = (req: express.Request) => (req as any).staff as StaffSession | undefined;

/**
 * May this account take a return? The answer comes from the permissions the office's matrix gave the account,
 * which travel with the session. A session with no matrix at all (an offline sign-in restored from the cached
 * credential) keeps the till trading: the office's own post_sale_return still decides when the return reaches
 * the cloud, and refusing a refund at a counter with no internet is worse than the check happening a minute later.
 */
function mayTakeReturn(staff: { permissions?: string[] | null }): boolean {
  const held = staff.permissions;
  // No matrix is not permission: an account the office gave no keys to, or a session that never read them. A refund is
  // money leaving the drawer, so the unknown answer is a refusal here.
  if (!Array.isArray(held)) return false;
  return held.includes('sales.return');
}

/**
 * May this account ring a sale? 0215 created `sales.create` for exactly this question ("until now 'who may sell'
 * was a role name inside the server, so the matrix could not answer it at all") and nothing ever read it: the
 * selling route only required an open shift, so an account the office gave no selling key still rang invoices.
 *
 * A matrix that never arrived fails open, the way the discount cap does: refusing a sale because a setting never
 * synced leaves the cashier stuck in front of a customer, which is worse than a key that was withheld. A matrix
 * that DID arrive is enforced exactly - an account without `sales.create` is told which key it is missing.
 */
function mayRingSale(staff: { permissions?: string[] | null }): boolean {
  const held = staff.permissions;
  // A matrix that never arrived still lets the till trade: refusing a sale because the office's settings have not
  // synced leaves the cashier in front of a customer with nothing to do. A matrix that DID arrive is enforced exactly -
  // an account holding no keys is an account the office gave none, and it used to sell because `[]` read as "unknown".
  if (!Array.isArray(held)) return true;
  return held.includes('sales.create');
}

/**
 * May this account take this action?
 *
 * The session carries the company's own permission matrix, so a branch program can answer the same question the
 * website answers with has_permission(). Two outcomes are deliberately different:
 *  - the matrix arrived and the key is not in it: refused, and the refusal names the key so the office can grant it;
 *  - the matrix never arrived (no internet when the person signed in): the route decides. A till action keeps working
 *    (`allow`), because a shop that cannot sell is worse than a key checked a minute later; an office action - a price,
 *    a stock adjustment, a restore - is refused (`deny`), because nobody has said this person may do it.
 */
// The rule lives in permissions.ts so it can be tested on its own: three cases, and the one that matters is that an
// empty matrix is not the same as a matrix that never arrived.
const holdsPerm = permVerdict;
function requirePerm(req: express.Request, res: express.Response, key: string, policy: PermPolicy = 'allow'): StaffSession | null {
  const session = staffOf(req);
  if (!session) {
    res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول بحساب الفرع أولًا.' });
    return null;
  }
  if (!holdsPerm(session.staff, key, policy)) {
    res.status(403).json({
      error: 'FORBIDDEN', key,
      message: `الحساب ده مالوش صلاحية (${key}) — كلم المكتب يمنحها لك، أو ادخل بحساب عنده الصلاحية.`,
    });
    return null;
  }
  return session;
}

// The newest session seen on this PC, so the replay timer has a token to work with.
let lastActiveSession: StaffSession | null = null;
const rememberSession = (session: StaffSession | undefined) => { if (session?.accessToken) lastActiveSession = session; };

app.get('/v1/auth/session', async (req, res) => {
  const session = staffOf(req);
  if (!session) return res.status(401).json({ error: 'SIGN_IN_REQUIRED' });
  // A session restored from the last run provisions the PC too, in case the first sign-in was offline.
  if (session.accessToken && !deviceStatus().id) {
    const device = await ensureDeviceRegistered(session);
    if (device.registered) void refreshMirror(session, { force: true }).catch(() => null);
  }
  // Whether this PC can sign this person in with no internet. A machine that never saw them online cannot, and the
  // screen has to say that rather than show an empty menu that looks like a broken program.
  let credentialCached = false;
  try { credentialCached = hasCachedCredential(session.staff.email); } catch { credentialCached = false; }
  res.json({ staff: session.staff, expiresAt: session.expiresAt, offline: session.offline, credentialCached, cloud: supabaseReady(), device: deviceStatus() });
});

// --- The website's own data, read with the signed-in person's token ---------------------
// The database raises refusals as bare codes, and a code was reaching the counter as the sentence
// («INVALID_RECEIVED_QUANTITY»), which the person receiving stock cannot act on.
const CLOUD_CODE_TEXT: Record<string, string> = {
  INVALID_RECEIVED_QUANTITY: 'الكمية المستلمة أكبر من الكمية المرسلة — راجع العدّ وأعد الاستلام.',
  TRANSFER_MUST_BE_APPROVED_FIRST: 'التحويل لسه ما اتوافقش عليه — لازم يتعتمد قبل الإرسال.',
  TRANSFER_SIDE_NOT_YOURS: 'التحويل ده مش تابع لفرعك.',
  TRANSFER_FROM_OWN_BRANCH: 'التحويل من نفس الفرع — اختار فرع تاني.',
  TRANSFER_NOT_FOUND: 'التحويل مش موجود — حدّث الشاشة.',
  INVALID_TRANSFER_STATE: 'التحويل في حالة مش بتسمح بالخطوة دي — حدّث الشاشة وشوف حالته.',
};
// Whatever the database raises, the counter reads a sentence: a bare code is not something a cashier can act on.
const cloudSentence = (code: string, message: string) => (message && message !== code ? message : CLOUD_CODE_TEXT[code] || `السحابة رفضت العملية (${code}) — راجع البيانات وأعد المحاولة.`);
function cloudFailure(res: express.Response, error: unknown) {
  if (error instanceof CloudError) {
    const offline = error.status >= 500 || error.code === 'CLOUD_NOT_CONFIGURED' || /fetch failed|timed out|network/i.test(error.code);
    return res.status(offline ? 503 : error.status).json({ error: offline ? 'CLOUD_UNREACHABLE' : error.code, message: offline ? 'تعذر الوصول للخادم. اتأكد من الإنترنت.' : cloudSentence(error.code, error.message) });
  }
  // A failure that is really "no internet" must not reach the operator as the runtime's English "fetch failed".
  const offline = error instanceof Error && /fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network|timed out/i.test(error.message);
  return res.status(502).json({ error: 'CLOUD_ERROR', message: offline ? 'تعذر الوصول للخادم. اتأكد من الإنترنت، والبيانات دي مش محفوظة على الجهاز.' : (error instanceof Error ? error.message : 'تعذر تنفيذ الطلب.') });
}
/** A mirrored screen only needs the person: without a token it serves the saved copy. */
function requireStaff(req: express.Request, res: express.Response): StaffSession | null {
  const session = staffOf(req);
  if (!session) { res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول بحساب الفرع.' }); return null; }
  return session;
}
function requireCloud(req: express.Request, res: express.Response): StaffSession | null {
  const session = staffOf(req);
  if (!session) { res.status(401).json({ error: 'SIGN_IN_REQUIRED' }); return null; }
  if (!session.accessToken) { res.status(503).json({ error: 'CLOUD_OFFLINE', message: 'هذه الشاشة تحتاج إنترنت — سجّل الدخول مرة وأنت متصل.' }); return null; }
  return session;
}

/** Everything the screens need about who and where they are; also the copy an offline day runs on. */
function isWarehouseLocation(kind: unknown) {
  return kind === 'main_warehouse' || kind === 'warehouse';
}

async function fetchContext(session: StaffSession) {
  if (!session.accessToken) throw new CloudError('CLOUD_OFFLINE', 503);
  const at = session.accessToken;
  const profile = (await selectRows(`profiles?select=id,full_name,role,branch_id,company_id&id=eq.${q(session.staff.userId)}`, at))?.[0] || null;
  const companyId = profile?.company_id || session.staff.companyId;
  const [company, branches, locations] = await Promise.all([
    companyId ? selectRows(`companies?select=id,name&id=eq.${q(companyId)}`, at) : Promise.resolve([]),
    companyId ? selectRows(`branches?select=id,code,name,active,address,phone&company_id=eq.${q(companyId)}&order=name.asc`, at) : Promise.resolve([]),
    companyId ? selectRows(`locations?select=id,name,kind,branch_id&company_id=eq.${q(companyId)}&active=eq.true&order=name.asc`, at) : Promise.resolve([]),
  ]);
  const branchId = profile?.branch_id || session.staff.branchId;
  // A company-wide account is one with no branch of its own; the super admin is the normal case. The website's own
  // row rules decide what it may read, so the till must not narrow it to `branch_id = ''` and show it nothing.
  const companyWide = !branchId;
  const ownPlaces = branchId ? (locations || []).filter((l: any) => l.branch_id === branchId) : [];
  const configuredLocation = getBranchLocationId();
  // A branch record can host both a branch and a warehouse. Prefer the till's provisioned location
  // only if it belongs to this account's branch; otherwise resolve the branch location first.
  // A company-wide account belongs to no branch. It works from the place this PC is set up for, and when the PC
  // names none it works from the company's first active branch place — a screen with no place at all cannot sell.
  const ownLocation = companyWide
    ? (locations || []).find((l: any) => l.id === configuredLocation)
      || (locations || []).find((l: any) => l.kind === 'branch')
      || (locations || [])[0] || null
    : ownPlaces.find((l: any) => l.id === configuredLocation && (l.kind === 'branch' || isWarehouseLocation(l.kind)))
      || ownPlaces.find((l: any) => l.kind === 'branch') || ownPlaces.find((l: any) => isWarehouseLocation(l.kind)) || null;
  const ownBranchId = companyWide ? (ownLocation?.branch_id || null) : branchId;
  const context = {
    staff: { id: session.staff.userId, name: profile?.full_name || session.staff.displayName, role: profile?.role || session.staff.role },
    company: company?.[0] || null,
    branch: (branches || []).find((b: any) => b.id === ownBranchId) || null,
    location: ownLocation,
    companyWide,
    branches: branches || [],
    locations: locations || [],
    offline: false,
  };
  try {
    db.prepare("insert into meta(key,value) values('branch_context',?) on conflict(key) do update set value=excluded.value").run(JSON.stringify(context));
    if (ownLocation?.id) db.prepare("insert into meta(key,value) values('branch_location_id',?) on conflict(key) do update set value=excluded.value").run(ownLocation.id);
  } catch { /* the copy is a convenience, never a failure */ }
  return context;
}

// Provisioning a branch PC that has never seen the internet. Export on a PC that has the data, carry the
// file on a USB stick, import on the new one. The import needs only the device token, because a fresh PC
// has no staff session yet; it carries no password and no session, so a person still signs in.
app.get('/v1/cloud/provision-bundle', (req, res) => {
  const session = requireStaff(req, res); if (!session) return;
  try { res.json(buildBundle()); }
  catch (error) { res.status(409).json({ error: 'PROVISION_NOT_READY', message: (error as Error).message }); }
});
app.post('/v1/provision/import', (req, res) => {
  try {
    const result = importBundle(req.body?.bundle ?? req.body);
    res.json({ ok: true, ...result });
  } catch (error) {
    res.status(400).json({ error: 'PROVISION_FAILED', message: (error as Error).message });
  }
});

app.get('/v1/cloud/context', async (req, res) => {
  const session = requireStaff(req, res); if (!session) return;
  try {
    res.json(await fetchContext(session));
  } catch (error) {
    const cached = cachedContext();
    // The device cache can outlive a sign-in. Reuse location only for the same branch, and
    // always paint the current session's identity rather than the previous cached staff member.
    if (cached && session.staff.branchId && cached.location?.branch_id === session.staff.branchId) {
      const { userId, displayName, email, role } = session.staff;
      return res.json({ ...cached, staff: { id: userId, name: displayName || email, role }, offline: true });
    }
    cloudFailure(res, error);
  }
});

function cachedContext() {
  const row = (db.prepare("select value from meta where key='branch_context'").get() as any)?.value;
  try { return row ? JSON.parse(row) : null; } catch { return null; }
}

/**
 * The branch's own rows, in the same shape the website returns, so a screen does not know the difference.
 *
 * Sales, returns, attendance and shifts happen on this machine. Reading them from the downloaded copy
 * meant a screen could be missing the last ten minutes of trading, and a day with no internet never saw
 * them at all. They are read from the local tables now and merged in front of the copy, newest first;
 * the copy still supplies everything the branch does not own (transfers, other people's shifts, points).
 * `sync_status` says whether the cloud has that row yet, so the screen can mark what is still on its way.
 */
function localRowsFor(table: string): any[] {
  if (table === 'sales') {
    const pending = new Set<string>();
    for (const row of db.prepare("select payload from outbox where event_type='sale.posted' and status in ('pending','failed','blocked')").all() as any[]) {
      try { const p = JSON.parse(row.payload); if (p.saleId) pending.add(String(p.saleId)); } catch { /* ignore a broken payload */ }
    }
    const customerName = db.prepare('select name from customers where id=?');
    const lines = db.prepare('select variant_id,quantity,unit_price_minor from sale_lines where sale_id=?');
    const sales = db.prepare('select id,invoice_no,customer_id,total_minor,paid_minor,status,training,occurred_at,cashier_name,cashier_id,over_quota from sales order by occurred_at desc limit 1000').all() as any[];
    return sales.map((sale) => ({
      ...sale,
      over_quota: !!sale.over_quota,
      customers: sale.customer_id ? { name: (customerName.get(sale.customer_id) as any)?.name || null } : null,
      sale_lines: lines.all(sale.id),
      sync_status: pending.has(String(sale.id)) ? 'pending' : 'synced',
      local: true,
    }));
  }
  if (table === 'returns') {
    const pending = new Set<string>();
    for (const row of db.prepare("select payload from outbox where event_type='return.posted' and status in ('pending','failed','blocked')").all() as any[]) {
      try { const p = JSON.parse(row.payload); if (p.returnId) pending.add(String(p.returnId)); } catch { /* ignore */ }
    }
    const rows = db.prepare('select id,original_sale_id,document_no,reason,refund_minor,created_at from returns order by created_at desc limit 1000').all() as any[];
    return rows.map((row) => ({ ...row, sync_status: pending.has(String(row.id)) ? 'pending' : 'synced', local: true }));
  }
  if (table === 'attendance') {
    const pending = new Set<string>();
    for (const row of db.prepare("select payload from outbox where event_type='attendance.recorded' and status in ('pending','failed','blocked')").all() as any[]) {
      try { const p = JSON.parse(row.payload); if (p.eventId) pending.add(String(p.eventId)); } catch { /* ignore */ }
    }
    const name = db.prepare('select display_name from staff_sessions where user_id=? order by created_at desc limit 1');
    const rows = db.prepare('select id,employee_id,event_type,occurred_at,clock_source,points,reason from attendance order by occurred_at desc limit 1000').all() as any[];
    return rows.map((row) => ({
      ...row,
      profiles: { full_name: (name.get(row.employee_id) as any)?.display_name || null },
      sync_status: pending.has(String(row.id)) ? 'pending' : 'synced',
      local: true,
    }));
  }
  if (table === 'balances') {
    // The shelf this machine holds. The stock screen used to depend on a downloaded copy alone, so a device that had
    // never synced showed nothing offline even though it knew every balance it was holding.
    const rows = db.prepare('select variant_id, location_id, on_hand, reserved from stock_balances order by variant_id').all() as any[];
    const variant = db.prepare('select v.sku, v.size, v.color, p.name, p.model_code, p.price_minor from variants v left join products p on p.id = v.product_id where v.id = ?');
    return rows.map((row) => {
      const v = (variant.get(row.variant_id) as any) || {};
      return {
        id: `${row.variant_id}:${row.location_id}`,
        variant_id: row.variant_id,
        location_id: row.location_id,
        on_hand: row.on_hand,
        reserved: row.reserved,
        available_quantity: Number(row.on_hand || 0) - Number(row.reserved || 0),
        variants: { sku: v.sku || null, size: v.size || null, color_name: v.color || null, models: { name: v.name || null, code: v.model_code || null } },
        local: true,
      };
    });
  }
  if (table === 'shifts') {
    const rows = db.prepare('select id,cashier_id,cashier_name,opened_at,closed_at,opening_cash_minor,expected_cash_minor,actual_cash_minor,variance_minor from shifts order by opened_at desc limit 500').all() as any[];
    return rows.map((row) => ({ ...row, profiles: { full_name: row.cashier_name || null }, local: true }));
  }
  return [];
}

/** One shape for every mirrored screen: the rows, when they were pulled, and whether we are offline. */
async function serveMirror(req: express.Request, res: express.Response, table: 'sales' | 'returns' | 'attendance' | 'shifts' | 'transfers' | 'balances' | 'employees' | 'schedule' | 'points') {
  const session = requireStaff(req, res); if (!session) return;
  rememberSession(session);
  // A refresh that throws is the same answer as a refresh that says no: the screen draws the copy on the device.
  // Without this, one unreachable cloud blanked a screen that already had every row it needed.
  let refresh: { ok: boolean; error?: string };
  try {
    refresh = session.accessToken ? await refreshMirror(session, { force: req.query.refresh === '1' }) : { ok: false, error: 'CLOUD_OFFLINE' };
  } catch (error) {
    refresh = { ok: false, error: (error as Error).message };
  }
  // We just talked to the cloud, so anything the branch accepted while offline goes now, not on the tick.
  if (refresh.ok && session.accessToken && pendingReplayCount() > 0) void replayNow(session).catch(() => null);
  const local = localRowsFor(table);
  const mirrored = readMirror(table) as any[];
  // The branch's own rows win: a sale made here is in front of the copy even before the cloud has it. A balance has
  // no id of its own - it is a quantity per item per place - so it is matched on that pair, or the same shelf appears
  // twice, once from the device and once from the copy.
  const keyOf = (row: any) => (table === 'balances' ? `${row.variant_id}:${row.location_id}` : String(row.id));
  const seen = new Set(local.map(keyOf));
  const rows = local.concat(mirrored.filter((row) => !seen.has(keyOf(row))));
  const age = mirrorAge();
  if (!rows.length && !refresh.ok) {
    return res.status(503).json({ error: 'MIRROR_EMPTY', message: 'مفيش نسخة محفوظة من البيانات دي على الجهاز، والإنترنت مش متاح. اتصل بالنت مرة واحدة.', fetchedAt: age.fetchedAt, ageMs: age.ageMs, lastError: age.error });
  }
  res.json({ rows, fetchedAt: age.fetchedAt, ageMs: age.ageMs, stale: age.ageMs === null || age.ageMs > mirrorRefreshWindowMs(), offline: !refresh.ok, lastError: refresh.ok ? null : refresh.error });
}

app.get('/v1/cloud/stock', (req, res) => void serveMirror(req, res, 'balances'));
app.get('/v1/cloud/sales', (req, res) => void serveMirror(req, res, 'sales'));
app.get('/v1/cloud/returns', (req, res) => void serveMirror(req, res, 'returns'));
app.get('/v1/cloud/attendance', (req, res) => void serveMirror(req, res, 'attendance'));
app.get('/v1/cloud/shifts', (req, res) => void serveMirror(req, res, 'shifts'));
app.get('/v1/cloud/transfers', (req, res) => void serveMirror(req, res, 'transfers'));
app.get('/v1/cloud/employees', (req, res) => void serveMirror(req, res, 'employees'));
app.get('/v1/cloud/schedule', (req, res) => void serveMirror(req, res, 'schedule'));
app.get('/v1/cloud/points', (req, res) => void serveMirror(req, res, 'points'));

app.get('/v1/cloud/sales/:id', async (req, res) => {
  const session = requireStaff(req, res); if (!session) return;
  if (session.accessToken) await refreshMirror(session);
  const sale = readMirrorOne('sales', req.params.id);
  if (!sale) return res.status(404).json({ error: 'SALE_NOT_FOUND' });
  res.json(sale);
});

/**
 * The sale a reprint may print, and nothing else. Two gates, both of them the database's own answer:
 *   1. the mirror this till synced, which only ever received the rows the account's row rules allowed;
 *   2. for an invoice older than the mirror, a read with the account's own token, which the same rules scope.
 * The branch comparison after the cloud read is not a second rule: it compares against profiles.branch_id, the very
 * column current_branch_id() reads inside those policies, so it cannot drift from what the database decided.
 */
app.get('/v1/sales/reprint/:id', async (req, res) => {
  const session = requireStaff(req, res); if (!session) return;
  const id = String(req.params.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'INVALID_SALE_ID' });
  const ownBranch = session.staff.branchId || '';
  const elsewhere = (row: any) => {
    const rowBranch = row?.branch_id || row?.branches?.id || '';
    return Boolean(ownBranch && rowBranch && String(rowBranch) !== String(ownBranch));
  };
  const mirrored = readMirrorOne('sales', id);
  if (mirrored) {
    if (elsewhere(mirrored)) return res.status(403).json({ error: 'SALE_OUT_OF_BRANCH', message: 'الفاتورة دي مش تابعة لفرع الحساب.' });
    return res.json({ ...mirrored, source: 'mirror' });
  }
  if (!session.accessToken) return res.status(404).json({ error: 'SALE_NOT_FOUND', message: 'الفاتورة مش في نسخة الجهاز، والنت مش متاح دلوقتي.' });
  try {
    const select = 'id,invoice_no,branch_id,occurred_at,total_minor,paid_minor,discount_minor,status,customers(name,phone_last4),branches(id,name),sale_lines(quantity,unit_price_minor,discount_minor,list_price_minor,compare_at_minor,variants(sku,size,color_name,models(name))),sale_payments(method,amount_minor)';
    const rows = await selectRows(`sales?select=${select}&id=eq.${q(id)}`, session.accessToken);
    const sale = Array.isArray(rows) ? rows[0] : null;
    if (!sale) return res.status(404).json({ error: 'SALE_NOT_FOUND', message: 'الفاتورة مش موجودة أو مش متاحة للحساب ده.' });
    if (elsewhere(sale)) return res.status(403).json({ error: 'SALE_OUT_OF_BRANCH', message: 'الفاتورة دي مش تابعة لفرع الحساب.' });
    res.json({ ...sale, source: 'cloud' });
  } catch (error) { cloudFailure(res, error); }
});

app.get('/v1/cloud/availability', async (req, res) => {
  const session = requireCloud(req, res); if (!session) return;
  try {
    const variantId = typeof req.query.variant_id === 'string' ? req.query.variant_id : null;
    const [rows, context] = await Promise.all([
      rpc('branch_availability', { p_variant: variantId }, session.accessToken),
      fetchContext(session).catch(() => null),
    ]);
    // Use the signed-in account's own location, not the role or a previous account's cached context.
    // If context is missing, fail closed on warehouse data.
    const warehouse = isWarehouseLocation(context?.location?.kind);
    // A company-wide account is neither a branch nor a warehouse: both filters are wrong for it, so it sees every
    // place. Hiding the warehouse from the super admin was the same defect as hiding the branches.
    const companyWideAccount = (context as any)?.companyWide === true;
    const visible = (Array.isArray(rows) ? rows : []).filter((row: any) => companyWideAccount || warehouse === isWarehouseLocation(row.location_kind));
    res.json(visible);
  } catch (error) { cloudFailure(res, error); }
});

app.post('/v1/cloud/transfers', async (req, res) => {
const permitted = requirePerm(req, res, 'stock.transfer', 'deny'); if (!permitted) return;
  const session = requireCloud(req, res); if (!session) return;
  const parsed = z.object({
    fromLocationId: z.string().uuid(),
    lines: z.array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().positive().max(1000) })).min(1).max(100),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_TRANSFER', message: 'راجع المخزن المرسل والكميات.' });
  const toLocationId = await ownLocationId(session);
  if (!toLocationId) return res.status(409).json({ error: 'BRANCH_LOCATION_MISSING', message: 'الفرع مالوش مخزن مسجل — كلم الإدارة.' });
  try {
    const id = await rpc('create_stock_transfer', {
      p_from: parsed.data.fromLocationId, p_to: toLocationId, p_document_no: null,
      p_lines: parsed.data.lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
    }, session.accessToken);
    await refreshMirror(session, { force: true });
    return res.status(201).json({ id, queued: false });
  } catch (error) {
    const offline = !(error instanceof CloudError) || error.status >= 500 || /fetch failed|timed out|network|CLOUD_/i.test(error.code);
    if (offline) {
      const id = queueTransfer({ fromLocationId: parsed.data.fromLocationId, toLocationId, lines: parsed.data.lines });
      return res.status(202).json({ id, queued: true, message: 'الطلب محفوظ على الجهاز وهيتسجل أول ما النت يرجع.' });
    }
    cloudFailure(res, error);
  }
});

// Asking the warehouse for an item the branch cannot see. The database has a dedicated function for
// this: it picks the warehouse itself and reveals no stock numbers, which is the rule a branch lives by.
app.post('/v1/cloud/warehouse-request', async (req, res) => {
const permitted = requirePerm(req, res, 'stock.transfer', 'deny'); if (!permitted) return;
  const session = requireCloud(req, res); if (!session) return;
  const parsed = z.object({ variantId: z.string().uuid(), quantity: z.number().int().positive().max(1000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_REQUEST', message: 'راجع الصنف والكمية.' });
  try {
    const id = await rpc('request_from_warehouse', { p_variant: parsed.data.variantId, p_quantity: parsed.data.quantity }, session.accessToken);
    await refreshMirror(session, { force: true });
    res.status(201).json({ id, queued: false });
  } catch (error) {
    const offline = !(error instanceof CloudError) || error.status >= 500 || /fetch failed|timed out|network|CLOUD_/i.test(error.code);
    if (offline) {
      queueWarehouseRequest(parsed.data.variantId, parsed.data.quantity);
      return res.status(202).json({ queued: true, message: 'الطلب محفوظ على الجهاز وهيتسجل أول ما النت يرجع.' });
    }
    cloudFailure(res, error);
  }
});

// The sending half of a transfer. A branch that another branch asked stock from has to approve the
// request and then dispatch it; the till could only receive and refuse, so the request stalled.
for (const [action, rpcName] of [['approve', 'approve_stock_transfer'], ['dispatch', 'dispatch_stock_transfer']] as const) {
  app.post(`/v1/cloud/transfers/:id/${action}`, async (req, res) => {
    const session = requireCloud(req, res); if (!session) return;
    const id = String(req.params.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'INVALID_TRANSFER' });
    try {
      await rpc(rpcName, { p_transfer: id }, session.accessToken);
      await refreshMirror(session, { force: true });
      res.json({ ok: true, action, queued: false });
    } catch (error) {
      const offline = !(error instanceof CloudError) || error.status >= 500 || /fetch failed|timed out|network|CLOUD_/i.test(error.code);
      if (offline) {
        queueTransferAction(action, id);
        return res.status(202).json({ queued: true, message: 'الطلب محفوظ على الجهاز وهيتنفذ أول ما النت يرجع.' });
      }
      cloudFailure(res, error);
    }
  });
}

// A shipment that never arrives: the outstanding quantity goes back to the shelf it left (0260). The sender calls it
// when the goods come back, the receiver when they never turned up; the part already received stays where it is.
app.post('/v1/cloud/transfers/:id/return', async (req, res) => {
const permitted = requirePerm(req, res, 'stock.transfer', 'deny'); if (!permitted) return;
  const session = requireCloud(req, res); if (!session) return;
  const id = String(req.params.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'INVALID_TRANSFER' });
  const reason = String(req.body?.reason || '').slice(0, 300) || null;
  try {
    await rpc('return_stock_transfer', { p_transfer: id, p_reason: reason }, session.accessToken);
    await refreshMirror(session, { force: true });
    res.json({ ok: true, action: 'return', queued: false });
  } catch (error) {
    const offline = !(error instanceof CloudError) || error.status >= 500 || /fetch failed|timed out|network|CLOUD_/i.test(error.code);
    if (offline) {
      queueTransferAction('return', id, { reason: reason || undefined });
      return res.status(202).json({ queued: true, message: 'الإرجاع محفوظ على الجهاز وهيتنفذ أول ما النت يرجع.' });
    }
    cloudFailure(res, error);
  }
});

app.post('/v1/cloud/transfers/:id/receive', async (req, res) => {
const permitted = requirePerm(req, res, 'stock.transfer', 'deny'); if (!permitted) return;
  const session = requireCloud(req, res); if (!session) return;
  const parsed = z.object({ lines: z.array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().min(0).max(1000) })).min(1).max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_RECEIPT', message: 'راجع الكميات المستلمة.' });
  try {
    const status = await rpc('receive_stock_transfer', { p_transfer: req.params.id, p_lines: parsed.data.lines }, session.accessToken);
    await refreshMirror(session, { force: true });
    res.json({ status });
  } catch (error) {
    const offline = !(error instanceof CloudError) || error.status >= 500 || /fetch failed|timed out|network|CLOUD_/i.test(error.code);
    if (offline) {
      queueTransferAction('receive', String(req.params.id), { lines: parsed.data.lines });
      return res.status(202).json({ queued: true, message: 'الاستلام محفوظ على الجهاز وهيتسجل أول ما النت يرجع.' });
    }
    cloudFailure(res, error);
  }
});

app.post('/v1/cloud/transfers/:id/refuse', async (req, res) => {
const permitted = requirePerm(req, res, 'stock.transfer', 'deny'); if (!permitted) return;
  const session = requireCloud(req, res); if (!session) return;
  try {
    await rpc('refuse_stock_transfer', { p_transfer: req.params.id, p_reason: String(req.body?.reason || '').slice(0, 300) || null }, session.accessToken);
    await refreshMirror(session, { force: true });
    res.json({ ok: true });
  } catch (error) {
    const offline = !(error instanceof CloudError) || error.status >= 500 || /fetch failed|timed out|network|CLOUD_/i.test(error.code);
    if (offline) {
      queueTransferAction('refuse', String(req.params.id), { reason: String(req.body?.reason || '').slice(0, 300) || undefined });
      return res.status(202).json({ queued: true, message: 'الرفض محفوظ على الجهاز وهيتسجل أول ما النت يرجع.' });
    }
    cloudFailure(res, error);
  }
});

/**
 * The stages of one transfer, the way the site shows them: built from the audit log and the stock
 * movements, fetched only when someone opens the transfer (no extra read on every refresh). Offline,
 * the stages we can know from the transfer itself are still shown.
 */
app.get('/v1/cloud/transfers/:id/timeline', async (req, res) => {
  const session = requireCloud(req, res); if (!session) return;
  const id = String(req.params.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'INVALID_ID', message: 'رقم التحويل غير صالح.' });
  try {
    const [audit, movements] = await Promise.all([
      selectRows(`audit_logs?select=action,created_at,after_data,actor:profiles!audit_logs_actor_id_fkey(full_name)&entity=eq.transfer&entity_id=eq.${id}&order=created_at`, session.accessToken),
      selectRows(`stock_movements?select=kind,created_at,quantity_delta&reference_type=eq.transfer&reference_id=eq.${id}&order=created_at`, session.accessToken),
    ]);
    const LABELS: Record<string, string> = {
      'transfer.created': 'تم إنشاء الطلب', 'transfer.approved': 'اعتماد الطلب',
      'transfer.dispatched': 'طلع للتسليم', 'transfer.received': 'تم الاستلام', 'transfer.refused': 'رفض الطلب',
    };
    const stages: Array<{ key: string; label: string; at: string | null; who: string | null; note?: string }> = [];
    for (const row of Array.isArray(audit) ? audit : []) {
      const label = LABELS[row.action];
      if (!label) continue;
      const after = row.after_data || {};
      stages.push({
        key: `${row.action}-${row.created_at}`, label, at: row.created_at, who: row.actor?.full_name || null,
        note: row.action === 'transfer.refused' ? String(after.reason || '')
          : row.action === 'transfer.received' ? (after.status === 'completed' ? 'استلام كامل' : 'استلام جزئي') : '',
      });
    }
    for (const move of Array.isArray(movements) ? movements : []) {
      stages.push({ key: `move-${move.created_at}-${move.kind}`, label: move.kind === 'transfer_out' ? 'طلع للتسليم (حركة المخزون)' : 'تم الاستلام (حركة المخزون)', at: move.created_at, who: null, note: `${Number(move.quantity_delta || 0)} قطعة` });
    }
    stages.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
    res.json({ stages, offline: false });
  } catch (error) {
    if (error instanceof CloudError) return res.json({ stages: [], offline: true, message: 'التتبع التفصيلي يحتاج إنترنت.' });
    cloudFailure(res, error);
  }
});

/** Reviewing a closed shift, and closing a forgotten one administratively — the site's two actions. */
app.post('/v1/cloud/shifts/:id/review', async (req, res) => {
const permitted = requirePerm(req, res, 'shifts.review', 'deny'); if (!permitted) return;
  const session = requireCloud(req, res); if (!session) return;
  const note = String(req.body?.note || '').trim();
  if (note.length > 0 && note.length < 5) return res.status(400).json({ error: 'REASON_REQUIRED', message: 'السبب مطلوب (٥ أحرف على الأقل).' });
  try {
    await rpc('review_cash_shift', { p_shift: req.params.id, p_note: note || null }, session.accessToken);
    await refreshMirror(session, { force: true });
    res.json({ ok: true });
  } catch (error) { cloudFailure(res, error); }
});

app.post('/v1/cloud/shifts/:id/force-close', async (req, res) => {
const permitted = requirePerm(req, res, 'shifts.force_close', 'deny'); if (!permitted) return;
  const session = requireCloud(req, res); if (!session) return;
  const reason = String(req.body?.reason || '').trim();
  const cash = Number(req.body?.actualCashMinor);
  if (reason.length < 5) return res.status(400).json({ error: 'REASON_REQUIRED', message: 'السبب مطلوب (٥ أحرف على الأقل).' });
  if (!Number.isFinite(cash) || cash < 0) return res.status(400).json({ error: 'INVALID_AMOUNT', message: 'النقد الفعلي غير صالح.' });
  try {
    await rpc('force_close_cash_shift', { p_shift: req.params.id, p_actual_cash_minor: Math.round(cash), p_reason: reason }, session.accessToken);
    await refreshMirror(session, { force: true });
    res.json({ ok: true });
  } catch (error) { cloudFailure(res, error); }
});

/** What is waiting on the device to be sent, so the screens can show it as «قيد الإرسال». */
app.get('/v1/cloud/queue', (req, res) => {
  if (!staffOf(req)) return res.status(401).json({ error: 'SIGN_IN_REQUIRED' });
  res.json({ items: queuedTransfers(), mirror: mirrorAge() });
});

app.post('/v1/cloud/mirror', async (req, res) => {
  const session = requireStaff(req, res); if (!session) return;
  const result = session.accessToken ? await refreshMirror(session, { force: true }) : { ok: false, error: 'CLOUD_OFFLINE' };
  res.json({ ...result, ...mirrorAge() });
});

app.get('/v1/cloud/expenses', async (req, res) => {
  const session = requireStaff(req, res); if (!session) return;
  try {
    if (!session.accessToken) throw new CloudError('CLOUD_OFFLINE', 503);
    // Expenses are not mirrored: they are read when the screen opens, and the screen says so when offline.
    const rows = await selectRows('expenses?select=id,category,amount_minor,description,created_at,branches(name)&order=created_at.desc&limit=500', session.accessToken);
    res.json(Array.isArray(rows) ? rows : []);
  } catch (error) { cloudFailure(res, error); }
});

app.get('/v1/cloud/branches', async (req, res) => {
  const session = requireStaff(req, res); if (!session) return;
  try {
    if (!session.accessToken) throw new CloudError('CLOUD_OFFLINE', 503);
    const [rows, places] = await Promise.all([
      selectRows('branches?select=id,code,name,active&order=name.asc&limit=200', session.accessToken),
      selectRows('locations?select=id,branch_id,name,kind,active&limit=500', session.accessToken),
    ]);
    // A place that only has a warehouse is not a branch: the main warehouse is where stock is asked for,
    // not a branch the till lists or offers. One extra read, only on the branches screen.
    const locations = Array.isArray(places) ? places : [];
    const annotated = (Array.isArray(rows) ? rows : []).map((branch: any) => {
      const mine = locations.filter((location: any) => location.branch_id === branch.id && location.active !== false);
      const branchPlaces = mine.filter((location: any) => location.kind === 'branch');
      const warehouses = mine.filter((location: any) => location.kind === 'main_warehouse');
      // The online store has a place but it is not a shop a transfer can go to: it is where the website's orders are
      // held. A branch with no counter place and an online place is the storefront, and no screen offers it as a branch.
      // The office's own rule: the online store is a branch row so online orders have a home in the reports (0133), and
      // it is named by its code. It has no till, no drawer and no staff, so no screen may offer it as a place to work.
      const storefrontOnly = String(branch.code || '').toUpperCase() === 'ONLINE'
        || (branchPlaces.length === 0 && mine.some((location: any) => location.kind === 'online'));
      return { ...branch, warehouse_only: branchPlaces.length === 0 && warehouses.length > 0, storefront_only: storefrontOnly, warehouse_names: warehouses.map((w: any) => w.name) };
    });
    res.json(annotated);
  } catch (error) {
    const cached = cachedContext();
    if (cached?.branches) return res.json(cached.branches);
    cloudFailure(res, error);
  }
});

// --- The website's newer screens, read with the same token and the same row rules -----------------------
// Online orders. The till shows the list and offers the transitions; the API's own function decides whether this
// account may make them, and its refusal is translated here so the counter reads a sentence, not a code.
const ORDER_REFUSALS: Record<string, string> = {
  FORBIDDEN: 'الحساب ده مش مسموح له يغيّر حالة طلب — دي شغل الأونلاين أو الإدارة.',
  INVALID_ORDER_TRANSITION: 'الخطوة دي مش متاحة من حالة الطلب الحالية.',
  ORDER_RESERVATION_EXPIRED: 'الحجز على الكمية انتهى — لازم إعادة حجز أو إلغاء الطلب.',
  ORDER_NOT_FOUND: 'الطلب مش موجود.',
};

app.get('/v1/cloud/orders', async (req, res) => {
  const session = requireCloud(req, res); if (!session) return;
  try {
    // The order sheet needs the customer's phone, governorate and address, the same fields the admin prints. If this
    // account may not read them, the lean select keeps the screen working and the sheet shows what it has.
    const base = 'online_orders?select=id,order_no,status,payment_status,shipping_status,subtotal_minor,total_minor,source,created_at,reserved_until,online_order_lines(quantity,unit_price_minor,variants(sku,size,color_name,models(name)))';
    let rows: any;
    try {
      rows = await selectRows(`${base},customers(name,phone_last4,phone_normalized,governorate,address)&order=created_at.desc&limit=100`, session.accessToken);
    } catch {
      rows = await selectRows(`${base},customers(name,phone_last4)&order=created_at.desc&limit=100`, session.accessToken);
    }
    res.json(Array.isArray(rows) ? rows : []);
  } catch (error) { cloudFailure(res, error); }
});

app.post('/v1/cloud/orders/:id/status', async (req, res) => {
const permitted = requirePerm(req, res, 'orders.manage', 'deny'); if (!permitted) return;
  const session = requireCloud(req, res); if (!session) return;
  const status = String(req.body?.status || '');
  if (!['confirmed', 'preparing', 'shipped', 'fulfilled', 'cancelled'].includes(status)) {
    return res.status(400).json({ error: 'INVALID_ORDER_STATUS', message: 'حالة الطلب غير معروفة.' });
  }
  try {
    await rpc('transition_online_order', { p_order: req.params.id, p_status: status }, session.accessToken);
    res.json({ ok: true, status });
  } catch (error) {
    const code = (error as any)?.code || '';
    const known = ORDER_REFUSALS[String(code).replace(/^.*?"?(FORBIDDEN|INVALID_ORDER_TRANSITION|ORDER_RESERVATION_EXPIRED|ORDER_NOT_FOUND)"?.*$/, '$1')];
    if (known) return res.status(409).json({ error: code || 'ORDER_REFUSED', message: known });
    cloudFailure(res, error);
  }
});

// المشتريات والتوريدات: the supplier deliveries, the supplier returns and the stock counts, in one screen.
app.get('/v1/cloud/purchases', async (req, res) => {
  const session = requireCloud(req, res); if (!session) return;
  try {
    const rows = await selectRows('purchase_receipts?select=id,document_no,supplier_name,occurred_at,total_cost_minor,cashier_name,source,purchase_receipt_lines(sku,quantity,unit_cost_minor)&order=occurred_at.desc&limit=100', session.accessToken);
    res.json(Array.isArray(rows) ? rows : []);
  } catch (error) { cloudFailure(res, error); }
});

app.get('/v1/cloud/supplier-returns', async (req, res) => {
  const session = requireCloud(req, res); if (!session) return;
  try {
    const rows = await selectRows('supplier_returns?select=id,document_no,supplier_name,quantity,cost_minor,reason,occurred_at,receipt_document_no&order=occurred_at.desc&limit=100', session.accessToken);
    res.json(Array.isArray(rows) ? rows : []);
  } catch (error) { cloudFailure(res, error); }
});

app.get('/v1/cloud/stock-counts', async (req, res) => {
  const session = requireCloud(req, res); if (!session) return;
  try {
    const rows = await selectRows('stock_counts?select=id,count_id,reason,occurred_at,cashier_name,stock_count_lines(expected,counted,delta)&order=occurred_at.desc&limit=50', session.accessToken);
    res.json(Array.isArray(rows) ? rows : []);
  } catch (error) { cloudFailure(res, error); }
});

// طلب صلاحية: the branch asks for a permission with a reason, the office approves it, the grant takes effect.
app.get('/v1/cloud/permission-actions', async (req, res) => {
  const session = requireCloud(req, res); if (!session) return;
  try {
    const rows = await selectRows('sensitive_actions?select=action_key,level,description&order=action_key.asc&limit=200', session.accessToken);
    res.json(Array.isArray(rows) ? rows : []);
  } catch (error) { cloudFailure(res, error); }
});

// The permissions screen has to open on a day with no internet: the branch asks for a key, and then wants to read the
// office's answer. It used to answer CLOUD_OFFLINE and the screen showed nothing, so the request looked lost. The rows
// are mirrored now, and the answer served from the copy is marked as a copy rather than passed off as live.
app.get('/v1/cloud/permission-requests', async (req, res) => {
  const session = staffOf(req);
  if (!session) return res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول بحساب الفرع.' });
  const saved = () => {
    try { return readMirror<any>('permission_grants'); } catch { return []; }
  };
  if (!session.accessToken) return res.json(saved());
  try {
    const rows = await selectRows('permission_grants?select=id,permission,scope,status,reason,created_at,expires_at,remaining_uses&order=created_at.desc&limit=100', session.accessToken);
    res.json(Array.isArray(rows) ? rows : saved());
  } catch (error) {
    const rows = saved();
    if (rows.length > 0) return res.json(rows);
    cloudFailure(res, error);
  }
});

app.post('/v1/cloud/permission-requests', async (req, res) => {
  const session = requireCloud(req, res); if (!session) return;
  const permission = String(req.body?.permission || '').trim().slice(0, 120);
  const scope = String(req.body?.scope || 'company').trim().slice(0, 40);
  const reason = String(req.body?.reason || '').trim().slice(0, 300);
  if (!permission) return res.status(400).json({ error: 'PERMISSION_REQUIRED', message: 'اختر الصلاحية المطلوبة.' });
  if (reason.length < 8) return res.status(400).json({ error: 'REASON_REQUIRED', message: 'اكتب سبب الطلب (٨ حروف على الأقل) — الإدارة بتقرر على السبب.' });
  try {
    const id = await rpc('request_permission', { p_permission: permission, p_scope: scope, p_reason: reason }, session.accessToken);
    res.status(201).json({ ok: true, id });
  } catch (error) {
    const code = String((error as any)?.code || '');
    const known: Record<string, string> = {
      REQUEST_ALREADY_OPEN: 'فيه طلب مفتوح لنفس الصلاحية — استنى رد الإدارة.',
      UNKNOWN_SENSITIVE_ACTION: 'الصلاحية دي مش معروفة للإدارة.',
      INVALID_PERMISSION_REQUEST: 'السبب قصير أو ناقص.',
      FORBIDDEN: 'الحساب ده مش مسموح له يطلب صلاحية.',
    };
    const key = Object.keys(known).find((k) => code.includes(k));
    if (key) return res.status(409).json({ error: key, message: known[key] });
    cloudFailure(res, error);
  }
});

/** The branch's own stock location, resolved from the signed-in profile when the device has none. */
async function ownLocationId(session: StaffSession): Promise<string | null> {
  const configured = getBranchLocationId();
  if (configured && configured !== 'branch') return configured;
  const cached = cachedContext();
  if (cached?.location?.id) return cached.location.id;
  // A company-wide account has no branch to look up: it works from the company's first active branch place.
  const query = session.staff.branchId
    ? `locations?select=id,branch_id,kind&branch_id=eq.${q(session.staff.branchId)}&active=eq.true&limit=5`
    : 'locations?select=id,branch_id,kind&active=eq.true&order=name.asc&limit=50';
  const locations = await selectRows(query, session.accessToken);
  const own = (locations || []).find((l: any) => l.kind === 'branch') || (locations || [])[0];
  return own?.id || null;
}

// --- Health, summary, catalog -----------------------------------------------------------
app.get('/health', (_req, res) => res.json({
  ok: true,
  local: true,
  deviceId: process.env.BRANCH_DEVICE_ID || 'not-configured',
  pending: (db.prepare("select count(*) n from outbox where status in ('pending','failed','blocked')").get() as any).n,
  blocked: (db.prepare("select count(*) n from outbox where status='blocked'").get() as any).n,
  lastSync: (db.prepare("select value from sync_state where key='last_success'").get() as any)?.value || null,
  locationConfigured: !!process.env.BRANCH_LOCATION_ID,
  bootstrapped: (db.prepare("select value from sync_state where key='bootstrapped'").get() as any)?.value === '1',
  bootstrap: readProgress(db),
  lastError: (db.prepare("select value from sync_state where key='last_error'").get() as any)?.value || null,
  cloud: supabaseReady(),
  apiUrl: apiUrl() || null,
  device: deviceStatus(),
}));

// What the last run was doing when it stopped. Read once at boot; the cashier sees it on the first screen.
const bootReport = oplog.openSession();
const bootRecovery = (() => {
  if (!bootReport.unclean) return '';
  // The log is the honest witness: the last money action it names is the one that was running.
  const tail = oplog.tailLines(20).reverse();
  const last = tail.find((e) => e.op === 'sale' || e.op === 'shift.close' || e.op === 'cash.move');
  const at = String(last?.ts || bootReport.previous?.at || '').replace('T', ' ').slice(0, 16);
  if (!last) return `الجهاز قفل قبل كده الساعة ${at} من غير ما يقفل بشكل سليم. الحركات المحفوظة في الطابور هتترفع لوحدها لما النت يرجع.`;
  const label = last.op === 'sale' ? `فاتورة ${last.id || ''}` : last.op === 'shift.close' ? 'إغلاق وردية' : `حركة نقدية ${last.id || ''}`;
  const saleInTill = last.op === 'sale' && last.id && db.prepare('select id from sales where invoice_no=?').get(last.id);
  if (last.op === 'sale' && saleInTill) {
    return `الجهاز قفل قبل كده أثناء ${label} الساعة ${at}. الفاتورة محفوظة في الجهاز، والإيصال ممكن يكون ما طبعش — F10 يعيد طباعة آخر فاتورة.`;
  }
  if (last.op === 'sale') {
    return `الجهاز قفل قبل كده أثناء ${label} الساعة ${at}. الفاتورة ما اتسجلتش في الجهاز خالص — راجع الدرج، ولو اتدفع اكتب البيع تاني.`;
  }
  return `الجهاز قفل قبل كده أثناء ${label} الساعة ${at}. راجع الحركة دي قبل ما تفتح وردية جديدة.`;
})();
clock.startWatching(60_000);
oplog.note('boot.pending', { pending: Number((db.prepare("select count(*) n from outbox where status<>'synced'").get() as any)?.n || 0) });
process.on('SIGTERM', () => { oplog.closeSession(); process.exit(0); });
process.on('SIGINT', () => { oplog.closeSession(); process.exit(0); });

app.get('/v1/summary', (_req, res) => {
  const start = getTodayStart();
  const today = db.prepare("select count(*) invoices, coalesce(sum(total_minor),0) total_minor from sales where occurred_at>=? and status<>'void'").get(start) as any;
  // A voided invoice is not a sale, but the shop still wants to know it happened: counted, never summed.
  const voidsToday = db.prepare("select count(*) n, coalesce(sum(total_minor),0) total_minor from sales where occurred_at>=? and status='void'").get(start) as any;
  const pending = db.prepare("select count(*) n from outbox where status in ('pending','failed','blocked','rejected')").get() as any;
  const failed = db.prepare("select count(*) n from outbox where status='failed'").get() as any;
  const blocked = db.prepare("select count(*) n from outbox where status='blocked'").get() as any;
  const shift = db.prepare('select id,opened_at,opening_cash_minor from shifts where closed_at is null order by opened_at desc limit 1').get() || null;
  const products = db.prepare('select count(*) n from variants where active=1').get() as any;
  // The cashier's own share of the truth: invoices this device sold that came back flagged at sync.
  const flagged = db.prepare('select count(*) n from sale_flags f join sales s on s.invoice_no=f.invoice_no').get() as any;
  // What is stuck, and why: a count alone tells the cashier something is wrong but not what to do about it.
  // One entry per stuck movement, newest first, each with its own document number and its own reason: a paragraph
  // of them run together reads as noise, and noise is the one shape that makes a real refusal look ignorable.
  const syncIssues = (db.prepare(`select event_type, status, last_error, attempts, created_at,
      coalesce(json_extract(payload,'$.invoiceNo'), json_extract(payload,'$.documentNo'), json_extract(payload,'$.returnId'), '') as document
    from outbox where status in ('failed','blocked','rejected') order by created_at desc, rowid desc limit 20`).all() as any[])
    .map((row) => ({ type: row.event_type, status: row.status, document: row.document || '', reason: String(row.last_error || '').slice(0, 200), attempts: Number(row.attempts || 0), at: row.created_at }));
  // A till with no offline allowance looks perfectly ready and cannot sell the moment the internet drops. That is
  // the same silence as a refund with no cashbox, so it is said out loud on the screen instead.
  const quotaRows = db.prepare('select count(*) n, coalesce(sum(offline_quota),0) q from stock_balances where offline_quota>0').get() as any;
  const quotaWarning = Number(quotaRows.n) > 0 ? null
    : (db.prepare("select value from sync_state where key='bootstrapped'").get() as any)?.value === '1'
      ? 'مفيش أي صنف ليه رصيد للبيع من غير إنترنت — لو النت قطع الكاشير مش هيقدر يبيع. اطلب من الإدارة تنزيل كوتة الفرع.'
      : null;
  // The shop's hour, from the shop's own clock correction: a greeting must follow the counter's morning, not the
  // browser's idea of the time zone.
  const shopHour = new Date(Date.now() + clock.offsetMs()).getHours();
  res.json({ shopHour, today: { ...today, voids: Number(voidsToday.n), voidedMinor: Number(voidsToday.total_minor) }, pending: Number(pending.n), failed: Number(failed.n), blocked: Number(blocked.n), shift, products: Number(products.n), flagged: Number(flagged.n), deviceId: process.env.BRANCH_DEVICE_ID || 'not-configured', recovery: bootRecovery, clockSkewMinutes: clock.skewMinutes(), syncIssues, quotaWarning });
});

/**
 * The products screen: the catalogue with its pictures, page by page, read with the signed-in person's own token.
 *
 * The pictures are not in the answer. Each image is named by the key the office stores it under, and the page points
 * an <img> at /v1/media?key=..., which fetches that one picture the first time it is looked at and keeps it inside
 * the cache budget. Nothing here downloads the catalogue's pictures in bulk.
 */
app.get('/v1/catalog/models', async (req, res) => {
  const session = staffOf(req);
  if (!session?.accessToken) return res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول مرة وأنت متصل لعرض المنتجات وصورها.' });
  const page = Math.max(1, Math.min(500, Number(req.query.page || 1) || 1));
  const size = 24;
  const text = String(req.query.q || '').trim().slice(0, 80);
  const select = 'select=id,code,name,base_price_minor,active,model_images(id,storage_key,sort_order),variants(id,sku,size,active,price_minor)';
  const filter = text ? `&or=(name.ilike.*${q(text)}*,code.ilike.*${q(text)}*)` : '';
  try {
    const rows = await selectRows(`models?${select}&active=eq.true${filter}&order=code.asc&offset=${(page - 1) * size}&limit=${size}`, session.accessToken) as any[];
    const models = (rows || []).map((row) => {
      const images = [...(row.model_images || [])].sort((a: any, b: any) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
      const variants = (row.variants || []).filter((variant: any) => variant.active !== false);
      return {
        id: row.id, code: row.code, name: row.name, price_minor: Number(row.base_price_minor || 0),
        sizes: [...new Set(variants.map((variant: any) => String(variant.size || '')).filter(Boolean))],
        variants: variants.map((variant: any) => ({ id: variant.id, sku: variant.sku, size: variant.size, price_minor: variant.price_minor == null ? null : Number(variant.price_minor) })),
        images: images.map((image: any, index: number) => ({ key: String(image.storage_key || '').replace(/^\/+/, ''), cover: index === 0 })),
      };
    });
    res.json({ page, size, models, hasMore: models.length === size, cache: cacheStats() });
  } catch (error) {
    if (error instanceof CloudError) return cloudFailure(res, error);
    throw error;
  }
});

/**
 * One picture from the cache, fetched on first use. Served without a token on purpose: an <img> cannot carry one.
 * What that exposes is limited by construction - the address is this machine's loopback only, and the only thing this
 * route can ever return is a picture file from the cache folder, named by the office's own storage key.
 */
app.get('/v1/media', async (req, res) => {
  const key = String(req.query.key || '').slice(0, 400);
  if (!key) return res.status(400).json({ error: 'KEY_REQUIRED', message: 'مفيش صورة محددة' });
  const result = await ensurePicture(key, { cover: req.query.cover === '1' });
  if (!result.ok) {
    const status = result.reason === 'NO_ROOM' ? 507 : result.reason === 'TOO_BIG' ? 413 : result.reason === 'NOT_CONFIGURED' ? 501 : 404;
    return res.status(status).json({ error: result.reason, message: result.message });
  }
  res.setHeader('content-type', result.contentType);
  res.setHeader('cache-control', 'private, max-age=86400');
  fs.createReadStream(result.file).pipe(res);
});

/** A call to the company's own API (the worker), with the signed-in person's token: the same door the website uses. */
async function callApi(path: string, accessToken: string, init: RequestInit = {}) {
  const base = apiUrl();
  if (!base) throw new CloudError('CLOUD_NOT_CONFIGURED', 503, 'لم تُضبط بيانات الاتصال بالخادم.');
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${accessToken}`, 'user-agent': userAgent(), 'content-type': 'application/json', ...(init.headers || {}) },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!response.ok) throw new CloudError(String(body?.error || `HTTP_${response.status}`), response.status, String(body?.message || body?.error || 'تعذر تنفيذ العملية.'));
  return body;
}

/**
 * One product, as the edit form needs it: every field the office's own editor sends back, so a save cannot blank a
 * field the person never saw.
 */
app.get('/v1/catalog/models/:id', async (req, res) => {
  const session = staffOf(req);
  if (!session?.accessToken) return res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول مرة وأنت متصل.' });
  try {
    const rows = await selectRows(`models?select=id,code,name,slug,description,category_id,base_price_minor,compare_at_minor,seo_title,seo_description,published,featured,is_new_arrival,active,updated_at,model_images(id,storage_key,sort_order),variants(id,sku,size,color_name,active,price_minor)&id=eq.${q(String(req.params.id))}`, session.accessToken) as any[];
    const row = (rows || [])[0];
    if (!row) return res.status(404).json({ error: 'MODEL_NOT_FOUND', message: 'المنتج مش موجود — حدّث القائمة.' });
    res.json({ model: row });
  } catch (error) {
    if (error instanceof CloudError) return cloudFailure(res, error);
    throw error;
  }
});

/**
 * Save one product. The person's screen carries the updated_at it loaded; if the row has moved on since, nothing is
 * written and the current row comes back, so the screen can show what changed instead of overwriting a colleague.
 */
// POST, not PATCH: the program's bridge carries GET and POST only, and one transport for every screen is simpler than
// two. The route does the same thing either way.
app.post('/v1/catalog/models/:id/save', async (req, res) => {
const permitted = requirePerm(req, res, 'catalog.manage', 'deny'); if (!permitted) return;
  const session = staffOf(req);
  if (!session?.accessToken) return res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول مرة وأنت متصل.' });
  const body = (req.body || {}) as any;
  const expected = String(body.expectedUpdatedAt || '');
  if (!expected) return res.status(400).json({ error: 'EXPECTED_VERSION_REQUIRED', message: 'محتاج تحمّل المنتج قبل ما تعدّله.' });
  try {
    const rows = await selectRows(`models?select=id,code,name,slug,description,category_id,base_price_minor,compare_at_minor,seo_title,seo_description,published,featured,is_new_arrival,active,updated_at&id=eq.${q(String(req.params.id))}`, session.accessToken) as any[];
    const current = (rows || [])[0];
    if (!current) return res.status(404).json({ error: 'MODEL_NOT_FOUND', message: 'المنتج مش موجود — حدّث القائمة.' });
    if (String(current.updated_at) !== expected) {
      return res.status(409).json({ error: 'CATALOG_CONFLICT', message: 'المنتج اتغيّر من مكان تاني بعد ما فتحته. شوف اللي اتغيّر وقرر.', model: current });
    }
    // Everything the office's editor sends, built from the row that was just read, with the person's changes on top.
    const next = {
      name: String(body.name ?? current.name).trim(),
      slug: current.slug,
      description: body.description === undefined ? current.description : (String(body.description).trim() || null),
      category_id: current.category_id ?? null,
      base_price_minor: Number(body.base_price_minor ?? current.base_price_minor),
      compare_at_minor: body.compare_at_minor === undefined ? (current.compare_at_minor ?? null) : (body.compare_at_minor === null ? null : Number(body.compare_at_minor)),
      seo_title: current.seo_title ?? null,
      seo_description: current.seo_description ?? null,
      published: body.published === undefined ? current.published === true : body.published === true,
      featured: current.featured === true,
      is_new_arrival: current.is_new_arrival === true,
      active: body.active === undefined ? current.active === true : body.active === true,
    };
    const saved = await callApi(`/v1/admin/models/${encodeURIComponent(String(req.params.id))}`, session.accessToken, { method: 'PATCH', body: JSON.stringify(next) });
    res.json({ ok: true, model: saved?.model || saved || null });
  } catch (error) {
    if (error instanceof CloudError) {
      if (error.status === 409) return res.status(409).json({ error: 'CATALOG_CONFLICT', message: 'المنتج اتغيّر من مكان تاني. حدّث القائمة وشوف.' });
      return res.status(400).json({ error: error.code, message: error.message });
    }
    throw error;
  }
});

/** Remove a product. The office decides whether it may go; its refusal is shown, never swallowed. */
app.post('/v1/catalog/models/:id/delete', async (req, res) => {
const permitted = requirePerm(req, res, 'catalog.manage', 'deny'); if (!permitted) return;
  const session = staffOf(req);
  if (!session?.accessToken) return res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول مرة وأنت متصل.' });
  try {
    const answer = await callApi(`/v1/admin/models/${encodeURIComponent(String(req.params.id))}`, session.accessToken, { method: 'DELETE' });
    res.json({ ok: true, answer });
  } catch (error) {
    if (error instanceof CloudError) return res.status(400).json({ error: error.code, message: error.message });
    throw error;
  }
});

/** A size with its own price, or back to the product's price when the price is null. The website's own call. */
app.post('/v1/catalog/size-price', async (req, res) => {
const permitted = requirePerm(req, res, 'catalog.manage', 'deny'); if (!permitted) return;
  const session = staffOf(req);
  if (!session?.accessToken) return res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول مرة وأنت متصل.' });
  const body = (req.body || {}) as any;
  const modelId = String(body.modelId || '');
  const size = String(body.size || '').trim();
  if (!modelId || !size) return res.status(400).json({ error: 'SIZE_PRICE_INCOMPLETE', message: 'اختار المنتج والمقاس.' });
  const priceMinor = body.price_minor === null || body.price_minor === undefined ? null : Number(body.price_minor);
  if (priceMinor !== null && (!Number.isInteger(priceMinor) || priceMinor < 0)) return res.status(400).json({ error: 'SIZE_PRICE_INVALID', message: 'السعر لازم يكون رقم صحيح.' });
  try {
    await rpc('set_size_price', { p_model: modelId, p_size: size, p_price_minor: priceMinor }, session.accessToken);
    res.json({ ok: true });
  } catch (error) {
    if (error instanceof CloudError) return res.status(400).json({ error: error.code, message: error.message });
    throw error;
  }
});

/** Put one picture first, or move it along. The office's own ordering call, so both surfaces agree on the order. */
app.post('/v1/catalog/models/:id/images/order', async (req, res) => {
const permitted = requirePerm(req, res, 'catalog.manage', 'deny'); if (!permitted) return;
  const session = staffOf(req);
  if (!session?.accessToken) return res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول مرة وأنت متصل.' });
  const order = Array.isArray((req.body || {}).imageIds) ? (req.body.imageIds as unknown[]).map(String) : [];
  if (!order.length) return res.status(400).json({ error: 'ORDER_EMPTY', message: 'مفيش صور ترتبها.' });
  try {
    await rpc('set_model_image_order', { p_model: String(req.params.id), p_image_ids: order }, session.accessToken);
    res.json({ ok: true });
  } catch (error) {
    if (error instanceof CloudError) return res.status(400).json({ error: error.code, message: error.message });
    throw error;
  }
});

/** Remove one picture from a product and from the office's storage. */
app.post('/v1/catalog/models/:id/images/:imageId/delete', async (req, res) => {
const permitted = requirePerm(req, res, 'catalog.manage', 'deny'); if (!permitted) return;
  const session = staffOf(req);
  if (!session?.accessToken) return res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول مرة وأنت متصل.' });
  try {
    await callApi(`/v1/admin/models/${encodeURIComponent(String(req.params.id))}/images/${encodeURIComponent(String(req.params.imageId))}`, session.accessToken, { method: 'DELETE' });
    res.json({ ok: true });
  } catch (error) {
    if (error instanceof CloudError) return res.status(400).json({ error: error.code, message: error.message });
    throw error;
  }
});

/**
 * Add pictures to a product. The page cannot read a file from the disk - it is sandboxed on purpose - so the shell
 * picks the files and hands their bytes here, and this builds the multipart body the office's upload expects.
 */
app.post('/v1/catalog/models/:id/images', async (req, res) => {
const permitted = requirePerm(req, res, 'catalog.manage', 'deny'); if (!permitted) return;
  const session = staffOf(req);
  if (!session?.accessToken) return res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول مرة وأنت متصل.' });
  const files = Array.isArray((req.body || {}).files) ? (req.body.files as any[]).slice(0, 8) : [];
  if (!files.length) return res.status(400).json({ error: 'NO_FILES', message: 'مفيش صور مختارة.' });
  const base = apiUrl();
  if (!base) return res.status(503).json({ error: 'CLOUD_NOT_CONFIGURED', message: 'لم تُضبط بيانات الاتصال بالخادم.' });
  const saved: string[] = [];
  const failed: { name: string; message: string }[] = [];
  for (const file of files) {
    const name = String(file?.name || 'image.jpg').slice(0, 120);
    const bytes = Buffer.from(String(file?.base64 || ''), 'base64');
    if (!bytes.byteLength) { failed.push({ name, message: 'ملف فاضي' }); continue; }
    if (bytes.byteLength > 8 * 1024 * 1024) { failed.push({ name, message: 'أكبر من 8 ميجا' }); continue; }
    try {
      const form = new FormData();
      form.append('files', new Blob([bytes], { type: String(file?.type || 'image/jpeg') }), name);
      const response = await fetch(`${base}/v1/admin/models/${encodeURIComponent(String(req.params.id))}/images`, {
        method: 'POST',
        headers: { authorization: `Bearer ${session.accessToken}`, 'user-agent': userAgent() },
        body: form,
        signal: AbortSignal.timeout(30_000),
      });
      const text = await response.text();
      if (!response.ok) {
        let message = `تعذر رفع الصورة (${response.status})`;
        try { const parsed = JSON.parse(text); message = String(parsed?.message || parsed?.error || message); } catch { /* the status is enough */ }
        failed.push({ name, message });
        continue;
      }
      saved.push(name);
    } catch (error) {
      failed.push({ name, message: /timed out|aborted/i.test(String((error as Error).message)) ? 'الرفع خد وقت أطول من المسموح' : 'تعذر رفع الصورة' });
    }
  }
  res.json({ ok: failed.length === 0, saved, failed });
});

/**
 * A new product. The office creates one through its own function with the size x colour matrix, so the same rules
 * apply here: a code, a name, a price, and the variants it makes. Nothing is written twice.
 */
app.post('/v1/catalog/models', async (req, res) => {
const permitted = requirePerm(req, res, 'catalog.manage', 'deny'); if (!permitted) return;
  const session = staffOf(req);
  if (!session?.accessToken) return res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول مرة وأنت متصل.' });
  const body = (req.body || {}) as any;
  const code = String(body.code || '').trim().toUpperCase().slice(0, 40);
  const name = String(body.name || '').trim().slice(0, 160);
  const priceMinor = Number(body.price_minor);
  const sizes = [...new Set((Array.isArray(body.sizes) ? body.sizes : []).map((size: any) => String(size).trim().toUpperCase()).filter(Boolean))].slice(0, 30);
  const colors = [...new Set((Array.isArray(body.colors) ? body.colors : []).map((color: any) => String(color).trim()).filter(Boolean))].slice(0, 20);
  if (code.length < 2 || name.length < 2) return res.status(400).json({ error: 'MODEL_INCOMPLETE', message: 'كود الموديل والاسم مطلوبين.' });
  if (!Number.isInteger(priceMinor) || priceMinor < 1) return res.status(400).json({ error: 'MODEL_PRICE_INVALID', message: 'السعر لازم يكون أكبر من صفر.' });
  if (!sizes.length || !colors.length) return res.status(400).json({ error: 'MODEL_MATRIX_EMPTY', message: 'أضف مقاسًا ولونًا واحدًا على الأقل.' });
  if (sizes.length * colors.length > 500) return res.status(400).json({ error: 'MODEL_MATRIX_TOO_BIG', message: 'عدد المتغيرات يتجاوز 500.' });
  try {
    const created = await rpc('create_model_with_variants', {
      p_code: code, p_name: name, p_price_minor: priceMinor,
      p_description: String(body.description || '').trim() || null,
      p_category: null,
      p_variants: sizes.flatMap((size) => colors.map((colorName) => ({ size, colorName }))),
    }, session.accessToken);
    res.json({ ok: true, model: created });
  } catch (error) {
    if (error instanceof CloudError) return res.status(400).json({ error: error.code, message: error.message });
    throw error;
  }
});

app.get('/v1/catalog/search', async (req, res) => {
  const text = String(req.query.q || '').trim().slice(0, 80);
  if (!text) return res.json([]);
  const like = `%${text}%`;
  const local = db.prepare(`
    select p.id,p.model_code,p.name,coalesce(v.price_minor,p.price_minor) price_minor,p.price_minor product_price_minor,v.price_minor size_price_minor,v.id variant_id,v.sku,v.size,v.color,v.barcode,
      coalesce(b.on_hand,0) on_hand,coalesce(b.reserved,0) reserved,
      max(0,coalesce(b.on_hand,0)-coalesce(b.reserved,0)) available
    from products p join variants v on v.product_id=p.id
    left join stock_balances b on b.variant_id=v.id and b.location_id=?
    where p.active=1 and v.active=1 and (p.name like ? or p.model_code like ? or v.sku like ? or v.barcode=?)
    order by case when v.barcode=? then 0 when v.sku=? then 1 else 2 end, p.name limit 40
  `).all(getBranchLocationId(), like, like, like, text, text, text);
  if (local.length) return res.json(local);
  // A fresh install has no downloaded catalog yet: read the same products from the website.
  const session = staffOf(req);
  if (!session?.accessToken) return res.json([]);
  try {
    const locationId = await ownLocationId(session);
    const select = `select=id,sku,size,color_name,barcode,price_minor,models!inner(id,code,name,base_price_minor,active),stock_balances(location_id,on_hand,reserved)${locationId ? `&stock_balances.location_id=eq.${q(locationId)}` : ''}&active=eq.true&models.active=eq.true&limit=40`;
    const needle = q(text);
    // A scan matches the barcode or the SKU; typing a name needs the model. Two cheap queries beat one
    // clever one that PostgREST cannot combine across an embedded table.
    // The size price column may not exist on an older website schema; retry without it and use the product price.
    const withoutSizePrice = select.replace('price_minor,', '');
    const rowsFor = async (query: string) => {
      try { return await selectRows(query, session.accessToken); }
      catch (error) { if (!/price_minor/i.test((error as Error).message || '')) throw error; return selectRows(query.replace(select, withoutSizePrice), session.accessToken); }
    };
    let rows = await rowsFor(`variants?${select}&or=(sku.ilike.*${needle}*,barcode.eq.${needle})`);
    if (!Array.isArray(rows) || !rows.length) {
      rows = await rowsFor(`variants?${select}&models.or=(name.ilike.*${needle}*,code.ilike.*${needle}*)`);
    }
    res.json((rows || []).map((row: any) => {
      const balance = (row.stock_balances || []).find((b: any) => !locationId || b.location_id === locationId) || {};
      const onHand = Number(balance.on_hand || 0);
      const reserved = Number(balance.reserved || 0);
      return {
        id: row.models?.id, model_code: row.models?.code, name: row.models?.name,
        // A size can carry its own price; when it does not, the product price is the price.
        price_minor: Number(row.price_minor ?? row.models?.base_price_minor ?? 0),
        product_price_minor: Number(row.models?.base_price_minor || 0), size_price_minor: row.price_minor === null || row.price_minor === undefined ? null : Number(row.price_minor),
        variant_id: row.id, sku: row.sku, size: row.size, color: row.color_name, barcode: row.barcode,
        on_hand: onHand, reserved, available: Math.max(0, onHand - reserved),
      };
    }));
  } catch (error) {
    if (error instanceof CloudError) return res.status(503).json({ error: 'CATALOG_UNAVAILABLE', message: 'تعذر تحميل المنتجات. اتأكد من الإنترنت.' });
    return res.json([]);
  }
});

/**
 * The customers this branch has actually sold to.
 *
 * The website's customer file belongs to the company; a branch has no business reading a customer it never served. So
 * the list is built from the branch's own sales - the ones this till recorded and the ones the mirror brought back -
 * and a person with no sale here is not in it. Each sale is counted once, by its id, so a sale that both the device and
 * the mirror know is not counted twice. Prices are what the branch took, not what the company earned.
 */
app.get('/v1/customers', (req, res) => {
  const session = requireStaff(req, res); if (!session) return;
  const text = String(req.query.q || '').trim().toLowerCase().slice(0, 80);
  const bySale = new Map<string, { customer: any; total: number; at: string }>();
  const alive = (status: unknown) => !['voided', 'void', 'cancelled'].includes(String(status || '').toLowerCase());
  try {
    for (const row of readMirror<any>('sales') || []) {
      if (!row || !row.id || !alive(row.status)) continue;
      const customer = Array.isArray(row.customers) ? row.customers[0] : row.customers;
      bySale.set(String(row.id), { customer: customer || null, total: Number(row.total_minor || 0), at: String(row.occurred_at || '') });
    }
  } catch { /* a mirror that was never filled is an empty list, not a failed screen */ }
  try {
    const local = db.prepare(`select s.id, s.total_minor, s.occurred_at, s.status, s.training, c.id as customer_id, c.name, c.phone_normalized, c.phone_last4
      from sales s join customers c on c.id = s.customer_id where s.customer_id is not null`).all() as any[];
    for (const row of local) {
      if (Number(row.training || 0) || !alive(row.status)) continue;
      if (bySale.has(String(row.id))) continue;
      bySale.set(String(row.id), { customer: { id: row.customer_id, name: row.name, phone_normalized: row.phone_normalized, phone_last4: row.phone_last4 }, total: Number(row.total_minor || 0), at: String(row.occurred_at || '') });
    }
  } catch { /* an older database still lists the mirrored customers */ }
  const people = new Map<string, any>();
  for (const sale of bySale.values()) {
    const customer = sale.customer;
    const id = customer && customer.id ? String(customer.id) : '';
    if (!id) continue;
    const entry = people.get(id) || {
      id, name: customer.name || '—', phone_last4: String(customer.phone_last4 || ''), phone_normalized: String(customer.phone_normalized || ''),
      visits: 0, total_minor: 0, first_at: sale.at, last_at: sale.at,
    };
    entry.visits += 1;
    entry.total_minor += sale.total;
    if (sale.at && (!entry.last_at || sale.at > entry.last_at)) entry.last_at = sale.at;
    if (sale.at && (!entry.first_at || sale.at < entry.first_at)) entry.first_at = sale.at;
    if (customer.name && entry.name === '—') entry.name = customer.name;
    people.set(id, entry);
  }
  // The office decides whether a cashier may see a customer's whole number. Nothing arrived means no: privacy fails
  // closed, and last-four is what the mirrored customers carry anyway.
  const fullPhone = setting('customers.cashier_sees_full_phone', 'false') === 'true';
  const digits = text.replace(/\D/g, '');
  const rows = [...people.values()]
    .filter((row) => !text || String(row.name).toLowerCase().includes(text) || String(row.phone_last4).includes(digits) || (digits.length > 3 && String(row.phone_normalized).includes(digits)))
    .sort((a, b) => String(b.last_at || '').localeCompare(String(a.last_at || '')))
    .slice(0, 500)
    .map((row) => ({ id: row.id, name: row.name, phone: fullPhone && row.phone_normalized ? row.phone_normalized : `•••• ${row.phone_last4}`, phone_last4: row.phone_last4, visits: row.visits, total_minor: row.total_minor, first_at: row.first_at, last_at: row.last_at }));
  res.json(rows);
});

app.get('/v1/customers/search', (req, res) => {
  const text = String(req.query.q || '').trim().slice(0, 80);
  if (!text) return res.json([]);
  const phone = normalizePhone(text);
  const rows = db.prepare('select id,name,phone_normalized,phone_last4,updated_at from customers where name like ? or phone_normalized like ? or phone_last4 like ? order by updated_at desc limit 15')
    .all(`%${text}%`, `%${phone.replace('+', '')}%`, `%${text.replace(/\D/g, '')}%`);
  // The office decides whether a cashier may see a customer's whole number. Nothing arrived means no: privacy
  // fails closed, and last-four is what the mirrored customers carry anyway.
  const fullPhone = setting('customers.cashier_sees_full_phone', 'false') === 'true';
  res.json(rows.map((row: any) => ({ ...row, phone: fullPhone ? row.phone_normalized : `•••• ${row.phone_last4}` })));
});


/** The sentence a shop operator reads when a form is wrong: Arabic, naming the field that failed. */
function validationMessage(error: { issues?: Array<{ path?: Array<string|number>; message?: string; code?: string }> }, fallback: string, kind: 'sale' | 'return' = 'return'): string {
  const issue = error.issues?.[0];
  const lineProblem = kind === 'sale'
    ? (issue?.code === 'too_big' ? 'كمية القطعة في الفاتورة أكبر من المسموح (٥٠).' : 'كمية القطعة في الفاتورة لازم تكون أكبر من صفر.')
    : 'كمية المرتجع لازم تكون أكبر من صفر.';
  const field = issue?.path?.[0] === 'reason' ? 'سبب المرتجع لازم ٣ حروف على الأقل.'
    : issue?.path?.[0] === 'lines' ? lineProblem
    : issue?.path?.[0] === 'saleId' ? 'رقم الفاتورة غير صحيح.'
    : issue?.path?.[0] === 'documentNo' ? 'رقم المرتجع غير صحيح.'
    : issue?.path?.[0] === 'invoiceNo' ? 'رقم الفاتورة غير صحيح.'
    : issue?.path?.[0] === 'paidMinor' ? 'المبلغ المدفوع غير صحيح.'
    : issue?.path?.[0] === 'openingCashMinor' || issue?.path?.[0] === 'actualCashMinor' ? 'المبلغ النقدي غير صحيح.'
    : fallback;
  return field;
}

app.post('/v1/sales', (req, res) => {
  const schema = z.object({
    invoiceNo: z.string().min(5).max(40), customerId: z.string().uuid().optional(),
    lines: z.array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().positive().max(50), unitPriceMinor: z.number().int().nonnegative(), discountMinor: z.number().int().nonnegative().max(100000000).optional() })).min(1).max(100),
    paidMinor: z.number().int().nonnegative(),
    payments: z.array(z.object({ method: z.enum(['cash','card','instapay','wallet','other']), amountMinor: z.number().int().nonnegative(), reference: z.string().max(100).optional() })).min(1).max(10).optional(),
  }).strict();
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_SALE', message: validationMessage(parsed.error, 'بيانات الفاتورة غير مكتملة أو غير صحيحة.', 'sale'), details: parsed.error.flatten() });
  if (!db.prepare('select id from shifts where closed_at is null').get()) return res.status(409).json({ error: 'SHIFT_REQUIRED', message: 'يجب فتح وردية قبل تسجيل البيع.' });
  // The cashier on the invoice is a person, never an empty column: a sale that carries nobody wrecks the reports the
  // office reads. A request with no session is recorded against the last person who signed in on this device; a device
  // that never saw a sign-in at all refuses the sale instead of writing an anonymous one. The selling key is asked of
  // whichever account is about to be named, so the fallback cannot be used to sell as somebody who may not sell.
  const staff = staffOf(req)?.staff || lastActiveSession?.staff || null;
  if (!staff) {
    return res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'الجهاز ده ما سجّلش دخول ولا مرة — سجّل دخول قبل ما تسجل أي بيع، عشان الفاتورة يبقى عليها اسم اللي باع.' });
  }
  if (!mayRingSale(staff)) {
    return res.status(403).json({ error: 'FORBIDDEN', key: 'sales.create', message: 'الحساب ده مالوش صلاحية تسجيل بيع (sales.create) — سجّل الدخول بحساب كاشير أو اطلب الصلاحية من المكتب.' });
  }
  const cashier = staff ? { id: staff.userId, name: staff.displayName || undefined } : undefined;
  oplog.begin('sale', parsed.data.invoiceNo, { lines: parsed.data.lines.length, paidMinor: parsed.data.paidMinor, cashier: cashier?.name || null });
  try {
    const sale = createSale({ ...parsed.data, cashier });
    oplog.end('sale', parsed.data.invoiceNo, { saleId: sale.saleId, totalMinor: sale.totalMinor });
    // A test hook, and only a test hook: it lets a run prove what a hard kill mid-sale leaves behind.
    if (process.env.BRANCH_TEST_CRASH_POINT === 'sale.after_commit') process.kill(process.pid, 'SIGKILL');
    return res.status(201).json(sale);
  }
  catch (error) {
    oplog.fail('sale', parsed.data.invoiceNo, { error: (error as Error).message });
    return res.status(409).json({ error: (error as any)?.code || 'SALE_REFUSED', message: (error as Error).message });
  }
});

app.get('/v1/sales', (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
  const rows = db.prepare(`select s.id,s.invoice_no,s.total_minor,s.paid_minor,s.status,s.occurred_at,
      case when f.invoice_no is null then 0 else 1 end as flagged, f.reason as flag_reason
    from sales s left join sale_flags f on f.invoice_no=s.invoice_no
    order by s.occurred_at desc limit ?`).all(limit);
  res.json(rows);
});

/**
 * The branch this till works from, as the office keeps it on the branch row: the context fetch caches it in
 * `branch_context`, so the paper names the same branch, address and phone the office typed. `branch_info` and the
 * environment stay as overrides for a PC provisioned before the branch carried them.
 */
function branchIdentity(): { name: string; address: string; phone: string } {
  const meta = (key: string) => {
    try { const row = db.prepare('select value from meta where key=?').get(key) as any; return row ? JSON.parse(row.value) : {}; } catch { return {}; }
  };
  const info = meta('branch_info') || {};
  const row = (meta('branch_context') || {}).branch || {};
  return {
    name: String(info.name || row.name || process.env.BRANCH_NAME || 'BIGGEST'),
    address: String(info.address || row.address || process.env.BRANCH_ADDRESS || ''),
    phone: String(info.phone || row.phone || process.env.BRANCH_PHONE || ''),
  };
}

/**
 * Whether an invoice exists, and whether this till is the one that can return it. A return is rung on the device that
 * holds the invoice: `createReturn` reads the local sale, the local stock ledger and the local drawer, so a till that
 * never rang the invoice cannot post a return for it. The office can, from «المرتجعات والاستبدال». The counter still
 * has to answer the customer standing in front of it, and «لا توجد فاتورة بهذا الرقم» for an invoice the branch really
 * did issue is a wrong answer — so this asks the mirror the device already holds.
 */
app.get('/v1/sales/lookup', (req, res) => {
  const want = String(req.query.invoiceNo || '').trim().toUpperCase();
  if (!want) return res.status(400).json({ error: 'INVOICE_NO_REQUIRED', message: 'اكتب رقم الفاتورة.' });
  const local = db.prepare('select id, invoice_no, total_minor, occurred_at from sales where upper(invoice_no)=?').get(want) as any;
  if (local) return res.json({ found: 'local', sale: local });
  const mirrored = (db.prepare("select payload from cloud_rows where table_name='sales'").all() as any[])
    .map((row) => { try { return JSON.parse(row.payload); } catch { return null; } })
    .find((sale) => String(sale?.invoice_no || '').toUpperCase() === want);
  if (mirrored) return res.json({ found: 'other-device', invoiceNo: mirrored.invoice_no, occurredAt: mirrored.occurred_at, totalMinor: mirrored.total_minor });
  return res.json({ found: 'none' });
});

app.get('/v1/sales/:id/receipt', (req, res) => {
  const sale = db.prepare('select * from sales where id=?').get(req.params.id) as any;
  if (!sale) return res.sendStatus(404);
  const customer = sale.customer_id ? db.prepare('select name,phone_last4 from customers where id=?').get(sale.customer_id) : null;
  // The paper must be able to say what the screen says: the discount on each line, and why the invoice
  // is voided if it is.
  const lines = db.prepare('select sl.quantity,sl.unit_price_minor,sl.discount_minor,sl.list_price_minor,sl.compare_at_minor,v.id as variant_id,v.sku,v.size,v.color,p.name from sale_lines sl join variants v on v.id=sl.variant_id join products p on p.id=v.product_id where sl.sale_id=?').all(sale.id);
  const payments = db.prepare('select method,amount_minor,reference from sale_payments where sale_id=?').all(sale.id);
  const branch = { ...branchIdentity(), cashier: sale.cashier_name || '' };
  const voidRow = db.prepare('select reason,created_at,cashier_name from sale_voids where sale_id=?').get(sale.id) as any;
  res.json({ ...sale, customer, lines, payments, branch, voidReason: voidRow?.reason || null, voidedAt: voidRow?.created_at || null, voidedBy: voidRow?.cashier_name || null });
});

// Cancelling an invoice is a correction, not a deletion. The invoice stays, marked voided, with the void
// beside it; the stock it moved goes back on the shelf and the cash it took was never in the drawer. All of
// it in one transaction, because half a reversal is worse than none.
app.post('/v1/sales/:id/void', (req, res) => {
const permitted = requirePerm(req, res, 'sales.create', 'allow'); if (!permitted) return;
  const parsed = z.object({ reason: z.string().trim().min(3).max(300) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_VOID', message: 'سبب الإلغاء مطلوب (٣ حروف على الأقل).' });
  const sale = db.prepare('select * from sales where id=?').get(req.params.id) as any;
  if (!sale) return res.status(404).json({ error: 'SALE_NOT_FOUND', message: 'الفاتورة مش موجودة.' });
  if (sale.status === 'void') return res.status(409).json({ error: 'ALREADY_VOID', message: 'الفاتورة دي ملغية بالفعل.' });
  // Only while the sale's own shift is still open: once the drawer is counted and closed, the money has
  // been reconciled and cancelling the sale afterwards would rewrite a closed day.
  const shift = sale.shift_id ? db.prepare('select id,closed_at from shifts where id=?').get(sale.shift_id) as any : null;
  if (sale.shift_id && (!shift || shift.closed_at)) return res.status(409).json({ error: 'SHIFT_CLOSED', message: 'الوردية اللي فيها الفاتورة دي اتقفلت — الإلغاء بقى مرتجع أو تسوية من الإدارة.' });
  if (!db.prepare('select id from shifts where closed_at is null').get()) return res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'افتح وردية قبل إلغاء فاتورة.' });
  // A sale that already has a return against it is not voidable: its pieces are partly back already and a
  // void would put them back twice.
  if (db.prepare('select id from returns where original_sale_id=? limit 1').get(sale.id)) {
    return res.status(409).json({ error: 'SALE_HAS_RETURN', message: 'الفاتورة دي عليها مرتجع — اعمل مرتجع للباقي بدل الإلغاء.' });
  }
  const staff = staffOf(req)?.staff;
  const lines = db.prepare('select variant_id, quantity from sale_lines where sale_id=?').all(sale.id) as any[];
  const locationId = getBranchLocationId();
  const voidId = crypto.randomUUID();
  const now = clock.nowIso();
  oplog.begin('sale.void', sale.invoice_no, { saleId: sale.id, reason: parsed.data.reason, cashier: staff?.displayName || null });
  const tx = db.transaction(() => {
    db.prepare('insert into sale_voids(id,sale_id,reason,created_at,cashier_id,cashier_name) values(?,?,?,?,?,?)')
      .run(voidId, sale.id, parsed.data.reason, now, staff?.userId || null, staff?.displayName || null);
    db.prepare("update sales set status='void' where id=?").run(sale.id);
    for (const line of lines) {
      db.prepare('update stock_balances set on_hand=on_hand+? where variant_id=? and location_id=?').run(line.quantity, line.variant_id, locationId);
      db.prepare('insert into stock_ledger(id,variant_id,location_id,delta,kind,reference_id,created_at) values(?,?,?,?,?,?,?)')
        .run(crypto.randomUUID(), line.variant_id, locationId, Number(line.quantity), 'void', voidId, now);
    }
  });
  try { tx(); } catch (error) { oplog.fail('sale.void', sale.invoice_no, { error: (error as Error).message }); return res.status(409).json({ error: 'VOID_FAILED', message: 'تعذر إلغاء الفاتورة — مفيش حاجة اتغيرت.' }); }
  addOutbox('sale.voided', { saleId: sale.id, invoiceNo: sale.invoice_no, voidId, reason: parsed.data.reason, lines: lines.map((l) => ({ variantId: l.variant_id, quantity: Number(l.quantity) })), occurredAt: now, cashierName: staff?.displayName || null, cashierId: staff?.userId || null });
  oplog.end('sale.void', sale.invoice_no, { voidId });
  res.status(201).json({ saleId: sale.id, invoiceNo: sale.invoice_no, status: 'void', voidId, reason: parsed.data.reason, reversedLines: lines.length, by: staff?.displayName || null, at: now });
});

app.post('/v1/returns', (req, res) => {
  const schema = z.object({ saleId: z.string().uuid(), documentNo: z.string().min(4).max(40), reason: z.string().min(3).max(300), lines: z.array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().positive().max(50), saleLineId: z.string().uuid().optional() })).min(1).max(100) }).strict();
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_RETURN', message: validationMessage(parsed.error, 'بيانات المرتجع غير مكتملة أو غير صحيحة.'), details: parsed.error.flatten() });
  // A refund is cash leaving a drawer. With no shift open there is no drawer to take it from, and the money
  // would land on no shift at all: the next close would never see it.
  if (!db.prepare('select id from shifts where closed_at is null').get()) return res.status(409).json({ error: 'SHIFT_REQUIRED', message: 'افتح وردية قبل تسجيل مرتجع.' });
  // Nobody takes a refund without a name on it: with no session the old check was skipped entirely, and the return
  // was recorded against nobody.
  const returnStaff = staffOf(req)?.staff;
  if (!returnStaff) {
    return res.status(401).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول بحساب الفرع قبل تسجيل مرتجع — المرتجع لازم يكون عليه اسم اللي عمله.' });
  }
  // The office decides who may take a return, through its own permission matrix (sales.return). The till asks
  // that question instead of matching a role name: the branch signs in with the same account it always had, and
  // a role the office never invented must not be what stands between a cashier and a refund.
  if (returnStaff && !mayTakeReturn(returnStaff)) {
    return res.status(403).json({ error: 'FORBIDDEN', message: 'الحساب ده مش مسموح له يسجّل مرتجع — الإدارة تمنحه صلاحية المرتجعات.' });
  }
  try { return res.status(201).json(createReturn({ ...parsed.data, cashier: returnStaff ? { id: returnStaff.userId, name: returnStaff.displayName || undefined } : undefined })); }
  catch (error) {
    // The machine code goes in «error» and the sentence the cashier reads goes in «message»: a response whose
    // «error» field is Arabic prose is a code no client can branch on.
    const code = (error as any)?.code;
    return res.status(409).json({ error: code || 'RETURN_REFUSED', message: (error as Error).message });
  }
});

app.post('/v1/customers', (req, res) => {
const permitted = requirePerm(req, res, 'customers.create', 'allow'); if (!permitted) return;
  const parsed = z.object({ name: z.string().trim().min(2).max(120), phone: z.string().min(8).max(30) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_CUSTOMER' });
  const phoneNormalized = normalizePhone(parsed.data.phone);
  if (phoneNormalized.replace(/\D/g, '').length < 11 || phoneNormalized.replace(/\D/g, '').length > 13) return res.status(400).json({ error: 'INVALID_PHONE' });
  const existing = db.prepare('select id,name,phone_last4 from customers where phone_normalized=?').get(phoneNormalized) as any;
  if (existing) return res.status(200).json({ ...existing, existing: true });
  const id = crypto.randomUUID();
  const now = clock.nowIso();
  try {
    const create = db.transaction(() => {
      db.prepare('insert into customers(id,name,phone_normalized,phone_last4,updated_at) values(?,?,?,?,?)').run(id, parsed.data.name, phoneNormalized, phoneNormalized.slice(-4), now);
      addOutbox('customer.upsert', { id, name: parsed.data.name, phoneNormalized, updatedAt: now });
    });
    create();
    return res.status(201).json({ id, name: parsed.data.name, phone_last4: phoneNormalized.slice(-4), existing: false });
  } catch { return res.status(409).json({ error: 'CUSTOMER_EXISTS' }); }
});

app.get('/v1/shifts/current', (_req, res) => {
  const shift = db.prepare('select * from shifts where closed_at is null order by opened_at desc limit 1').get();
  res.json(shift || null);
});
/**
 * The branch's open shift, as the office holds it. One shift per branch per day (0147), so a second till works on
 * the shift the branch already has open instead of opening a drawer of its own that the cloud will refuse.
 * Returns null when there is none, or when the line is down: the till then opens its own, as it always did offline.
 */
async function cloudOpenShift(accessToken: string, branchId: string) {
  try {
    const rows = await selectRows(`cash_shifts?select=id,cashier_id,opened_at,opening_cash_minor&branch_id=eq.${q(branchId)}&closed_at=is.null&order=opened_at.desc&limit=1`, accessToken);
    return (rows || [])[0] || null;
  } catch { return null; }
}

/**
 * Before a close, make sure this till is working under the shift id the office holds. A drawer opened while the line
 * was down has an id the cloud never saw; the close would be refused as SHIFT_NOT_FOUND and the money would never
 * reach the office. The local shift - its row, the sales and cash movements that name it, and the events still
 * queued for it - is re-pointed to the office's own id.
 */
async function alignShiftWithCloud(session: StaffSession | null | undefined, localId: string): Promise<string> {
  const branchId = workingBranchId(session);
  if (!session?.accessToken || !branchId) return localId;
  const cloudId = shiftIdToUse(localId, await cloudOpenShift(session.accessToken, branchId));
  if (cloudId === localId) return localId;
  const tx = db.transaction(() => {
    db.prepare('update sales set shift_id=? where shift_id=?').run(cloudId, localId);
    db.prepare('update cash_movements set shift_id=? where shift_id=?').run(cloudId, localId);
    // A copy of the office's shift may already be here from an adopted open; the till's own row is the duplicate.
    if (db.prepare('select id from shifts where id=?').get(cloudId)) db.prepare('delete from shifts where id=?').run(localId);
    else db.prepare('update shifts set id=? where id=?').run(cloudId, localId);
    // The office already has this shift, so an open for our own id would only be refused; a queued close must name
    // the shift that exists.
    db.prepare("delete from outbox where event_type='shift.opened' and json_extract(payload,'$.shiftId')=? and status in ('pending','failed','blocked')").run(localId);
    for (const type of ['shift.closed', 'cash.moved']) {
      const rows = db.prepare("select id,payload from outbox where event_type=? and json_extract(payload,'$.shiftId')=? and status in ('pending','failed','blocked')").all(type, localId) as any[];
      const upd = db.prepare('update outbox set payload=? where id=?');
      for (const row of rows) { const payload = JSON.parse(row.payload); payload.shiftId = cloudId; upd.run(JSON.stringify(payload), row.id); }
    }
  });
  tx();
  return cloudId;
}

/**
 * The branch's shift for today, open or closed. The office keeps one shift per branch per day (the unique index
 * cash_shifts_one_per_branch_day), so a till that opens a second one gets a shift the cloud will never accept: its
 * sales are pushed against an id the office does not hold, and its close is refused as SHIFT_NOT_FOUND - the day's
 * cash never reaches the office. Asking first is what turns that into a sentence the cashier can act on.
 */
async function cloudShiftToday(accessToken: string, branchId: string) {
  try {
    const start = new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Cairo' }));
    start.setHours(0, 0, 0, 0);
    const from = start.toISOString();
    const rows = await selectRows(`cash_shifts?select=id,opened_at,closed_at,opening_cash_minor&branch_id=eq.${q(branchId)}&opened_at=gte.${q(from)}&order=opened_at.desc&limit=1`, accessToken);
    return (rows || [])[0] || null;
  } catch { return null; }
}

app.post('/v1/shifts/open', async (req, res) => {
const permitted = requirePerm(req, res, 'sales.create', 'allow'); if (!permitted) return;
  const staff = staffOf(req)?.staff;
  const cashierId = staff?.userId || process.env.BRANCH_CASHIER_ID;
  if (!cashierId) return res.status(503).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول بحساب الفرع أولًا.' });
  const parsed = z.object({ openingCashMinor: z.number().int().nonnegative().max(100000000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_OPENING_CASH' });
  if (db.prepare('select id from shifts where closed_at is null').get()) {
    return res.status(409).json({ error: 'SHIFT_ALREADY_OPEN', message: 'في وردية مفتوحة على الجهاز ده — اقفلها الأول قبل ما تفتح غيرها.' });
  }
  // One shift per branch per day: if the branch already has one open on another device, this till works on that
  // shift. It is copied here under the office's own id so the sales it rings belong to the same day and drawer, and
  // no shift.opened event is queued - the cloud already holds this one.
  const session = staffOf(req);
  const branchId = workingBranchId(session);
  if (session?.accessToken && branchId) {
    const open = await cloudOpenShift(session.accessToken, branchId);
    if (open && shiftIdToUse('', open)) {
      db.prepare('insert into shifts(id,cashier_id,opened_at,opening_cash_minor,cashier_name,opened_device) values(?,?,?,?,?,?) on conflict(id) do nothing')
        .run(shiftIdToUse('', open), open.cashier_id || null, String(open.opened_at), Number(open.opening_cash_minor || 0), null, String(open.device_id || 'console'));
      return res.status(200).json({
        id: shiftIdToUse('', open), openedAt: String(open.opened_at), openingCashMinor: Number(open.opening_cash_minor || 0), adopted: true,
        message: 'الفرع عنده وردية مفتوحة على جهاز تاني — الجهاز ده بيسجل عليها نفس الوردية. اقفلها من الجهاز اللي فتحها.',
      });
    }
  }
  // The branch's one shift for today may already be closed. Opening another gives the cashier a drawer the office
  // cannot hold, so it is refused here with the hour it was closed instead of hours later at the close.
  if (session?.accessToken && branchId) {
    const today = await cloudShiftToday(session.accessToken, branchId);
    if (today?.closed_at) {
      const at = new Date(String(today.closed_at)).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });
      return res.status(409).json({ error: 'SHIFT_CLOSED_FOR_TODAY', shiftId: today.id, closedAt: today.closed_at,
        message: `وردية النهاردة على الفرع اتقفلت الساعة ${at} — مفيش وردية تانية في نفس اليوم. البيع يتسجل من الجهاز اللي فتحها، أو افتح وردية بكرة.` });
    }
  }
  const id = crypto.randomUUID(); const openedAt = clock.nowIso();
  db.prepare('insert into shifts(id,cashier_id,opened_at,opening_cash_minor,cashier_name,opened_device) values(?,?,?,?,?,?)').run(id,cashierId,openedAt,parsed.data.openingCashMinor,staff?.displayName || process.env.BRANCH_CASHIER_NAME || null,process.env.BRANCH_DEVICE_ID||'device-local');
  addOutbox('shift.opened',{shiftId:id,cashierId,deviceId:process.env.BRANCH_DEVICE_ID||'device-local',openedAt,openingCashMinor:parsed.data.openingCashMinor});
  res.status(201).json({ id, openedAt, openingCashMinor: parsed.data.openingCashMinor });
});
app.post('/v1/shifts/close', async (req, res) => {
const permitted = requirePerm(req, res, 'sales.create', 'allow'); if (!permitted) return;
  const parsed = z.object({ actualCashMinor: z.number().int().nonnegative().max(100000000), confirmAdopted: z.boolean().optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_ACTUAL_CASH' });
  let shift = db.prepare('select * from shifts where closed_at is null order by opened_at desc limit 1').get() as any;
  if (!shift) return res.status(409).json({ error: 'NO_OPEN_SHIFT' });
  // A device that joined the branch's day did not open this drawer and must not be the one that shuts it: a test
  // machine, or a second till plugged in by mistake, closed a live Cairo shift and wrote a 100,000 variance into it.
  // The device that opened the shift closes it; anyone else has to say so on purpose.
  const thisDevice = process.env.BRANCH_DEVICE_ID || 'device-local';
  const openedOn = String(shift.opened_device || '');
  if (openedOn && openedOn !== thisDevice && parsed.data.confirmAdopted !== true) {
    return res.status(409).json({ error: 'SHIFT_OPENED_ON_ANOTHER_DEVICE', openedOn,
      message: 'الوردية دي مفتوحة على جهاز تاني. اقفلها من الجهاز اللي فتحها — أو أكّد إنك عايز تقفلها من هنا.' });
  }
  // The close has to name the shift the office holds, or it is refused as SHIFT_NOT_FOUND and the drawer's money never
  // arrives. A till that opened its own while the line was down is re-pointed here, before anything is counted.
  try {
    const aligned = await alignShiftWithCloud(staffOf(req), String(shift.id));
    if (aligned !== shift.id) shift = { ...shift, id: aligned };
  } catch { /* the line is down: close under our own id, and the queue keeps it until it can be sent */ }
  // Counted by the shift the sale was taken in, not by the clock. Two shifts back to back on one till can
  // overlap in the same second, and a time window would then tell this drawer it took money it never took.
  // Rows written before sales carried a shift id keep the old time rule so an upgrade does not lose them.
  // A voided sale never happened: its cash is not in the drawer and its refund is not an expense.
  const cashSales = db.prepare(`select coalesce(sum(p.amount_minor),0) total from sale_payments p join sales s on s.id=p.sale_id
    where p.method='cash' and s.status<>'void' and (s.shift_id=? or (s.shift_id is null and s.occurred_at>=?))`).get(shift.id, shift.opened_at) as any;
  // The cloud's rule (close_cash_shift, migration 0084): opening plus cash sales, minus the refunds and the
  // expenses that left the drawer during the shift. A drawer that paid a refund is not short by that money.
  const refunds = db.prepare(`select coalesce(sum(amount_minor),0) total from cash_movements
    where kind='refund' and (shift_id=? or (shift_id is null and created_at>=?))`).get(shift.id, shift.opened_at) as any;
  const localExpenses = db.prepare(`select coalesce(sum(amount_minor),0) total from cash_movements
    where kind in ('expense','drop','payout') and (shift_id=? or (shift_id is null and created_at>=?))`).get(shift.id, shift.opened_at) as any;
  // Expenses recorded in the console arrive here as mirrored rows; they left the same drawer. The column names are
  // the ones the mirror stores (amount_minor, created_at): reading camelCase here summed nothing, so the money the
  // office spent from this drawer was never taken off the expected cash and the cashier closed short by it.
  const mirroredExpenses = db.prepare("select coalesce(sum(json_extract(payload,'$.amount_minor')),0) total from cloud_rows where table_name='expenses' and coalesce(json_extract(payload,'$.created_at'),'')>=?").get(shift.opened_at) as any;
  const expensesTotal = Number(localExpenses.total) + Number(mirroredExpenses.total);
  const topups = db.prepare(`select coalesce(sum(amount_minor),0) total from cash_movements
    where kind='topup' and (shift_id=? or (shift_id is null and created_at>=?))`).get(shift.id, shift.opened_at) as any;
  const expected = Number(shift.opening_cash_minor) + Number(cashSales.total) - Number(refunds.total) - expensesTotal + Number(topups.total);
  // A drawer cannot hold less than nothing: a negative expected cash is a counting mistake (a refund recorded twice,
  // an expense booked to the wrong shift), and closing on it writes that mistake into the books as a shortage.
  if (expected < 0) {
    return res.status(409).json({ error: 'EXPECTED_CASH_NEGATIVE', expected,
      message: `المتوقع في الدرج طالع ${(expected / 100).toFixed(2)} جنيه سالب — ده خطأ في تسجيل حركة، مش عجز. راجع المرتجعات والمصروفات المسجلة على الوردية قبل الإغلاق.` });
  }
  const variance = parsed.data.actualCashMinor - expected;
  const closedAt = clock.nowIso();
  // The person at the counter when it closed may not be the person who opened it.
  const closer = staffOf(req)?.staff;
  const closedByName = closer?.displayName || shift.cashier_name || null;
  const closedById = closer?.userId || shift.cashier_id || null;
  oplog.begin('shift.close', shift.id, { expected, actual: parsed.data.actualCashMinor, closedByName });
  db.prepare('update shifts set closed_at=?,expected_cash_minor=?,actual_cash_minor=?,variance_minor=?,closed_by_id=?,closed_by_name=? where id=?').run(closedAt,expected,parsed.data.actualCashMinor,variance,closedById,closedByName,shift.id);
  addOutbox('shift.closed',{shiftId:shift.id,closedAt,expectedCashMinor:expected,actualCashMinor:parsed.data.actualCashMinor,varianceMinor:variance,refundsMinor:Number(refunds.total),expensesMinor:expensesTotal,openedByName:shift.cashier_name||null,closedByName,closedById});
  oplog.end('shift.close', shift.id, { expected, actual: parsed.data.actualCashMinor, variance });
  const cashier = db.prepare('select display_name from staff_credentials where user_id=?').get(shift.cashier_id) as any;
  const flagged = db.prepare('select count(*) n from sale_flags f join sales s on s.invoice_no=f.invoice_no where s.occurred_at>=?').get(shift.opened_at) as any;
  // What is stuck, and why: a count alone tells the cashier something is wrong but not what to do about it.
  const syncIssues = (db.prepare(`select event_type, status, last_error, attempts, created_at,
      coalesce(json_extract(payload,'$.invoiceNo'), json_extract(payload,'$.documentNo'), json_extract(payload,'$.returnId'), '') as document
    from outbox where status in ('failed','blocked','rejected') order by created_at desc, rowid desc limit 20`).all() as any[])
    .map((row) => ({
      type: row.event_type,
      status: row.status,
      document: row.document || '',
      at: row.created_at,
      reason: String(row.last_error || '').slice(0, 200),
      attempts: Number(row.attempts || 0),
    }));
  res.json({ id: shift.id, flaggedInvoices: Number(flagged.n), flaggedMessage: Number(flagged.n) ? `${Number(flagged.n)} فاتورة اتعلّمت عند المزامنة — راجعها قبل ما تقفل الوردية.` : null, expectedCashMinor: expected, actualCashMinor: parsed.data.actualCashMinor, varianceMinor: variance, closedAt,
    openingCashMinor: Number(shift.opening_cash_minor), cashSalesMinor: Number(cashSales.total), refundsMinor: Number(refunds.total), expensesMinor: expensesTotal, openedAt: shift.opened_at,
    cashier: cashier?.display_name || shift.cashier_name || null,
    openedBy: shift.cashier_name || null,
    closedBy: closedByName,
    cashTopUpsMinor: Number(topups.total),
    // What left the drawer without a sale, so the paper can show it rather than only its effect on the total. The
    // office's own expenses are in that list too: they are subtracted from the expected cash, and a printed report whose
    // lines do not add up to its variance is a paper the cashier cannot defend at the end of the day.
    cashMovements: [
      ...(db.prepare(`select kind,amount_minor,reference_id,created_at from cash_movements
        where kind in ('drop','payout','topup','expense') and (shift_id=? or (shift_id is null and created_at>=?)) order by created_at`).all(shift.id, shift.opened_at) as any[]),
      ...(db.prepare(`select json_extract(payload,'$.id') reference_id, json_extract(payload,'$.amount_minor') amount_minor,
          json_extract(payload,'$.created_at') created_at from cloud_rows where table_name='expenses'
          and coalesce(json_extract(payload,'$.created_at'),'')>=?`).all(shift.opened_at) as any[])
        .map((row) => ({ kind: 'expense', amount_minor: Number(row.amount_minor || 0), reference_id: row.reference_id, created_at: row.created_at })),
    ].sort((left, right) => String(left.created_at || '').localeCompare(String(right.created_at || ''))) });
});

// --- Receiving stock at the branch ---------------------------------------------------------
// The cloud's stock intake records a quantity and nothing else: no supplier, no unit cost, no average.
// A shop that buys at a different price each time cannot answer "what did this shelf cost me" without
// it, so the branch keeps the receipt, the weighted average cost and the person who recorded it.

/** The shelf as this till holds it: what the count screen compares against, and what a receipt starts from. */
app.get('/v1/stock/shelf', (req, res) => {
  const text = String(req.query.q || '').trim().slice(0, 60);
  const like = `%${text}%`;
  const locationId = getBranchLocationId();
  const rows = db.prepare(`select v.id variant_id, v.sku, v.size, v.color, p.name, p.model_code,
      coalesce(b.on_hand,0) on_hand, v.avg_cost_minor, coalesce(v.price_minor,p.price_minor) price_minor
    from variants v join products p on p.id=v.product_id
    left join stock_balances b on b.variant_id=v.id and b.location_id=?
    where v.active=1 and p.active=1 ${text ? 'and (p.name like ? or p.model_code like ? or v.sku like ? or v.barcode=?)' : ''}
    order by p.name limit 200`).all(...(text ? [locationId, like, like, like, text] : [locationId]));
  res.json(rows);
});

app.post('/v1/stock/receipt', (req, res) => {
const permitted = requirePerm(req, res, 'stock.intake', 'allow'); if (!permitted) return;
  const parsed = z.object({
    documentNo: z.string().trim().min(3).max(40),
    supplier: z.string().trim().max(120).optional(),
    reason: z.string().trim().max(200).optional(),
    lines: z.array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().positive().max(100000), unitCostMinor: z.number().int().nonnegative().max(100000000) })).min(1).max(500),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_RECEIPT', message: 'بيانات إيصال الاستلام غير مكتملة أو غير صحيحة.' });
  const staff = staffOf(req)?.staff;
  const locationId = getBranchLocationId();
  const existing = db.prepare('select id from stock_receipts where document_no=?').get(parsed.data.documentNo) as any;
  if (existing) return res.status(409).json({ error: 'RECEIPT_EXISTS', message: 'رقم مستند الاستلام مسجل قبل كده.', receiptId: existing.id });
  const receiptId = crypto.randomUUID();
  const now = clock.nowIso();
  const lines: any[] = [];
  const tx = db.transaction(() => {
    db.prepare('insert into stock_documents(document_no,kind,created_at,cashier_id,cashier_name,note) values(?,?,?,?,?,?)').run(parsed.data.documentNo, 'supplier_receipt', now, staff?.userId || null, staff?.displayName || null, parsed.data.supplier || null);
    for (const line of parsed.data.lines) {
      const variant = db.prepare('select id,sku,avg_cost_minor from variants where id=?').get(line.variantId) as any;
      // A variant that is not in the catalogue is a catalogue decision, not something a receipt invents.
      if (!variant) throw Object.assign(new Error('الصنف مش موجود في كتالوج الفرع. أضفه من الموقع الأول.'), { status: 409, code: 'UNKNOWN_VARIANT' });
      const balance = db.prepare('select on_hand from stock_balances where variant_id=? and location_id=?').get(line.variantId, locationId) as any;
      const onHand = Number(balance?.on_hand || 0);
      const oldCost = variant.avg_cost_minor === null || variant.avg_cost_minor === undefined ? null : Number(variant.avg_cost_minor);
      // Weighted average over what is on the shelf, so a price change on the new delivery does not rewrite
      // the cost of what is already there.
      const newAvg = onHand > 0 && oldCost !== null ? Math.round((onHand * oldCost + line.quantity * line.unitCostMinor) / (onHand + line.quantity)) : line.unitCostMinor;
      db.prepare('insert into stock_receipt_lines(id,receipt_id,variant_id,quantity,unit_cost_minor) values(?,?,?,?,?)').run(crypto.randomUUID(), receiptId, line.variantId, line.quantity, line.unitCostMinor);
      db.prepare('insert into stock_balances(variant_id,location_id,on_hand,reserved,offline_quota) values(?,?,?,0,?) on conflict(variant_id,location_id) do update set on_hand=on_hand+excluded.on_hand, offline_quota=offline_quota+excluded.offline_quota').run(line.variantId, locationId, line.quantity, line.quantity);
      db.prepare('insert into stock_ledger(id,variant_id,location_id,delta,kind,reference_id,created_at) values(?,?,?,?,?,?,?)').run(crypto.randomUUID(), line.variantId, locationId, line.quantity, 'intake', receiptId, now);
      db.prepare('update variants set avg_cost_minor=? where id=?').run(newAvg, line.variantId);
      lines.push({ variantId: line.variantId, sku: variant.sku, quantity: line.quantity, unitCostMinor: line.unitCostMinor, costBefore: oldCost, costAfter: newAvg, onHandBefore: onHand, onHandAfter: onHand + line.quantity });
    }
    db.prepare('insert into stock_receipts(id,document_no,supplier,received_at,cashier_id,cashier_name,reason) values(?,?,?,?,?,?,?)').run(receiptId, parsed.data.documentNo, parsed.data.supplier || null, now, staff?.userId || null, staff?.displayName || null, parsed.data.reason || null);
  });
  try { tx(); } catch (error) {
    const msg = String((error as Error).message || '');
    if (msg.includes('UNIQUE') || msg.includes('PRIMARY KEY')) return res.status(409).json({ error: 'RECEIPT_EXISTS', message: 'رقم المستند ده مستخدم في مستند تاني — كل مستند له رقم واحد.' });
    return res.status((error as any).status || 409).json({ error: (error as any).code || 'RECEIPT_FAILED', message: (error as any).status ? (error as Error).message : 'تعذر تسجيل الاستلام — المحاولة لم تحفظ حاجة.' });
  }
  addOutbox('stock.received', { receiptId, documentNo: parsed.data.documentNo, supplier: parsed.data.supplier || null, lines, occurredAt: now, cashierName: staff?.displayName || null, cashierId: staff?.userId || null });
  res.status(201).json({ receiptId, documentNo: parsed.data.documentNo, lines });
});

app.get('/v1/stock/suppliers', (_req, res) => {
  // The office's list first: those are the names the office knows, so a return names one supplier and not two.
  // A shop that has never received the list still gets the suppliers it has actually bought from.
  const mirrored = db.prepare('select id, name, phone from suppliers where active=1 order by name limit 200').all() as any[];
  if (mirrored.length) return res.json({ source: 'office', suppliers: mirrored.map((r) => ({ id: r.id, name: r.name, phone: r.phone || null })) });
  const rows = db.prepare(`select supplier as name, count(*) n, max(received_at) last_at from stock_receipts
    where supplier is not null and trim(supplier)<>'' group by supplier order by last_at desc limit 50`).all() as any[];
  res.json({ source: 'deliveries', suppliers: rows.map((r) => ({ name: r.name, receipts: Number(r.n) })) });
});

app.post('/v1/stock/supplier-return', (req, res) => {
const permitted = requirePerm(req, res, 'stock.intake', 'allow'); if (!permitted) return;
  const parsed = z.object({
    documentNo: z.string().trim().min(3).max(40),
    reason: z.string().trim().min(2).max(200),
    receiptId: z.string().uuid().optional(),
    // Who the goods went back to. Left blank it is inherited from the delivery the return came from; with no
    // delivery either, the office shows the return naming nobody rather than guessing a supplier.
    supplierName: z.string().trim().max(120).optional(),
    lines: z.array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().positive().max(100000) })).min(1).max(200),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_SUPPLIER_RETURN', message: 'بيانات الإرجاع للمورد غير مكتملة — رقم المستند والكمية والسبب مطلوبين.' });
  const staff = staffOf(req)?.staff;
  const reason = parsed.data.reason.trim();
  const locationId = getBranchLocationId();
  const existing = db.prepare('select document_no from stock_documents where document_no=? limit 1').get(parsed.data.documentNo) as any;
  if (existing) return res.status(409).json({ error: 'RETURN_EXISTS', message: 'رقم مستند الإرجاع مسجل قبل كده — كل مستند له رقم واحد.' });
  const now = clock.nowIso();
  const receipt = parsed.data.receiptId ? db.prepare('select document_no, supplier from stock_receipts where id=?').get(parsed.data.receiptId) as any : null;
  const supplierName = parsed.data.supplierName || receipt?.supplier || null;
  const done: any[] = [];
  const tx = db.transaction(() => {
    // The header row is what keeps the document number unique; the lines hang off it.
    db.prepare('insert into stock_documents(document_no,kind,created_at,cashier_id,cashier_name,note) values(?,?,?,?,?,?)').run(parsed.data.documentNo, 'supplier_return', now, staff?.userId || null, staff?.displayName || null, reason);
    // Per variant, not per line: the same size listed twice passed each check on its own and took the shelf negative.
    const goingBack = new Map<string, number>();
    for (const line of parsed.data.lines) {
      const balance = db.prepare('select on_hand from stock_balances where variant_id=? and location_id=?').get(line.variantId, locationId) as any;
      const onHand = Number(balance?.on_hand || 0);
      const already = goingBack.get(line.variantId) || 0;
      if (already + line.quantity > onHand) throw Object.assign(new Error(`المتاح في المخزن ${onHand} بس.`), { status: 409, code: 'INSUFFICIENT_STOCK' });
      goingBack.set(line.variantId, already + line.quantity);
      const id = crypto.randomUUID();
      db.prepare('update stock_balances set on_hand=on_hand-? where variant_id=? and location_id=?').run(line.quantity, line.variantId, locationId);
      db.prepare('insert into stock_ledger(id,variant_id,location_id,delta,kind,reference_id,created_at) values(?,?,?,?,?,?,?)').run(crypto.randomUUID(), line.variantId, locationId, -line.quantity, 'supplier_return', id, now);
      db.prepare('insert into supplier_returns(id,receipt_id,variant_id,quantity,reason,created_at,cashier_id,cashier_name,document_no,supplier_name) values(?,?,?,?,?,?,?,?,?,?)').run(id, parsed.data.receiptId || null, line.variantId, line.quantity, reason, now, staff?.userId || null, staff?.displayName || null, parsed.data.documentNo, supplierName);
      done.push({ returnId: id, variantId: line.variantId, quantity: line.quantity, onHandAfter: onHand - line.quantity });
    }
  });
  try { tx(); } catch (error) {
    const msg = String((error as Error).message || '');
    if (msg.includes('UNIQUE') || msg.includes('PRIMARY KEY')) return res.status(409).json({ error: 'RETURN_EXISTS', message: 'رقم مستند الإرجاع مسجل قبل كده — كل مستند له رقم واحد.' });
    return res.status((error as any).status || 409).json({ error: (error as any).code || 'SUPPLIER_RETURN_FAILED', message: (error as any).status ? (error as Error).message : 'تعذر تسجيل الإرجاع للمورد — المحاولة لم تحفظ حاجة.' });
  }
  // One event per variant, every one carrying the same document number, so the office can group them.
  for (const line of done) {
    addOutbox('stock.supplier_returned', { returnId: line.returnId, documentNo: parsed.data.documentNo, variantId: line.variantId, quantity: line.quantity, reason, occurredAt: now, supplierName, receiptDocumentNo: receipt?.document_no || null, cashierName: staff?.displayName || null, cashierId: staff?.userId || null });
  }
  res.status(201).json({ documentNo: parsed.data.documentNo, lines: done });
});

app.post('/v1/stock/count', (req, res) => {
const permitted = requirePerm(req, res, 'stock.adjust', 'allow'); if (!permitted) return;
  const parsed = z.object({ reason: z.string().trim().min(2).max(200), lines: z.array(z.object({ variantId: z.string().uuid(), countedQuantity: z.number().int().nonnegative().max(1000000) })).min(1).max(2000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_COUNT', message: 'بيانات الجرد غير مكتملة — الكمية والسبب مطلوبين.' });
  const staff = staffOf(req)?.staff;
  const locationId = getBranchLocationId();
  const countId = crypto.randomUUID();
  const now = clock.nowIso();
  const lines: any[] = [];
  db.transaction(() => {
    for (const line of parsed.data.lines) {
      const balance = db.prepare('select on_hand from stock_balances where variant_id=? and location_id=?').get(line.variantId, locationId) as any;
      const expected = Number(balance?.on_hand || 0);
      const delta = line.countedQuantity - expected;
      db.prepare('insert into stock_balances(variant_id,location_id,on_hand,reserved,offline_quota) values(?,?,?,0,?) on conflict(variant_id,location_id) do update set on_hand=excluded.on_hand, offline_quota=max(0,offline_quota+?)').run(line.variantId, locationId, line.countedQuantity, line.countedQuantity, delta);
      if (delta !== 0) db.prepare('insert into stock_ledger(id,variant_id,location_id,delta,kind,reference_id,created_at) values(?,?,?,?,?,?,?)').run(crypto.randomUUID(), line.variantId, locationId, delta, 'count_adjust', countId, now);
      db.prepare('insert into stock_count_lines(id,count_id,variant_id,expected_quantity,counted_quantity) values(?,?,?,?,?)').run(crypto.randomUUID(), countId, line.variantId, expected, line.countedQuantity);
      lines.push({ variantId: line.variantId, expected, counted: line.countedQuantity, delta });
    }
    db.prepare('insert into stock_counts(id,counted_at,reason,cashier_id,cashier_name) values(?,?,?,?,?)').run(countId, now, parsed.data.reason.trim(), staff?.userId || null, staff?.displayName || null);
  })();
  addOutbox('stock.counted', { countId, reason: parsed.data.reason.trim(), lines, occurredAt: now, cashierName: staff?.displayName || null, cashierId: staff?.userId || null });
  res.status(201).json({ countId, lines });
});

// Money that leaves the drawer without a sale or a refund: a drop to the safe or the bank, a payout to a
// supplier. Without a way to record it the close can only report a variance and blame the cashier.
// The paper a customer gets when they bring something back: the return's own number, the invoice it
// belongs to, what came back, and how the money went out.
app.get('/v1/returns/:id/receipt', (req, res) => {
  const ret = db.prepare('select * from returns where id=?').get(req.params.id) as any;
  if (!ret) return res.sendStatus(404);
  const original = ret.original_sale_id ? db.prepare('select invoice_no,total_minor,occurred_at from sales where id=?').get(ret.original_sale_id) as any : null;
  const lines = db.prepare('select rl.quantity,rl.refund_minor,v.sku,v.size,v.color,p.name from return_lines rl join variants v on v.id=rl.variant_id join products p on p.id=v.product_id where rl.return_id=?').all(ret.id);
  const cash = Number(ret.refund_cash_minor || 0);
  const card = Number(ret.refund_minor || 0) - cash;
  res.json({
    ...ret,
    original: original ? { invoiceNo: original.invoice_no, totalMinor: original.total_minor, occurredAt: original.occurred_at } : null,
    lines,
    refund: { totalMinor: Number(ret.refund_minor || 0), cashMinor: cash, cardMinor: card > 0 ? card : 0 },
    branch: { ...branchIdentity(), cashier: ret.cashier_name || '' },
  });
});

app.post('/v1/cash/movement', (req, res) => {
const permitted = requirePerm(req, res, 'sales.create', 'allow'); if (!permitted) return;
  const parsed = z.object({ kind: z.enum(['drop', 'payout', 'topup']), amountMinor: z.number().int().positive().max(100000000), reason: z.string().trim().min(2).max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_CASH_MOVEMENT', message: 'المبلغ أو السبب غير صحيح — السبب مطلوب.' });
  const shift = db.prepare('select id,opened_at,opening_cash_minor from shifts where closed_at is null order by opened_at desc limit 1').get() as any;
  if (!shift) return res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'افتح وردية قبل تسجيل حركة نقدية.' });
  // Money can only leave the drawer if it is in the drawer. The cashier is told the figure they can take.
  if (parsed.data.kind !== 'topup') {
    const cashIn = db.prepare("select coalesce(sum(p.amount_minor),0) total from sale_payments p join sales s on s.id=p.sale_id where p.method='cash' and s.status<>'void' and s.shift_id=?").get(shift.id) as any;
    const out = db.prepare("select coalesce(sum(amount_minor),0) total from cash_movements where shift_id=? and kind in ('refund','expense','drop','payout')").get(shift.id) as any;
    const topups = db.prepare("select coalesce(sum(amount_minor),0) total from cash_movements where shift_id=? and kind='topup'").get(shift.id) as any;
    const drawer = Number(shift.opening_cash_minor) + Number(cashIn.total) - Number(out.total) + Number(topups.total);
    if (parsed.data.amountMinor > drawer) {
      return res.status(409).json({ error: 'INSUFFICIENT_DRAWER', message: `الدرج فيه ${(drawer / 100).toFixed(2)} ج.م بس. متقدرش تخرج ${(parsed.data.amountMinor / 100).toFixed(2)} ج.م.`, drawerMinor: drawer });
    }
  }
  const id = crypto.randomUUID();
  const occurredAt = clock.nowIso();
  const staff = staffOf(req)?.staff;
  db.prepare('insert into cash_movements(id,kind,amount_minor,reference_type,reference_id,created_at,shift_id,cashier_id,cashier_name) values(?,?,?,?,?,?,?,?,?)')
    .run(id, parsed.data.kind, parsed.data.amountMinor, 'manual', id, occurredAt, shift.id, staff?.userId || null, staff?.displayName || null);
  addOutbox('cash.moved', { movementId: id, shiftId: shift.id, kind: parsed.data.kind, amountMinor: parsed.data.amountMinor, reason: parsed.data.reason, occurredAt, cashierName: staff?.displayName || null, cashierId: staff?.userId || null });
  res.status(201).json({ id, kind: parsed.data.kind, amountMinor: parsed.data.amountMinor, occurredAt, shiftId: shift.id });
});

app.post('/v1/attendance', (req, res) => {
  // Punching the clock is its own key: the office decides who may record attendance, and the route asks the same
  // question a sale asks instead of matching a role name.
  const permitted = requirePerm(req, res, 'attendance.clock', 'allow'); if (!permitted) return;
  const staff = staffOf(req)?.staff;
  // The device's own configured employee stays the fallback for a till that punches for one person (DEPLOYMENT.md
  // sets BRANCH_ATTENDANCE_EMPLOYEE_ID per PC); a signed-in account always wins.
  const employeeId = staff?.userId || process.env.BRANCH_ATTENDANCE_EMPLOYEE_ID;
  if (!employeeId) return res.status(503).json({ error: 'SIGN_IN_REQUIRED', message: 'سجّل الدخول بحساب الفرع أولًا.' });
  const parsed = z.object({ eventType: z.enum(['clock_in','clock_out']), reason: z.string().max(200).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_ATTENDANCE_EVENT' });
  const last = db.prepare('select event_type from attendance where employee_id=? order by occurred_at desc limit 1').get(employeeId) as any;
  if (parsed.data.eventType === 'clock_in' && last?.event_type === 'clock_in') return res.status(409).json({ error: 'ALREADY_CLOCKED_IN', message: 'انت مسجل حضور بالفعل.' });
  if (parsed.data.eventType === 'clock_out' && (!last || last.event_type === 'clock_out')) return res.status(409).json({ error: 'NOT_CLOCKED_IN', message: 'مفيش حضور مسجل للانصراف.' });
  const id = crypto.randomUUID(); const occurredAt = clock.nowIso();
  db.prepare('insert into attendance(id,employee_id,event_type,occurred_at,clock_source,points,reason) values(?,?,?,?,?,?,?)').run(id,employeeId,parsed.data.eventType,occurredAt,'branch-pos',0,parsed.data.reason||null);
  addOutbox('attendance.recorded',{eventId:id,employeeId,eventType:parsed.data.eventType,occurredAt,clockSource:'branch-pos',reason:parsed.data.reason||null});
  res.status(201).json({ id, eventType: parsed.data.eventType, occurredAt });
});

/**
 * A consistent copy of the local database for the admin's export. better-sqlite3's backup API copies
 * the pages while the till keeps working, so a sale during the export cannot produce a torn file.
 */
app.post('/v1/backup/snapshot', async (req, res) => {
  const permitted = requirePerm(req, res, 'server.backup_run', 'deny'); if (!permitted) return;
  const target = path.join(os.tmpdir(), `biggest-backup-${Date.now()}.sqlite`);
  try {
    await db.backup(target);
    const stat = fs.statSync(target);
    res.json({ path: target, size: stat.size, counts: localCounts() });
  } catch (error) {
    res.status(500).json({ error: 'BACKUP_FAILED', message: error instanceof Error ? error.message : 'BACKUP_FAILED' });
  }
});

/** What an import would replace, so the admin is told before anything is touched. */
app.get('/v1/backup/summary', (_req, res) => res.json(localCounts()));

function localCounts() {
  const count = (sql: string) => Number((db.prepare(sql).get() as any)?.n || 0);
  return {
    sales: count('select count(*) n from sales'),
    returns: count('select count(*) n from returns'),
    customers: count('select count(*) n from customers'),
    queued: count("select count(*) n from outbox where status in ('pending','failed','blocked')"),
    lastSaleAt: (db.prepare('select max(occurred_at) m from sales').get() as any)?.m || null,
  };
}

// Every event that has not been acknowledged, blocked and rejected included: a list that hides the ones the server
// refused reads as "nothing is stuck" while those are exactly the ones somebody has to look at.
app.get('/v1/sync/outbox', (_req, res) => res.json(db.prepare("select * from outbox where status in ('pending','failed','blocked','rejected') order by created_at limit 100").all()));


// --- ESC/POS printing -------------------------------------------------------------------
/** The office's return window as this till last received it, so the paper can say it without a number of its own. */
function returnWindowDays(): number {
  const row = db.prepare("select value from settings where key='returns.window_days'").get() as any;
  const def = db.prepare("select default_value from setting_definitions where key='returns.window_days'").get() as any;
  const raw = String(row?.value ?? def?.default_value ?? '14').trim().replace(/^"(.*)"$/, '$1');
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 14;
}

// The screen rasterises the receipt (576 dots, 203dpi) and posts the packed bitmap here; the agent
// builds the ESC/POS job and sends it straight to the printer. No browser print dialog.
app.get('/v1/receipt/template', (_req, res) => {
  const row = db.prepare("select value from meta where key='receipt_template'").get() as any;
  let template: any = null;
  try { template = row ? JSON.parse(row.value) : null; } catch { template = null; }
  // The office's own receipt design, one for the whole company, arrives as the `receipt.design` setting. Absent or
  // unreadable is the built-in layout: a receipt must print on the worst morning, not refuse to print.
  let design: any = null;
  let designError: string | null = null;
  try {
    const raw = setting('receipt.design', '');
    if (raw) design = JSON.parse(raw);
  } catch (error) { designError = (error as Error).message; design = null; }
  res.json({ template, design, designError, returnWindowDays: returnWindowDays() });
});

app.post('/v1/receipt/template', (req, res) => {
const permitted = requirePerm(req, res, 'settings.manage', 'deny'); if (!permitted) return;
  const body = req.body || {};
  if (typeof body !== 'object' || Array.isArray(body)) return res.status(400).json({ error: 'INVALID_TEMPLATE' });
  db.prepare("insert into meta(key,value) values('receipt_template',?) on conflict(key) do update set value=excluded.value").run(JSON.stringify(body));
  res.json({ ok: true });
});

/** What this till actually knows about the office's settings, and when it last heard anything.
 *
 *  The dangerous state is not a wrong value, it is silence: the office sets a cap, the till never receives it,
 *  and every screen looks normal. This answers "what am I enforcing, where did it come from, and when did it
 *  arrive" so the shop and the office can see the silence instead of inferring it. */
app.get('/v1/settings/state', (_req, res) => {
  const block = settingsBlock();
  const get = (key: string) => (db.prepare('select value from sync_state where key=?').get(key) as any)?.value || null;
  res.json({
    ...block,
    settingsFromBootstrap: get('bootstrap_settings_unsupported') === '1' ? 'the server did not send settings' : (get('bootstrapped') === '1' ? 'carried in the bootstrap' : 'not bootstrapped yet'),
  });
});

/** The exact body this till sends up with its heartbeat, for the console team to build against. */
app.get('/v1/device/heartbeat', (_req, res) => { res.json(heartbeatBody()); });
app.post('/v1/device/heartbeat', async (_req, res) => { await sendHeartbeat(true); res.json({ sent: true, body: heartbeatBody() }); });

// --- Labels -----------------------------------------------------------------------------
// A label is designed once by the office (label_templates) and printed here: the till reads the same row, so the
// admin's width, height, font, logo and field toggles decide what comes out of the label printer.
const LABEL_TEMPLATE_DEFAULTS = {
  width_mm: 50, height_mm: 30, font_size: 8, logo_url: null,
  show: { name: true, code: true, size: true, color: true, price: false, qr: true, barcode: true },
};
function cachedLabelTemplate(): any {
  const row = db.prepare("select value from meta where key='label_template'").get() as any;
  try { return row ? JSON.parse(row.value) : null; } catch { return null; }
}

app.get('/v1/labels/template', async (req, res) => {
  const session = staffOf(req);
  // A counter with no internet still prints: the last design it read is the design it uses, and a till that never
  // read one prints the same defaults the database ships with.
  if (!session?.accessToken) return res.json(cachedLabelTemplate() || LABEL_TEMPLATE_DEFAULTS);
  try {
    const rows = await selectRows('label_templates?select=width_mm,height_mm,font_size,logo_url,show', session.accessToken);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (row) db.prepare("insert into meta(key,value) values('label_template',?) on conflict(key) do update set value=excluded.value").run(JSON.stringify(row));
    res.json(row || cachedLabelTemplate() || LABEL_TEMPLATE_DEFAULTS);
  } catch (error) {
    // A counter with no internet still prints: the last design it read is the design it uses.
    const cached = cachedLabelTemplate();
    if (cached) return res.json(cached);
    cloudFailure(res, error);
  }
});

/** The catalogue in this till: name, code, SKU or barcode finds a product, so a label never needs the internet. */
app.get('/v1/labels/products', (req, res) => {
  const text = String(req.query.q || '').trim().slice(0, 60);
  if (text.length < 2) return res.json([]);
  const like = `%${text}%`;
  const rows = db.prepare(`select p.id, p.model_code as code, p.name, p.price_minor,
      (select count(*) from variants v where v.product_id = p.id and v.active = 1) as sizes
    from products p
    where p.active = 1 and (p.name like ? or p.model_code like ?
      or exists (select 1 from variants v2 where v2.product_id = p.id and (v2.sku like ? or v2.barcode like ?)))
    order by p.name limit 20`).all(like, like, like, like);
  res.json(rows);
});

app.get('/v1/labels/sizes', (req, res) => {
  const product = String(req.query.product || '').trim();
  if (!product) return res.json([]);
  // The size's own price when the office set one, exactly the figure the till charges: the label used to print the
  // product's base price, so a size priced on its own carried a label that disagreed with the receipt for that piece.
  const rows = db.prepare(`select v.id, v.sku, v.size, v.color, v.barcode, coalesce(v.price_minor, p.price_minor) price_minor
    from variants v join products p on p.id = v.product_id
    where v.product_id = ? and v.active = 1 order by v.size, v.sku`).all(product);
  res.json(rows);
});

app.post('/v1/labels/printer', (req, res) => {
const permitted = requirePerm(req, res, 'catalog.manage', 'deny'); if (!permitted) return;
  try {
    const saved = saveLabelPrinter(String((req.body || {}).name || ''));
    res.json({ ok: true, ...saved });
  } catch (error) {
    res.status(400).json({ error: 'LABEL_PRINTER_NOT_SAVED', message: (error as Error).message });
  }
});

// --- The print log ----------------------------------------------------------------------
// Anything that comes out of a printer is recorded here with enough to print it again: the kind, the document's
// own number, and the parameters that find the record again. A copy is a row with reprint = 1, so it can never be
// mistaken for the first print, and printed_name says whose hand sent it.
const PRINT_KINDS = new Set(['invoice', 'receipt', 'label', 'permit', 'return', 'purchase', 'report', 'order']);

app.post('/v1/prints/record', (req, res) => {
const permitted = requirePerm(req, res, 'sales.create', 'allow'); if (!permitted) return;
  const parsed = z.object({
    kind: z.string().min(1).max(20),
    ref: z.string().min(1).max(80),
    title: z.string().max(200).optional(),
    channel: z.string().max(20).optional(),
    params: z.record(z.any()).optional(),
    reprint: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success || !PRINT_KINDS.has(parsed.data.kind)) return res.status(400).json({ error: 'INVALID_PRINT_RECORD' });
  const staff = staffOf(req);
  const previous = Number((db.prepare('select count(*) as c from print_events where kind=? and ref=?').get(parsed.data.kind, parsed.data.ref) as any)?.c || 0);
  const reprint = previous > 0 || Boolean(parsed.data.reprint);
  db.prepare('insert into print_events(id,kind,ref,title,params,channel,printed_at,printed_by,printed_name,reprint) values(?,?,?,?,?,?,?,?,?,?)')
    .run(crypto.randomUUID(), parsed.data.kind, parsed.data.ref, parsed.data.title || '', JSON.stringify(parsed.data.params || {}),
      parsed.data.channel || '', new Date().toISOString(), staff?.staff.userId || null, staff?.staff.displayName || null, reprint ? 1 : 0);
  res.json({ ok: true, prints: previous + 1, reprint, staff: staff?.staff.displayName || null });
});

/** What came out of which printer, when, and by whose hand: the log the office reads when a copy is questioned. */
app.get('/v1/prints/recent', (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
  const kind = String(req.query.kind || '').trim();
  const rows = (kind
    ? db.prepare('select * from print_events where kind=? order by printed_at desc limit ?').all(kind, limit)
    : db.prepare('select * from print_events order by printed_at desc limit ?').all(limit)) as any[];
  res.json(rows.map((row) => ({ ...row, params: (() => { try { return JSON.parse(row.params || '{}'); } catch { return {}; } })() })));
});

/** The paper path that is not the receipt printer (A4 invoice, or the browser's own dialog) still leaves a record. */
app.post('/v1/prints/invoice', (req, res) => {
const permitted = requirePerm(req, res, 'sales.create', 'allow'); if (!permitted) return;
  const parsed = z.object({
    invoiceNo: z.string().min(1).max(64),
    saleId: z.string().max(64).optional(),
    channel: z.string().max(20).optional(),
    reprint: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_PRINT_RECORD' });
  // The same counter and the same cap as the thermal receipt: a duplicate A4 invoice is the same duplicate paper, and
  // leaving this path open meant the cap could be stepped around by printing the other sheet.
  const printed = printsSoFar(parsed.data.invoiceNo);
  const cap = reprintCap();
  if (cap !== null && printed >= cap) return res.status(409).json(reprintRefusal(parsed.data.invoiceNo, printed, cap));
  const staff = staffOf(req);
  db.prepare('insert into sale_prints(id,invoice_no,sale_id,printed_at,reprint,printed_by,printed_name) values(?,?,?,?,?,?,?)')
    .run(crypto.randomUUID(), parsed.data.invoiceNo, parsed.data.saleId || null, new Date().toISOString(),
      printed > 0 || parsed.data.reprint ? 1 : 0, staff?.staff.userId || null, staff?.staff.displayName || null);
  res.json({ ok: true, prints: printed + 1, staff: staff?.staff.displayName || null });
});

/** Remember the last label set, and log every label print so a copy is on record too. */
app.post('/v1/labels/printed', (req, res) => {
  const parsed = z.object({
    productId: z.string().max(64).optional(),
    productName: z.string().max(200).optional(),
    copies: z.number().int().min(1).max(100),
    reprint: z.boolean().optional(),
    variants: z.array(z.object({
      id: z.string().max(64), sku: z.string().max(80),
      size: z.string().max(40).optional(), color: z.string().max(40).optional(),
    })).min(1).max(200),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_LABEL_SET' });
  const staff = staffOf(req);
  const set = {
    productId: parsed.data.productId || '', productName: parsed.data.productName || '',
    copies: parsed.data.copies, variants: parsed.data.variants,
  };
  const key = JSON.stringify(set.variants);
  const prints = Number((db.prepare('select count(*) as c from label_prints where product_id=? and variants=? and copies=?')
    .get(set.productId, key, set.copies) as any)?.c || 0);
  db.prepare("insert into meta(key,value) values('label_last_set',?) on conflict(key) do update set value=excluded.value").run(JSON.stringify(set));
  db.prepare('insert into label_prints(id,product_id,product_name,variants,copies,printed_at,printed_by,printed_name,reprint) values(?,?,?,?,?,?,?,?,?)')
    .run(crypto.randomUUID(), set.productId, set.productName, key, set.copies, new Date().toISOString(),
      staff?.staff.userId || null, staff?.staff.displayName || null, (prints > 0 || parsed.data.reprint) ? 1 : 0);
  res.json({ ok: true, prints: prints + 1, staff: staff?.staff.displayName || null });
});

/** The last label set, so «إعادة طباعة الملصق» needs no new search. */
app.get('/v1/labels/last', (_req, res) => {
  const row = db.prepare("select value from meta where key='label_last_set'").get() as any;
  let set: any = null;
  try { set = row ? JSON.parse(row.value) : null; } catch { set = null; }
  const prints = set ? Number((db.prepare('select count(*) as c from label_prints where product_id=? and variants=? and copies=?')
    .get(set.productId || '', JSON.stringify(set.variants || []), Number(set.copies || 1)) as any)?.c || 0) : 0;
  res.json({ set, prints });
});

app.get('/v1/print/status', (_req, res) => {
  const cfg = printerConfig();
  if (!cfg) return res.json({ configured: false });
  res.json({ configured: true, transport: cfg.transport, queue: cfg.queue, host: cfg.host, port: cfg.port, width: cfg.width, cut: cfg.cut, drawer: cfg.drawer, fileTarget: Boolean(cfg.file), labelPrinter: cfg.labelQueue });
});

/** How many times this invoice has been printed at this counter, from the till's own record of its own prints. */
function printsSoFar(invoiceNo: string): number {
  return Number((db.prepare('select count(*) as c from sale_prints where invoice_no=?').get(invoiceNo) as any)?.c || 0);
}

/** The office's cap on reprints, or null when there is no cap. 0 means no cap. Nothing arrived and no definition
 *  synced means no cap either: a cashier who cannot reprint a receipt because a setting never came down is worse
 *  off than one who reprints too often, so this one fails open like the discount cap. */
function reprintCap(): number | null {
  const text = setting('returns.max_reprints', '').trim();
  if (text === '') return null;
  const cap = Number(text);
  return Number.isFinite(cap) && cap > 0 ? cap : null;
}

/** The sentence a cashier reads when the reprint cap stops them. It names the rule and the limit. */
function reprintRefusal(invoiceNo: string, printed: number, cap: number) {
  return {
    error: 'REPRINT_LIMIT', key: 'returns.max_reprints', limit: cap, prints: printed,
    message: `الفاتورة ${invoiceNo} اتطبع عليها ${printed} مرة، والحد المسموح ${cap} (returns.max_reprints) — خُد موافقة المدير.`,
  };
}

app.post('/v1/print/receipt', async (req, res) => {
  const cfg = printerConfig();
  if (!cfg) return res.status(409).json({ error: 'PRINTER_NOT_CONFIGURED' });
  const parsed = z.object({
    saleId: z.string().min(1).max(64),
    reprint: z.boolean().optional(),
    bitmap: z.object({ width: z.number().int(), height: z.number().int(), data: z.string().min(16).max(2000000) }),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_PRINT_JOB' });
  const sale = db.prepare('select id,invoice_no from sales where id=?').get(parsed.data.saleId) as any;
  if (!sale) return res.status(404).json({ error: 'SALE_NOT_FOUND' });
  const printed = printsSoFar(sale.invoice_no);
  const cap = reprintCap();
  if (cap !== null && printed >= cap) return res.status(409).json(reprintRefusal(sale.invoice_no, printed, cap));
  try {
    const job = buildReceiptJob(parsed.data.bitmap, cfg, { qr: sale.invoice_no });
    const result = await sendJob(job, cfg);
    // The cap exists to stop paper being wasted, not to trap a cashier who may be holding an empty hand: only a
    // print the printer confirmed moves the counter. A refusal never reaches this line, and an unconfirmed print
    // (the printer took the job and said nothing) is not counted either, because it may never have come out.
    const counted = result.confirmed !== false;
    const printedBy = staffOf(req);
    if (counted) db.prepare('insert into sale_prints(id,invoice_no,sale_id,printed_at,reprint,printed_by,printed_name) values(?,?,?,?,?,?,?)')
      .run(crypto.randomUUID(), sale.invoice_no, sale.id, new Date().toISOString(), printed > 0 ? 1 : 0, printedBy?.staff.userId || null, printedBy?.staff.displayName || null);
    res.json({ printed: true, invoiceNo: sale.invoice_no, reprint: Boolean(parsed.data.reprint), prints: counted ? printed + 1 : printed, counted, ...result,
      // confirmed:false means the bytes reached the printer and it never answered its own status query: the
      // cashier should look at the paper before trusting it. Only a printer that answered gets confirmed:true.
      message: result.confirmed === false ? 'الإيصال اتبعت للطابعة، لكنها ما أكدتش إنه اطبع — بص على الورق قبل ما تعيد الطباعة.' : null });
  } catch (error) {
    // The counter reads the Arabic sentence; the machine code and the spooler's own words ride along for
    // the office, never in front of the cashier.
    res.status(502).json({ error: 'PRINT_FAILED', code: (error as any)?.code || null, detail: (error as any)?.detail || null, message: error instanceof Error ? error.message : 'تعذرت الطباعة.' });
  }
});

/** A receipt for an invoice that lives on the server (any sale of this branch), printed the same way. */
app.post('/v1/print/bitmap', async (req, res) => {
  const cfg = printerConfig();
  if (!cfg) return res.status(409).json({ error: 'PRINTER_NOT_CONFIGURED' });
  const parsed = z.object({
    invoiceNo: z.string().min(1).max(64),
    reprint: z.boolean().optional(),
    bitmap: z.object({ width: z.number().int(), height: z.number().int(), data: z.string().min(16).max(2000000) }),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_PRINT_JOB' });
  const printed = printsSoFar(parsed.data.invoiceNo);
  const cap = reprintCap();
  if (cap !== null && printed >= cap) return res.status(409).json(reprintRefusal(parsed.data.invoiceNo, printed, cap));
  try {
    const job = buildReceiptJob(parsed.data.bitmap, cfg, { qr: parsed.data.invoiceNo });
    const result = await sendJob(job, cfg);
    // Only a confirmed print counts against returns.max_reprints: see the receipt route for the reason.
    const counted = result.confirmed !== false;
    const printedBy = staffOf(req);
    if (counted) db.prepare('insert into sale_prints(id,invoice_no,sale_id,printed_at,reprint,printed_by,printed_name) values(?,?,?,?,?,?,?)')
      .run(crypto.randomUUID(), parsed.data.invoiceNo, null, new Date().toISOString(), printed > 0 ? 1 : 0, printedBy?.staff.userId || null, printedBy?.staff.displayName || null);
    res.json({ printed: true, invoiceNo: parsed.data.invoiceNo, reprint: Boolean(parsed.data.reprint), prints: counted ? printed + 1 : printed, counted, ...result,
      message: result.confirmed === false ? 'الإيصال اتبعت للطابعة، لكنها ما أكدتش إنه اطبع — بص على الورق قبل ما تعيد الطباعة.' : null });
  } catch (error) {
    // The counter reads the Arabic sentence; the machine code and the spooler's own words ride along for
    // the office, never in front of the cashier.
    res.status(502).json({ error: 'PRINT_FAILED', code: (error as any)?.code || null, detail: (error as any)?.detail || null, message: error instanceof Error ? error.message : 'تعذرت الطباعة.' });
  }
});

app.get('/v1/print/printers', async (_req, res) => {
  const result = await listPrinterQueues();
  const cfg = printerConfig();
  res.json({ ...result, configured: Boolean(cfg), transport: cfg ? cfg.transport : '', queue: cfg ? cfg.queue : '', host: cfg ? cfg.host : '', port: cfg ? cfg.port : 9100, width: cfg ? cfg.width : 576, cut: cfg ? cfg.cut : true, drawer: cfg ? cfg.drawer : false });
});

app.post('/v1/print/config', (req, res) => {
  try {
    res.json({ ok: true, ...savePrinterConfig(req.body || {}) });
  } catch (error) {
    res.status(422).json({ error: error instanceof Error ? error.message : 'PRINTER_CONFIG_INVALID' });
  }
});

app.post('/v1/print/test', async (_req, res) => {
  const cfg = printerConfig();
  if (!cfg) return res.status(409).json({ error: 'PRINTER_NOT_CONFIGURED' });
  try {
    const result = await sendJob(buildTestJob(cfg), cfg);
    res.json({ printed: true, ...result });
  } catch (error) {
    // The counter reads the Arabic sentence; the machine code and the spooler's own words ride along for
    // the office, never in front of the cashier.
    res.status(502).json({ error: 'PRINT_FAILED', code: (error as any)?.code || null, detail: (error as any)?.detail || null, message: error instanceof Error ? error.message : 'تعذرت الطباعة.' });
  }
});

const port = Number(process.env.BRANCH_PORT || 4317);
// Whatever the branch accepted offline goes out on the first chance, not on the ten-minute mirror tick.
setInterval(() => {
  // The number the uninstaller reads before it offers to delete this branch's data: keep it fresh, not just at start-up.
  writePendingCountFile();
  const session = lastActiveSession;
  if (!session?.accessToken || pendingReplayCount() === 0) return;
  void replayNow(session).catch(() => null);
}, 20_000);

// A till on the shop's own network has to answer the other devices on that network: bound to 127.0.0.1 the program
// only ever answered the machine it ran on, so a second device (or the owner's phone on the same Wi-Fi) could not reach
// it at all. The address is a setting now, and 0.0.0.0 is what a LAN needs; a machine that must stay private can set
// BRANCH_LISTEN_HOST=127.0.0.1.
const listenHost = process.env.BRANCH_LISTEN_HOST || '0.0.0.0';
app.listen(port, listenHost, () => {
  console.log(`Branch Agent listening on ${listenHost}:${port}`);
  loadDeviceIdentity();
  writePendingCountFile();
  startSync();
  startLocalBackup();
});
