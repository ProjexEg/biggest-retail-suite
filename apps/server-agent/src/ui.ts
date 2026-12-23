import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { configFile, loadConfig, hashPassword, protectSecrets, randomSecret, saveConfig, validateConfig, verifyPassword, type ServerConfig } from './config.js';
import { signIn as operatorSignIn, logAction } from './auth.js';
import { Lockout } from './lockout.js';
import type { DeviceStore } from './devices.js';

/** Built-in management UI for the local server: status, backups, settings and logs. Bound to 127.0.0.1 only. */
type Deps = {
  config: ServerConfig;
  health: () => Promise<unknown>;
  listBackups: () => unknown[];
  runBackup: (label: 'daily' | 'weekly' | 'monthly') => Promise<unknown>;
  verifyBackup: (file: string) => Promise<unknown>;
  restoreBackup: (input: { file: string; targetUrl: string; confirm?: string; dryRun?: boolean; allowLive?: boolean }) => Promise<unknown>;
  testDatabase: (url: string) => Promise<string>;
  logs: () => string[];
  restart: () => void;
  /** The shop machine's full copy of the cloud database. */
  replicaStatus: () => Promise<unknown>;
  replicaStart: () => Promise<unknown>;
  replicaStop: () => Promise<unknown>;
  /** The machines asking to join the shop's network, and the ones already on it. */
  devices?: DeviceStore;
  /** Try again to bring the machine's own database up, after the screen said it was not ready. */
  retryDatabase?: () => void;
};

const sessions = new Map<string, number>();
const SESSION_MS = 8 * 60 * 60 * 1000;
// Five wrong passwords from one address close the door for a minute; a correct one clears the count (lockout.ts).
const attempts = new Lockout();

function cookie(req: Request, name: string): string {
  for (const part of String(req.headers.cookie || '').split(';')) { const [k, ...v] = part.trim().split('='); if (k === name) return decodeURIComponent(v.join('=')); }
  return '';
}

/** Whether this request comes from a browser that has signed in on the server's own screen. */
export function isUiSession(req: Request): boolean {
  const exp = sessions.get(cookie(req, 'sa_session'));
  return Boolean(exp && exp > Date.now());
}

/**
 * Where the exported backup key is written.
 *
 * Never inside the backup folder: a key file that travels with the backups it opens is the same as no encryption
 * at all - one copied folder, and every dump in it is readable. The person is told to put it on a stick and take
 * it off this machine, so it starts somewhere that is not the backups.
 */
export function keyExportDirectory(backupDir: string): string {
  const home = os.homedir();
  const preferred = process.platform === 'win32' ? path.join(home, 'Documents', 'BIGGEST-KEYS') : path.join(home, 'BIGGEST-KEYS');
  const inside = (candidate: string) => {
    const relative = path.relative(path.resolve(backupDir), path.resolve(candidate));
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  };
  if (!inside(preferred)) return preferred;
  const fallback = path.join(os.tmpdir(), 'BIGGEST-KEYS');
  return inside(fallback) ? path.join(home, 'BIGGEST-KEYS') : fallback;
}

export function uiRouter(deps: Deps): Router {
  const router = express.Router();
  const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../ui');
  const mask = (c: ServerConfig) => ({ ...c, backupEncryptionKey: c.backupEncryptionKey ? '••••••••' : '', apiToken: c.apiToken ? '••••••••' : '', cloudReportToken: c.cloudReportToken ? '••••••••' : '', adminPasswordHash: undefined, hasPassword: Boolean(c.adminPasswordHash) });

  router.get('/', (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.sendFile(path.join(uiDir, 'index.html')); });

  const limited = (req: Request, res: Response): boolean => {
    if (attempts.lockedFor(req.ip || 'local') > 0) { res.status(429).json({ error: 'محاولات كثيرة. انتظر دقيقة ثم أعد المحاولة.' }); return true; }
    return false;
  };
  const failed = (req: Request) => { attempts.noteFailure(req.ip || 'local'); };

  const auth = (req: Request, res: Response, next: NextFunction) => {
    if (!isUiSession(req)) return res.status(401).json({ error: 'UNAUTHENTICATED' });
    next();
  };

  // The local-server account: a real person with a name, signed in with its own credentials.
  //
  // These three sit behind the admin password like every other screen. Signing the server in as its cloud account
  // changes what the machine may do at the company, and the endpoints used to answer anyone who could reach the
  // loopback port - a page in a browser on this PC included.
  router.post('/ui/api/operator/sign-in', auth, express.json({ limit: '4kb' }), async (req, res) => {
    if (limited(req, res)) return;
    const fresh = loadConfig();
    const email = String(req.body?.email || fresh.operatorEmail || '').trim();
    const password = String(req.body?.password || '');
    if (!fresh.supabaseUrl || !fresh.supabaseAnonKey) return res.status(422).json({ error: 'رابط قاعدة البيانات السحابية والمفتاح العام مطلوبان في الإعدادات أولًا.' });
    if (!email || password.length < 8) return res.status(422).json({ error: 'اكتب بريد حساب مسؤول السيرفر وكلمة المرور.' });
    try {
      const session = await operatorSignIn({ supabaseUrl: fresh.supabaseUrl, supabaseAnonKey: fresh.supabaseAnonKey, cloudApiUrl: fresh.cloudApiUrl }, email, password);
      fresh.operatorEmail = email; fresh.operatorSession = session; saveConfig(fresh); deps.config.operatorSession = session; deps.config.operatorEmail = email;
      await logAction({ supabaseUrl: fresh.supabaseUrl, supabaseAnonKey: fresh.supabaseAnonKey, cloudApiUrl: fresh.cloudApiUrl }, session, 'server.signin', 'server_agent', null, {});
      res.json({ ok: true, email: session.email, permissions: session.permissions });
    } catch (error) { failed(req); res.status(401).json({ error: error instanceof Error ? error.message : 'تعذر الدخول.' }); }
  });

  router.get('/ui/api/operator/status', auth, (_req, res) => {
    const fresh = loadConfig();
    const session = fresh.operatorSession;
    res.json({ signedIn: Boolean(session?.accessToken), email: session?.email || fresh.operatorEmail || null, permissions: session?.permissions || [], fetchedAt: session?.fetchedAt || null });
  });

  router.post('/ui/api/operator/sign-out', auth, (_req, res) => {
    const fresh = loadConfig(); fresh.operatorSession = null; saveConfig(fresh); deps.config.operatorSession = null;
    res.json({ ok: true });
  });

  router.post('/ui/api/login', express.json({ limit: '4kb' }), (req, res) => {
    if (limited(req, res)) return;
    const fresh = loadConfig();
    const password = String(req.body?.password || '');
    if (!fresh.adminPasswordHash) {
      if (password.length < 8) return res.status(422).json({ error: 'كلمة مرور المسؤول يجب ألا تقل عن 8 أحرف.' });
      fresh.adminPasswordHash = hashPassword(password); saveConfig(fresh); deps.config.adminPasswordHash = fresh.adminPasswordHash;
    } else if (!verifyPassword(password, fresh.adminPasswordHash)) { failed(req); return res.status(401).json({ error: 'كلمة المرور غير صحيحة.' }); }
    // Signed in: the failures before it are no longer a reason to close the door on the next mistype.
    attempts.noteSuccess(req.ip || 'local');
    const token = crypto.randomBytes(32).toString('hex'); sessions.set(token, Date.now() + SESSION_MS);
    res.setHeader('Set-Cookie', `sa_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`);
    res.json({ ok: true, firstRun: !deps.config.adminPasswordHash });
  });

  router.get('/ui/api/session', (req, res) => { const exp = sessions.get(cookie(req, 'sa_session')); res.json({ authenticated: Boolean(exp && exp > Date.now()), needsPassword: !loadConfig().adminPasswordHash }); });
  router.post('/ui/api/logout', (req, res) => { sessions.delete(cookie(req, 'sa_session')); res.setHeader('Set-Cookie', 'sa_session=; Max-Age=0; Path=/'); res.json({ ok: true }); });

  // The screen offers "حاول تاني" when the database did not come up. It asks here rather than restarting the server:
  // the preparation is the same work, run again, and the state travels back through /health.
  router.post('/ui/api/database/retry', auth, (_req, res) => {
    if (!deps.retryDatabase) return res.status(501).json({ error: 'RETRY_UNAVAILABLE', message: 'المحاولة التانية مش متاحة في النسخة دي.' });
    deps.retryDatabase();
    return res.json({ ok: true, message: 'بحاول أشغّل قاعدة البيانات تاني.' });
  });
  router.get('/ui/api/state', auth, async (_req, res) => {
    res.json({ config: mask(loadConfig()), runningConfigFile: configFile(), health: await deps.health(), backups: deps.listBackups() });
  });
  router.get('/ui/api/logs', auth, (_req, res) => res.json({ lines: deps.logs() }));
  router.post('/ui/api/generate-secret', auth, (_req, res) => res.json({ secret: randomSecret() }));

  /**
   * The backup key, written once to a file he can keep elsewhere.
   *
   * The key is generated on this machine, so it exists only here: if this disk dies the backup files are still there
   * and unreadable. He owns the machine and the key, so the file is the point - outside the backup folder, owner-only,
   * and not repeated in the answer: a key in an HTTP response ends up in a browser's memory, a saved page and a log.
   */
  router.post('/ui/api/backup-key/export', auth, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const fresh = loadConfig();
    if (!fresh.backupEncryptionKey || fresh.backupEncryptionKey.length < 32) return res.status(422).json({ error: 'مفتاح التشفير لسه ما اتولّدش. أعد تشغيل السيرفر مرة.' });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const directory = keyExportDirectory(fresh.backupDir);
    const file = path.join(directory, `BIGGEST-backup-key-${stamp}.txt`);
    const body = [
      'BIGGEST — مفتاح تشفير النسخ الاحتياطية للسيرفر المحلي',
      '',
      `المفتاح: ${fresh.backupEncryptionKey}`,
      '',
      'من غير المفتاح ده ملفات النسخ الاحتياطية مفتوحة ولا ليها معنى.',
      'احفظ الملف ده على فلاشة أو في مكان تاني غير الجهاز ده، ومتحطوش في نفس مجلد النسخ.',
      `اتصدّر بتاريخ: ${new Date().toISOString()}`,
      '',
    ].join('\n');
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, body, { mode: 0o600 });
      protectSecrets();
    } catch (error) {
      return res.status(500).json({ error: `تعذر كتابة ملف المفتاح: ${error instanceof Error ? error.message : 'خطأ غير معروف'}` });
    }
    res.json({ ok: true, file, note: 'المفتاح اتكتب في الملف ده. انقله على فلاشة أو مكان بره الجهاز، ومتحفظوش جوه مجلد النسخ.' });
  });

  /** The machines waiting to join the shop's network: the person at this PC admits or refuses each one. */
  router.get('/ui/api/devices', auth, async (_req, res) => {
    if (!deps.devices) return res.status(503).json({ error: 'NO_LOCAL_DATABASE', message: 'مفيش قاعدة بيانات محلية متصلة، فمفيش أجهزة تنسجل عليها.' });
    try { res.json({ pending: await deps.devices.listPending() }); }
    catch (e) { res.status(503).json({ error: e instanceof Error ? e.message : 'تعذر قراءة قائمة الأجهزة.' }); }
  });
  router.post('/ui/api/devices/:id/approve', auth, express.json({ limit: '2kb' }), async (req, res) => {
    if (!deps.devices) return res.status(503).json({ error: 'NO_LOCAL_DATABASE' });
    const deviceId = String(req.params.id || '');
    if (!/^[A-Za-z0-9._-]{6,100}$/.test(deviceId)) return res.status(400).json({ error: 'INVALID_DEVICE_ID' });
    try {
      const approved = await deps.devices.approve(deviceId, `server-ui:${req.ip || 'local'}`);
      if (!approved) return res.status(404).json({ error: 'DEVICE_NOT_PENDING' });
      console.log(`[lan] device approved: ${deviceId}`);
      res.json({ ok: true, deviceId });
    } catch (e) { res.status(503).json({ error: e instanceof Error ? e.message : 'تعذر اعتماد الجهاز.' }); }
  });
  router.post('/ui/api/devices/:id/reject', auth, express.json({ limit: '2kb' }), async (req, res) => {
    if (!deps.devices) return res.status(503).json({ error: 'NO_LOCAL_DATABASE' });
    const deviceId = String(req.params.id || '');
    if (!/^[A-Za-z0-9._-]{6,100}$/.test(deviceId)) return res.status(400).json({ error: 'INVALID_DEVICE_ID' });
    try {
      const rejected = await deps.devices.reject(deviceId);
      if (!rejected) return res.status(404).json({ error: 'DEVICE_NOT_FOUND' });
      console.log(`[lan] device refused: ${deviceId}`);
      res.json({ ok: true, deviceId });
    } catch (e) { res.status(503).json({ error: e instanceof Error ? e.message : 'تعذر رفض الجهاز.' }); }
  });

  router.put('/ui/api/config', auth, express.json({ limit: '32kb' }), (req, res) => {
    try {
      const current = loadConfig();
      const next = validateConfig(req.body || {}, current);
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      if (newPassword) {
        if (newPassword.length < 8) throw new Error('كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف.');
        if (!verifyPassword(String(req.body?.currentPassword || ''), current.adminPasswordHash)) throw new Error('كلمة المرور الحالية غير صحيحة.');
        next.adminPasswordHash = hashPassword(newPassword);
      }
      fs.mkdirSync(next.dataDir, { recursive: true }); fs.mkdirSync(next.backupDir, { recursive: true });
      saveConfig(next);
      res.json({ ok: true, restartRequired: true, config: mask(next) });
    } catch (e) { res.status(422).json({ error: e instanceof Error ? e.message : 'تعذر حفظ الإعدادات.' }); }
  });

  router.post('/ui/api/backup', auth, express.json({ limit: '2kb' }), async (req, res) => {
    const label = req.body?.label;
    if (!['daily', 'weekly', 'monthly'].includes(label)) return res.status(400).json({ error: 'نوع النسخة غير صحيح.' });
    try { res.json({ ok: true, ...(await deps.runBackup(label)) as object }); } catch (e) { res.status(503).json({ error: e instanceof Error ? e.message : 'فشلت النسخة الاحتياطية.' }); }
  });
  router.post('/ui/api/verify', auth, express.json({ limit: '2kb' }), async (req, res) => {
    try { res.json({ ok: true, ...(await deps.verifyBackup(String(req.body?.file || ''))) as object }); } catch (e) { res.status(422).json({ error: e instanceof Error ? e.message : 'فشل التحقق.' }); }
  });
  router.post('/ui/api/restore', auth, express.json({ limit: '4kb' }), async (req, res) => {
    try {
      const body = req.body || {};
      res.json({ ok: true, ...(await deps.restoreBackup({ file: String(body.file || ''), targetUrl: String(body.targetUrl || ''), confirm: typeof body.confirm === 'string' ? body.confirm : undefined, dryRun: body.dryRun === true, allowLive: body.allowLive === true })) as object });
    } catch (e) { res.status(422).json({ error: e instanceof Error ? e.message : 'فشلت الاستعادة.' }); }
  });
  router.post('/ui/api/test-db', auth, express.json({ limit: '4kb' }), async (req, res) => {
    try { res.json({ ok: true, message: await deps.testDatabase(String(req.body?.url || loadConfig().localDatabaseUrl)) }); } catch (e) { res.status(422).json({ error: e instanceof Error ? e.message : 'فشل الاتصال.' }); }
  });
  router.get('/ui/api/replica', auth, async (_req, res) => {
    try { res.json({ ok: true, ...(await deps.replicaStatus()) as object }); }
    catch (e) { res.status(503).json({ error: e instanceof Error ? e.message : 'تعذر قراءة حالة النسخة المحلية.' }); }
  });
  router.post('/ui/api/replica/start', auth, express.json({ limit: '2kb' }), async (_req, res) => {
    try { res.json({ ok: true, ...(await deps.replicaStart()) as object }); }
    catch (e) { res.status(422).json({ error: e instanceof Error ? e.message : 'تعذر بدء النسخ الكامل.' }); }
  });
  router.post('/ui/api/replica/stop', auth, async (_req, res) => {
    try { res.json({ ok: true, ...(await deps.replicaStop()) as object }); }
    catch (e) { res.status(422).json({ error: e instanceof Error ? e.message : 'تعذر إيقاف النسخة المحلية.' }); }
  });
  router.post('/ui/api/restart', auth, (_req: Request, res: Response) => { res.json({ ok: true }); setTimeout(deps.restart, 300); });
  return router;
}
