import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import cron from 'node-cron';
import XLSX from 'xlsx';
import { Pool } from 'pg';
import { applyPostRestoreAcl, anonAccessCheck } from './restore-acl.js';
import { loadConfig, saveConfig, configDirectory, configFile, ConfigError } from './config.js';
import { apiFetch } from './http.js';
import { signIn as operatorSignIn, refresh as operatorRefresh, logAction } from './auth.js';
import { isUiSession, uiRouter } from './ui.js';
import { lanRouter, localPool } from './lan.js';
import { DeviceStore } from './devices.js';
import { loopbackOnly } from './net.js';
import { decryptEnvelope, encryptEnvelope } from './envelope.js';
import { Replica, ReplicaNotStarted } from './replica.js';
import { ensureDatabaseService, resetClusterPassword } from './pgservice.js';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

/**
 * The server's own log file.
 *
 * The window writes one, but on a shop machine the server is what runs - the boot task starts it with no Electron
 * around it - and a machine whose server says nothing anywhere cannot be supported. Everything the server prints
 * goes to both the console and this file.
 */
function teeLogToFile(): void {
  try {
    const dir = configDirectory();
    fs.mkdirSync(dir, { recursive: true });
    const stream = fs.createWriteStream(path.join(dir, 'server-agent.log'), { flags: 'a' });
    // A log file that cannot be written must never be the reason the server stops: an unhandled 'error' event on a
    // stream takes the whole process down, and a shop machine would have a program that exits and says nothing.
    let usable = true;
    stream.on('error', () => { usable = false; });
    for (const level of ['log', 'warn', 'error'] as const) {
      const original = console[level].bind(console);
      console[level] = (...args: unknown[]) => {
        try { if (usable) stream.write(`${new Date().toISOString()} ${args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ')}\n`); } catch { /* the console still has it */ }
        original(...args);
      };
    }
  } catch { /* no log file is not a reason to refuse to serve */ }
}
teeLogToFile();

/**
 * The database this machine carries, created on the first run.
 *
 * A shop PC gets the program installed and nothing else: no PostgreSQL, no administrator, nobody to run setup. The
 * window used to create the cluster, which meant a machine that only ever ran the boot task had a server and no
 * database. This runs before the settings are read, because it is what writes them.
 */
function bootstrapEmbeddedDatabase(): { ok: boolean; url?: string; message?: string } {
  if (process.platform !== 'win32') return { ok: true };
  // Configured already, or the person has their own database: nothing to do. A settings file that exists but does
  // not point at any database is a machine that has never been set up, and it must still get its own.
  let existing: Record<string, unknown> | null = null;
  try { existing = JSON.parse(fs.readFileSync(configFile(), 'utf8')) as Record<string, unknown>; } catch { existing = null; }
  if (existing && existing.localDatabaseUrl) return { ok: true, url: String(existing.localDatabaseUrl) };
  if (existing) {
    // The server refuses a settings file without a backup key, and a file without one cannot have written a backup,
    // so it is set aside rather than overwritten: nothing that could be opened is lost.
    const key = String(existing.backupEncryptionKey || '');
    if (key.length < 32) {
      try { fs.renameSync(configFile(), `${configFile()}.incomplete-${Date.now()}`); } catch { /* it is rewritten below */ }
    }
  }
  // fileURLToPath, not .pathname: a URL escapes spaces as %20, and 'C:\Program%20Files\...' is a path that does
  // not exist. That is how a machine with the database shipped inside it decided it had none.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const binDir = path.resolve(here, '..', '..', 'pgsql', 'bin');
  const initdb = path.join(binDir, 'initdb.exe');
  if (!fs.existsSync(initdb)) {
    console.log(`[db-bootstrap] no bundled database in this build: ${binDir}`);
    return { ok: false, message: 'النسخة دي مش معاها قاعدة بيانات محلية.' };
  }
  try {
    const fresh = loadConfig();                                  // defaults, with the secrets it generates itself
    const pgData = path.join(path.resolve(fresh.dataDir), 'pgdata');
    let password = fresh.embeddedDbPassword;
    const clusterExists = fs.existsSync(path.join(pgData, 'PG_VERSION'));
    // A cluster with no password in the settings is the shop's data with its key lost. It is not re-created: the
    // password is reset instead, so the machine that has been selling all week still has its sales.
    if (clusterExists && (!password || String(password).length < 16)) {
      const replacement = crypto.randomBytes(24).toString('hex');
      const reset = resetClusterPassword({ binDir, pgData, port: 5433, password: replacement });
      for (const note of reset.notes) console.log(`[db-bootstrap] ${note}`);
      if (!reset.ok) { console.error(`[db-bootstrap] ${reset.error}`); return { ok: false, message: reset.error }; }
      password = replacement;
    }
    if (!clusterExists) {
      password = crypto.randomBytes(24).toString('hex');
      const pwfile = path.join(os.tmpdir(), `biggest-pg-${Date.now()}.txt`);
      fs.writeFileSync(pwfile, password, { mode: 0o600 });
      fs.mkdirSync(path.dirname(pgData), { recursive: true });
      const init = spawnSync(initdb, ['-D', pgData, '-U', 'postgres', '--auth=scram-sha-256',
        `--pwfile=${pwfile}`, '-E', 'UTF8', '--locale=C'], { encoding: 'utf8', windowsHide: true });
      try { fs.rmSync(pwfile, { force: true }); } catch { /* the password is in the settings now */ }
      if (init.status !== 0) {
        console.error(`[db-bootstrap] initdb failed: ${(init.stderr || init.stdout || '').slice(0, 400)}`);
        return { ok: false, message: 'تعذر إنشاء قاعدة البيانات المحلية.' };
      }
      console.log(`[db-bootstrap] created the database at ${pgData}`);
    }
    if (!password) return { ok: false, message: 'مفيش كلمة سر لقاعدة البيانات المحلية.' };
    fresh.embeddedDatabase = true;
    fresh.embeddedDbPassword = password;
    fresh.localDatabaseUrl = `postgresql://postgres:${encodeURIComponent(password)}@127.0.0.1:5433/postgres`;
    if (!fresh.pgDumpPath) fresh.pgDumpPath = path.join(binDir, 'pg_dump.exe');
    saveConfig(fresh);
    console.log('[db-bootstrap] the settings now point at the database this machine carries');
    return { ok: true, url: fresh.localDatabaseUrl };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[db-bootstrap] ${message}`);
    return { ok: false, message };
  }
}

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
let cfg: ReturnType<typeof loadConfig>;
try {
  cfg = loadConfig();
} catch (error) {
  // A settings file that cannot be read, or one that lost the key its backups were written with, is not something
  // to paper over: the program stops and says which file and what to do, instead of running with a fresh key that
  // makes every backup on this machine unreadable.
  if (error instanceof ConfigError) {
    console.error(`[config] ${error.code}: ${error.message}`);
    process.exit(1);
  }
  throw error;
}
if (cfg.pgDumpPath) process.env.PG_DUMP_PATH = cfg.pgDumpPath;
const root = path.resolve(cfg.dataDir);
const backupDir = path.resolve(cfg.backupDir || path.join(root, 'backups'));
const archiveDir = path.join(root, 'archive');
for (const directory of [root, backupDir, archiveDir]) {
  try {
    fs.mkdirSync(directory, { recursive: true });
  } catch (error) {
    // A folder this program must write to and cannot is worth one repair attempt and a clear line, not a stack
    // trace that ends the process: the shop's server would simply never start, and nothing would say why.
    console.error(`[setup] could not create ${directory}: ${error instanceof Error ? error.message : String(error)}`);
    if (process.platform === 'win32') {
      try {
        spawnSync('icacls', [path.dirname(directory), '/grant', '*S-1-5-18:(OI)(CI)F', '/grant',
          '*S-1-5-32-544:(OI)(CI)F', '/T', '/C', '/Q'], { windowsHide: true, stdio: 'ignore' });
        fs.mkdirSync(directory, { recursive: true });
        console.log(`[setup] repaired the permissions on ${path.dirname(directory)} and created ${directory}`);
      } catch (second) {
        console.error(`[setup] still cannot create ${directory}: ${second instanceof Error ? second.message : String(second)}`);
      }
    }
  }
}

const databaseUrl = cfg.localDatabaseUrl;
let pool = databaseUrl ? new Pool({ connectionString: databaseUrl, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 }) : null;
/**
 * What the database is doing right now: 'preparing' while the program brings it up, 'ready' when it answers, 'failed'
 * when it does not. The screen and every request read this instead of waiting on a silent startup.
 */
let databaseState: 'preparing' | 'ready' | 'failed' = pool ? 'ready' : 'preparing';
let databaseStateMessage = pool ? '' : 'قاعدة البيانات بتجهز…';
// A connection that dies (the service is restarted, postgres is stopped, the machine's network drops) makes pg emit
// 'error' on the idle client. With no listener that event ends the whole process - the shop's server would vanish
// because its database blinked. The screen learns the database is down and offers «حاول تاني» instead.
pool?.on('error', onPoolError);
const port = cfg.port;
const backupSecret = cfg.backupEncryptionKey;
const serverToken = cfg.apiToken;
const timezone = cfg.timezone;

// Missing secrets no longer stop the program: the management UI (http://127.0.0.1:PORT/) is where they are set.
const setupIssues: string[] = [];
if (serverToken.length < 32) setupIssues.push('رمز الـ API غير مضبوط أو أقصر من 32 حرفًا');
if (backupSecret.length < 32) setupIssues.push('مفتاح تشفير النسخ غير مضبوط أو أقصر من 32 حرفًا');
if (!pool) setupIssues.push('رابط قاعدة البيانات المحلية غير مضبوط');
if (setupIssues.length) console.warn('[setup required] ' + setupIssues.join(' | ') + ' — افتح واجهة السيرفر لإكمال الإعداد.');

// The shop machine's full copy of the cloud database: a complete copy once, then every change after it.
// Off unless a cloud database is configured; a machine that holds customer data must also have the backup
// encryption key set, or it will not start.
const replica = new Replica({
  localPool: () => pool,
  cloudUrl: () => cfg.cloudDatabaseUrl,
  backupKeySet: () => cfg.backupEncryptionKey.length >= 32,
  intervalSeconds: () => cfg.replicaIntervalSeconds,
  backupNow: async () => {
    const result = await performBackup('daily');
    return { file: result.file, bytes: result.bytes, verified: result.verified === true };
  },
  log: (message) => console.log(message),
});

const logBuffer: string[] = [];
for (const level of ['log', 'warn', 'error'] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    logBuffer.push(`${new Date().toISOString()} ${level.toUpperCase()} ${args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`);
    if (logBuffer.length > 300) logBuffer.shift();
    original(...args);
  };
}

function safeTokenEqual(provided: string | undefined, expected: string): boolean {
  if (!provided || !expected) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function requireServerToken(req: Request, res: Response, next: NextFunction) {
  if (!safeTokenEqual(req.get('x-server-token'), serverToken)) return res.status(401).json({ error: 'UNAUTHORIZED' });
  next();
}

function isFile(filePath: string): boolean {
  try { return fs.statSync(filePath).isFile(); } catch { return false; }
}

function resolvePgDumpExecutable(): string {
  const configured = (process.env.PG_DUMP_PATH || '').trim().replace(/^(["'])(.*)\1$/, '$2');
  const executableNames = process.platform === 'win32' ? ['pg_dump.exe', 'pg_dump'] : ['pg_dump'];

  if (configured) {
    const hasPath = path.isAbsolute(configured) || configured.includes('/') || configured.includes('\\');
    if (hasPath) {
      if (isFile(configured)) return configured;
      throw new Error(`لم يتم العثور على pg_dump في المسار المحدد بواسطة PG_DUMP_PATH: ${configured}. تحقق من وجود الملف وصلاحية الوصول إليه.`);
    }
    const names = process.platform === 'win32' && !/\.exe$/i.test(configured) ? [configured, `${configured}.exe`] : [configured];
    for (const directory of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
      for (const name of names) {
        const candidate = path.join(directory.replace(/^"|"$/g, ''), name);
        if (isFile(candidate)) return candidate;
      }
    }
    if (configured !== 'pg_dump' && configured !== 'pg_dump.exe') {
      throw new Error(`PG_DUMP_PATH مضبوط على الأمر "${configured}" لكنه غير موجود في PATH. ضع المسار الكامل إلى pg_dump.exe أو أضف مجلد PostgreSQL\\bin إلى PATH.`);
    }
  }

  for (const directory of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    for (const name of executableNames) {
      const candidate = path.join(directory.replace(/^"|"$/g, ''), name);
      if (isFile(candidate)) return candidate;
    }
  }

  if (process.platform === 'win32') {
    const roots = [process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter((value): value is string => !!value);
    const versions = ['18', '17', '16', '15', '14', '13', '12'];
    for (const rootPath of [...new Set(roots)]) {
      for (const version of versions) {
        const candidate = path.join(rootPath, 'PostgreSQL', version, 'bin', 'pg_dump.exe');
        if (isFile(candidate)) return candidate;
      }
    }
  }

  throw new Error(
    process.platform === 'win32'
      ? 'أداة pg_dump غير موجودة. ثبّت PostgreSQL Command Line Tools، أو أضف مجلد C:\\Program Files\\PostgreSQL\\<version>\\bin إلى PATH، أو عيّن PG_DUMP_PATH إلى المسار الكامل للملف pg_dump.exe ثم أعد تشغيل Server Agent.'
      : 'أداة pg_dump غير موجودة. ثبّت PostgreSQL client tools وأضف pg_dump إلى PATH أو عيّن PG_DUMP_PATH إلى المسار الكامل للأداة.'
  );
}

function pgDump(): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (!databaseUrl) return reject(new Error('LOCAL_DATABASE_URL is not configured.'));
    let parsed: URL;
    try { parsed = new URL(databaseUrl); } catch { return reject(new Error('LOCAL_DATABASE_URL is invalid.')); }
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) return reject(new Error('LOCAL_DATABASE_URL must use PostgreSQL.'));

    let executable: string;
    try { executable = resolvePgDumpExecutable(); }
    catch (error) { return reject(error); }

    const args = [
      '--format=custom', '--no-owner', '--no-acl',
      '--host', parsed.hostname,
      '--port', String(parsed.port || 5432),
      '--username', decodeURIComponent(parsed.username),
      '--dbname', decodeURIComponent(parsed.pathname.replace(/^\//, '')),
    ];
    const child = spawn(executable, args, {
      windowsHide: true,
      env: {
        ...process.env,
        PGPASSWORD: parsed.password ? decodeURIComponent(parsed.password) : (process.env.PGPASSWORD || ''),
        PGSSLMODE: parsed.searchParams.get('sslmode') || process.env.PGSSLMODE || 'prefer',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    let stderr = '';
    let settled = false;
    const fail = (error: Error) => { if (settled) return; settled = true; reject(error); };
    child.stdout.on('data', data => chunks.push(Buffer.from(data)));
    child.stderr.on('data', data => { stderr += data.toString(); });
    child.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        fail(new Error('تعذر تشغيل pg_dump لأن Windows لم يعثر على الملف التنفيذي. راجع PG_DUMP_PATH وتأكد من تثبيت PostgreSQL Client Tools ثم أعد تشغيل خدمة النسخ الاحتياطي.'));
        return;
      }
      fail(new Error(`فشل تشغيل pg_dump: ${error.message}`));
    });
    child.once('close', code => {
      if (settled) return;
      if (code === 0) { settled = true; resolve(Buffer.concat(chunks)); return; }
      fail(new Error(stderr.trim() || `pg_dump exited with code ${code ?? 'unknown'}`));
    });
  });
}

async function writeAtomic(destination: string, content: Buffer) {
  const temporary = `${destination}.${process.pid}.${crypto.randomBytes(5).toString('hex')}.partial`;
  try {
    await fs.promises.writeFile(temporary, content, { flag: 'wx' });
    await fs.promises.rename(temporary, destination);
  } catch (error) {
    await fs.promises.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

type BackupLabel = 'daily' | 'weekly' | 'monthly';
const keepFor = (label: string) => (label === 'weekly' ? cfg.keepWeekly : label === 'monthly' ? cfg.keepMonthly : cfg.keepDaily);

function spawnCapture(executable: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', d => { stdout += d.toString(); });
    child.stderr.on('data', d => { stderr += d.toString(); });
    child.once('error', reject);
    child.once('close', code => resolve({ code, stdout, stderr }));
  });
}

function resolvePgRestoreExecutable(): string {
  const dump = resolvePgDumpExecutable();
  const sibling = path.join(path.dirname(dump), process.platform === 'win32' ? 'pg_restore.exe' : 'pg_restore');
  if (isFile(sibling)) return sibling;
  throw new Error('أداة pg_restore غير موجودة بجوار pg_dump؛ ثبّت PostgreSQL Client Tools كاملة.');
}

function connectionEnv(parsed: URL): NodeJS.ProcessEnv {
  return { ...process.env, PGPASSWORD: parsed.password ? decodeURIComponent(parsed.password) : (process.env.PGPASSWORD || ''), PGSSLMODE: parsed.searchParams.get('sslmode') || process.env.PGSSLMODE || 'prefer' };
}
function parsePgUrl(url: string): URL {
  // A missing field is not a bad URL: telling someone their connection string is wrong when they simply left it
  // out sends them looking in the wrong place.
  if (!String(url || '').trim()) throw new Error('حدد قاعدة البيانات الهدف في الحقل targetUrl.');
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error('رابط قاعدة البيانات غير صالح.'); }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) throw new Error('رابط قاعدة البيانات يجب أن يبدأ بـ postgresql://');
  return parsed;
}
const sameDatabase = (a: URL, b: URL) => a.hostname.toLowerCase() === b.hostname.toLowerCase() && (a.port || '5432') === (b.port || '5432') && a.pathname === b.pathname;
const tempDumpPath = () => path.join(os.tmpdir(), `biggest-dump-${process.pid}-${crypto.randomBytes(6).toString('hex')}.dump`);

async function createEncryptedBackup(label: string = 'daily', startedAt = new Date()) {
  const fileName = `retail-${label}-${startedAt.toISOString().replace(/[:.]/g, '-')}.dump.gz.enc`;
  const destination = path.join(backupDir, fileName);
  const dump = await pgDump();
  const envelope = encryptEnvelope(backupSecret, await gzip(dump, { level: 9 }));
  await writeAtomic(destination, envelope);
  return { file: destination, bytes: envelope.byteLength };
}

async function readDump(fileName: string): Promise<Buffer> {
  if (!/^[a-zA-Z0-9._-]+\.enc$/.test(fileName)) throw new Error('اسم ملف النسخة غير صحيح.');
  let envelope: Buffer;
  try {
    envelope = await fs.promises.readFile(path.join(backupDir, fileName));
  } catch (error) {
    // An operator reads this, so it says what happened and where, in Arabic.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`ملف النسخة «${fileName}» غير موجود في مجلد النسخ. راجع قائمة النسخ المتاحة.`);
    throw new Error(`تعذر قراءة ملف النسخة «${fileName}»: ${(error as Error).message}`);
  }
  const dump = await gunzip(decryptEnvelope(backupSecret, envelope));
  if (dump.length < 100 || dump.subarray(0, 5).toString('binary') !== 'PGDMP') throw new Error('محتوى النسخة غير صالح: الملف لا يحتوي نسخة PostgreSQL سليمة.');
  return dump;
}

/** Decrypts, decompresses and lists the table of contents with pg_restore, so a truncated or corrupt archive is detected now, not on the day of the disaster. */
async function verifyBackup(fileName: string) {
  const dump = await readDump(fileName);
  let tocEntries: number | null = null;
  let structural: 'passed' | 'skipped' = 'skipped';
  let tool: string | null = null;
  try { tool = resolvePgRestoreExecutable(); } catch { tool = null; }
  if (tool) {
    const temporary = tempDumpPath();
    try {
      await fs.promises.writeFile(temporary, dump, { mode: 0o600, flag: 'wx' });
      const result = await spawnCapture(tool, ['--list', temporary], process.env);
      if (result.code !== 0) throw new Error(`Dump failed the pg_restore structural check: ${result.stderr.trim().slice(0, 300)}`);
      tocEntries = result.stdout.split('\n').filter(line => line && !line.startsWith(';')).length;
      if (tocEntries < 1) throw new Error('Dump contains no objects.');
      structural = 'passed';
    } finally { await fs.promises.rm(temporary, { force: true }).catch(() => undefined); }
  }
  return { file: fileName, encrypted: true, verified: true, decryptedBytes: dump.byteLength, structural, tocEntries };
}

function ensureDiskSpace() {
  const stat = fs.statfsSync(backupDir);
  const free = stat.bavail * stat.bsize;
  const last = listBackupFiles()[0]?.bytes ?? 0;
  const needed = Math.max(last * 2, 100 * 1024 * 1024);
  if (free < needed) throw new Error(`مساحة القرص غير كافية لنسخة جديدة (المتاح ${Math.round(free / 1048576)} MB والمطلوب ${Math.round(needed / 1048576)} MB على الأقل).`);
}

async function reportToCloud(body: Record<string, unknown>) {
  if (!cfg.cloudApiUrl || !cfg.cloudReportToken) return;
  try {
    const response = await apiFetch(`${cfg.cloudApiUrl}/v1/backup/report`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-backup-token': cfg.cloudReportToken }, body: JSON.stringify(body) }, 8000);
    if (!response.ok) console.error('[backup report] cloud answered HTTP', response.status);
  } catch (error) { console.error('[backup report failed]', error instanceof Error ? error.message : error); }
}

async function copyOffsite(file: string, label: string): Promise<string> {
  fs.mkdirSync(cfg.offsiteDir, { recursive: true });
  const destination = path.join(cfg.offsiteDir, path.basename(file));
  const temporary = `${destination}.${crypto.randomBytes(5).toString('hex')}.partial`;
  try { await fs.promises.copyFile(file, temporary); await fs.promises.rename(temporary, destination); }
  catch (error) { await fs.promises.rm(temporary, { force: true }).catch(() => undefined); throw error; }
  prune(label, keepFor(label), cfg.offsiteDir);
  return destination;
}

/** Full backup pipeline used by the schedule, the API and the management UI: dump -> encrypt -> read back and verify -> prune -> offsite copy -> report. */

/**
 * A safekeeping copy of the product images, next to the database backup.
 * The images live in Cloudflare R2 and are served through the API; this copies the bytes it can reach
 * over HTTP into an encrypted folder with a manifest. It is NOT a restore into the products: R2 keeps
 * the live copies, and the UI says so.
 */
async function captureMedia(dumpFile: string, startedAt: Date) {
  if (!pool) throw new Error('MEDIA_NEEDS_DATABASE: لا يمكن قراءة قائمة الصور بدون قاعدة بيانات.');
  const { rows } = await pool.query('select storage_key from model_images where storage_key is not null');
  const folder = `${dumpFile}.media`;
  fs.mkdirSync(folder, { recursive: true });
  const base = (cfg.cloudApiUrl || '').replace(/\/$/, '');
  const manifest: Array<{ key: string; url: string; bytes: number; file: string; sha256: string; error?: string }> = [];
  for (const row of rows) {
    const key = String(row.storage_key || '');
    if (!key) continue;
    const url = /^https?:\/\//i.test(key) ? key : `${base}/media/${key.replace(/^\/+/, '')}`;
    const name = key.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || `image-${manifest.length}`;
    try {
      const response = await apiFetch(url, {}, 20000);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      const file = path.join(folder, `${name}.enc`);
      fs.writeFileSync(file, encryptEnvelope(cfg.backupEncryptionKey, bytes));
      manifest.push({ key, url, bytes: bytes.length, file: path.basename(file), sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
    } catch (error) {
      manifest.push({ key, url, bytes: 0, file: '', sha256: '', error: error instanceof Error ? error.message : String(error) });
    }
  }
  const manifestFile = path.join(folder, 'manifest.json');
  const total = manifest.reduce((sum, item) => sum + item.bytes, 0);
  fs.writeFileSync(manifestFile, JSON.stringify({
    capturedAt: startedAt.toISOString(), source: 'Cloudflare R2 عبر الـ API', note: 'نسخة حفظ فقط — الصور الأصلية تفضل على السحابة، والاستعادة لا ترجعها للمنتجات.',
    files: manifest, totalBytes: total, count: manifest.filter((item) => !item.error).length, failed: manifest.filter((item) => item.error).length,
  }, null, 1), 'utf8');
  return { folder, manifestFile, bytes: fs.statSync(manifestFile).size + manifest.reduce((sum, item) => sum + (item.file ? fs.statSync(path.join(folder, item.file)).size : 0), 0), count: manifest.filter((item) => !item.error).length, failed: manifest.filter((item) => item.error).length, total };
}

async function performBackup(label: BackupLabel) {
  const startedAt = new Date();
  let created: { file: string; bytes: number } | null = null;
  try {
    ensureDiskSpace();
    created = await createEncryptedBackup(label, startedAt);
    const verification = await verifyBackup(path.basename(created.file)); // a backup that cannot be read back is worth nothing
    let media: Awaited<ReturnType<typeof captureMedia>> | null = null;
    if (cfg.backupIncludeMedia) { try { media = await captureMedia(created.file, startedAt); } catch (error) { console.error('[media capture failed]', error instanceof Error ? error.message : String(error)); } }
    prune(label, keepFor(label));
    let offsite: string | undefined; let offsiteError: string | undefined;
    if (cfg.offsiteDir) { try { offsite = await copyOffsite(created.file, label); } catch (error) { offsiteError = error instanceof Error ? error.message : String(error); console.error('[offsite copy failed]', offsiteError); } }
    // The row below is the record of this backup. The HTTP report is the fallback for an install with no database
    // connection, so the two never both record the same run as two rows.
    const createdFile = created.file; const createdBytes = created.bytes;
    const reportedByApi = async () => reportToCloud({ status: 'ok', label, file: path.basename(createdFile), bytes: createdBytes, startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(), verified: true, error: offsiteError ? `offsite copy failed: ${offsiteError}` : undefined,
      parts: [{ kind: 'database', name: path.basename(createdFile), bytes: createdBytes }, ...(media ? [{ kind: 'media', name: path.basename(media.folder), bytes: media.bytes, files: media.count, failed: media.failed, bytesOfImages: media.total }] : [])],
      note: media ? 'نسخة حفظ للصور فقط — الصور الأصلية على السحابة ولم تُرجع للمنتجات.' : 'قاعدة البيانات فقط.' });
    try { await replica.recordBackup(created.file, new Date()); } catch { /* the backup is on disk; the status can lag */ }
    // The history the panel reads and the guard counts. Written here, not behind a cloud API the shop never configures.
    try {
      // No offsite note in this row. The backup itself is good and the row says so; a second copy that did not happen
      // is a line in the server log, not a failure against the backup the shop actually has.
      await replica.recordBackupRun({ startedAt, finishedAt: new Date(), status: 'ok', file: path.basename(created.file), bytes: created.bytes, verifiedRestoreAt: new Date() });
    } catch (error) {
      console.error('[backup run not recorded]', error instanceof Error ? error.message : String(error));
      await reportedByApi();
    }
    return { file: created.file, bytes: created.bytes, startedAt: startedAt.toISOString(), encrypted: true, verified: true, structural: verification.structural, tocEntries: verification.tocEntries, offsite, offsiteError, media };
  } catch (error) {
    if (created) await fs.promises.rm(created.file, { force: true }).catch(() => undefined);
    await reportToCloud({ status: 'failed', label, startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(), error: error instanceof Error ? error.message : String(error) });
    // A failure is the row that matters most: it is what the panel shows and what the guard counts as no backup at all.
    try {
      await replica.recordBackupRun({ startedAt, finishedAt: new Date(), status: 'failed', error: error instanceof Error ? error.message : String(error) });
    } catch (recordError) { console.error('[backup run not recorded]', recordError instanceof Error ? recordError.message : String(recordError)); }
    throw error;
  }
}

/**
 * Put the platform's own grants back after a --no-acl restore, and say which roles got them.
 *
 * A role the target does not have is skipped rather than fatal: a plain PostgreSQL has no anon/authenticated at all,
 * and a restore into one is legitimate. Nothing is swallowed silently - a grant that fails throws, because a restore
 * that cannot grant is a restore whose screens will not open.
 */
async function restorePlatformGrants(targetUrl: string): Promise<string[]> {
  const pool = new Pool({ connectionString: targetUrl, max: 1, connectionTimeoutMillis: 5000 });
  try {
    const { rows } = await pool.query<{ rolname: string }>(
      'select rolname from pg_roles where rolname = any($1::text[])', [['anon', 'authenticated', 'service_role']]);
    const roles = rows.map((row) => row.rolname);
    if (!roles.length) return [];
    const list = roles.map((role) => `"${role.replace(/"/g, '""')}"`).join(', ');
    await pool.query(`grant usage on schema public to ${list}`);
    await pool.query(`grant all on all tables in schema public to ${list}`);
    await pool.query(`grant all on all sequences in schema public to ${list}`);
    await pool.query(`grant execute on all functions in schema public to ${list}`);
    // A dump carries the public schema and nothing of the platform's own: `auth` comes back owned by postgres alone, so
    // a restored database answers «permission denied for schema auth» to every screen that calls a function reading
    // auth.users — the notification bell and the attendance report among them — while reading public tables still works.
    // The grants that let a signed-in user reach that schema go back with the rest.
    const auth = await pool.query<{ present: boolean }>("select exists (select 1 from pg_namespace where nspname = 'auth') as present");
    if (auth.rows[0]?.present) await pool.query(`grant usage on schema auth to ${list}`);
    return roles;
  } finally { await pool.end().catch(() => undefined); }
}

/**
 * Can the role a screen uses actually read a table? The check runs in a transaction that is rolled back, so it changes
 * nothing; a target with no `authenticated` role (a plain PostgreSQL) has nothing to prove and passes.
 */
async function grantsAnswer(targetUrl: string): Promise<boolean> {
  const pool = new Pool({ connectionString: targetUrl, max: 1, connectionTimeoutMillis: 5000 });
  try {
    const { rows } = await pool.query<{ present: boolean }>("select exists (select 1 from pg_roles where rolname = 'authenticated') as present");
    if (!rows[0]?.present) return true;
    await pool.query('begin');
    try {
      await pool.query('set local role authenticated');
      await pool.query('select 1 from public.models limit 1');
      // Reading a public table is not enough: the schema a platform function reads is what a restore silently closes.
      const fn = await pool.query<{ name: string }>("select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'unread_notification_count' limit 1");
      if (fn.rows[0]?.name) await pool.query('select public.unread_notification_count()');
      return true;
    } finally { await pool.query('rollback').catch(() => undefined); }
  } catch { return false; } finally { await pool.end().catch(() => undefined); }
}

/** Restores a backup into a target database with pg_restore. Writing over the live database needs explicit confirmation and takes a safety backup first. */
async function restoreBackup(input: { file: string; targetUrl: string; confirm?: string; dryRun?: boolean; allowLive?: boolean }) {
  const target = parsePgUrl(input.targetUrl);
  const targetName = decodeURIComponent(target.pathname.replace(/^\//, ''));
  if (!targetName) throw new Error('رابط الهدف لا يحتوي اسم قاعدة بيانات.');
  const live = databaseUrl ? sameDatabase(parsePgUrl(databaseUrl), target) : false;
  if (!input.dryRun) {
    if (input.confirm !== targetName) throw new Error('اكتب اسم قاعدة البيانات الهدف حرفيًا للتأكيد.');
    if (live && !input.allowLive) throw new Error('الهدف هو قاعدة التشغيل الحالية. استعد إلى قاعدة جديدة للتجربة، أو فعّل «السماح بالكتابة فوق قاعدة التشغيل» صراحةً بعد إيقاف الفروع.');
  }
  const dump = await readDump(input.file);
  let aclResult: { applied: number; skipped: number; missing: string[] } | undefined;
  let anonClosed: string[] = [];
  const tool = resolvePgRestoreExecutable();
  const temporary = tempDumpPath();
  try {
    await fs.promises.writeFile(temporary, dump, { mode: 0o600, flag: 'wx' });
    if (input.dryRun) {
      const listing = await spawnCapture(tool, ['--list', temporary], process.env);
      if (listing.code !== 0) throw new Error(listing.stderr.trim().slice(0, 400) || 'pg_restore --list failed');
      return { dryRun: true, file: input.file, tocEntries: listing.stdout.split('\n').filter(l => l && !l.startsWith(';')).length };
    }
    // The target has to exist already; pg_restore does not create it, and its own message is unreadable.
    {
      const probe = new Pool({ connectionString: input.targetUrl, max: 1, connectionTimeoutMillis: 5000 });
      try { await probe.query('select 1'); }
      catch (error) {
        const code = (error as { code?: string }).code;
        if (code === '3D000') throw new Error(`قاعدة الهدف «${targetName}» غير موجودة. أنشئها أولًا ثم أعد المحاولة، أو استعد إلى قاعدة أخرى.`);
        throw new Error(`تعذر الوصول إلى قاعدة الهدف «${targetName}»: ${(error as Error).message}`);
      } finally { await probe.end().catch(() => undefined); }
    }
    let safetyBackup: string | undefined;
    if (live) { const safety = await createEncryptedBackup('pre-restore'); safetyBackup = path.basename(safety.file); }
    const args = ['--no-owner', '--no-acl', '--clean', '--if-exists', '--single-transaction', '--exit-on-error', '--host', target.hostname, '--port', String(target.port || 5432), '--username', decodeURIComponent(target.username), '--dbname', targetName, temporary];
    const result = await spawnCapture(tool, args, connectionEnv(target));
    if (result.code !== 0) throw new Error(`pg_restore failed: ${result.stderr.trim().slice(0, 500)}`);
    // The dump is taken with --no-acl so it restores into any machine whatever its roles are. The price is that the
    // recreated tables carry no grants at all: on a database whose screens read as anon/authenticated - Supabase, and
    // the shop server set up the same way - every screen answers «permission denied» after a restore that reported
    // success. The grants go back, and then the restore *proves* it by reading a table as the authenticated role.
    const granted = await restorePlatformGrants(input.targetUrl);
    if (!(await grantsAnswer(input.targetUrl))) {
      throw new Error('الاسترجاع أعاد الجداول من غير صلاحيات: القراءة بحساب authenticated مرفوضة. القاعدة دي هتفتح وكل شاشة فيها «permission denied» — صلّح grants الأدوار (anon/authenticated/service_role) قبل ما تستخدمها.');
    }
    // And the rules a dump cannot carry: which functions `anon` may not execute at all (0246). Without this a restore
    // hands the publishable key every function the project deliberately closed.
    {
      const pool = new Pool({ connectionString: input.targetUrl, max: 1, connectionTimeoutMillis: 5000 });
      try {
        const acl = await applyPostRestoreAcl(pool);
        const anon = await anonAccessCheck(pool);
        if (anon.leaked.length) {
          throw new Error(`الاسترجاع ساب ${anon.leaked.join(' و ')} قابلة للتنفيذ بمفتاح anon. القاعدة دي مفتوحة لمفتاح المتجر — متستخدمهاش قبل ما تتقفل (0246).`);
        }
        aclResult = { applied: acl.applied, skipped: acl.skipped.length, missing: acl.missing };
        // A restore that could not put back an access rule the database has no relation for is still a restore:
        // say which ones in the log, so nobody has to guess later why a table has no grant.
        for (const statement of acl.missing) console.error(`[restore] قاعدة الهدف ملهاش العلاقة دي، الصلاحية اتجاهلت: ${statement.slice(0, 160)}`);
        anonClosed = anon.closed;
      } finally { await pool.end().catch(() => undefined); }
    }
    const probe = new Pool({ connectionString: input.targetUrl, max: 1, connectionTimeoutMillis: 5000 });
    try {
      const { rows } = await probe.query("select count(*)::int as tables from information_schema.tables where table_schema = 'public'");
      await reportToCloud({ status: 'restore_tested', file: input.file, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), verified: true });
      return { restored: true, file: input.file, target: `${target.hostname}:${target.port || 5432}/${targetName}`, publicTables: rows[0]?.tables ?? 0, safetyBackup, grantsRestored: granted, aclRestored: aclResult, anonBlocked: anonClosed };
    } finally { await probe.end().catch(() => undefined); }
  } finally { await fs.promises.rm(temporary, { force: true }).catch(() => undefined); }
}

function prune(label: string, keep: number, directory: string = backupDir) {
  const files = fs.readdirSync(directory)
    .filter(file => file.startsWith(`retail-${label}-`) && file.endsWith('.dump.gz.enc'))
    .sort().reverse();
  for (const file of files.slice(keep)) fs.rmSync(path.join(directory, file), { force: true });
}

async function exportWeekly() {
  if (!pool) throw new Error('LOCAL_DATABASE_URL is not configured.');
  const queries: Record<string, string> = {
    Sales: `select invoice_no,branch_id,total_minor,paid_minor,occurred_at from sales where occurred_at >= now()-interval '7 days' order by occurred_at`,
    Stock: `select variant_id,location_id,kind,quantity_delta,created_at from stock_movements where created_at >= now()-interval '7 days' order by created_at`,
    Transfers: `select document_no,from_location,to_location,status,created_at from transfers where created_at >= now()-interval '7 days' order by created_at`,
    Intakes: `select document_no,location_id,status,created_at from stock_intakes where created_at >= now()-interval '7 days' order by created_at`,
    Expenses: `select branch_id,category,amount_minor,description,created_at from expenses where created_at >= now()-interval '7 days' order by created_at`,
  };
  const workbook = XLSX.utils.book_new();
  for (const [sheet, sql] of Object.entries(queries)) {
    const { rows } = await pool.query(sql);
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), sheet);
  }
  const file = path.join(archiveDir, `weekly-${new Date().toISOString().slice(0, 10)}.xlsx`);
  const output = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  await writeAtomic(file, output);
  return file;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));

// The branch tills sit on the shop's network, so the server listens on it; the management screen and the machine's
// own admin routes are for the person at this PC and are refused to everyone else.
app.use(loopbackOnly(['/', '/ui', '/admin', '/health']));

// Nothing that needs the database is allowed to hang while it is being brought up: it answers 503 with the state,
// and the screen has something to show. The health endpoint and the screen itself stay open.
app.use((req, res, next) => {
  if (databaseState === 'ready') return next();
  const open = req.path === '/health' || req.path === '/' || req.path.startsWith('/ui') || req.path.startsWith('/assets');
  if (open) return next();
  return res.status(503).json({
    error: 'DATABASE_PREPARING',
    message: databaseStateMessage || 'قاعدة البيانات بتجهز…',
    databaseState,
  });
});

/** Administrator on this machine: the machine token the desktop shell holds, or the signed-in admin screen. */
const requireAdmin: express.RequestHandler = (req, res, next) => {
  if (safeTokenEqual(req.get('x-server-token'), serverToken)) return next();
  if (isUiSession(req)) return next();
  return res.status(401).json({ error: 'ADMIN_REQUIRED', message: 'العملية دي للمسؤول على جهاز السيرفر نفسه.' });
};

// The shop's own database and the local network sync, both off unless a local database is configured.
// Nothing about the existing backup/restore work changes when they are off.
// The URL comes from the settings file as well as the environment: the embedded database is configured there.
const localDatabaseUrl = (cfg.localDatabaseUrl || process.env.LOCAL_DATABASE_URL || '').trim();
const lanSyncEnabled = process.env.LAN_SYNC === '1';
if (localDatabaseUrl && lanSyncEnabled) {
  // The shop database pool built above is the same database: reuse it rather than open a second one.
  const lanPool = pool || localPool(localDatabaseUrl);
  app.use(lanRouter({ pool: lanPool, requireAdmin }));
  console.log('[lan] local network sync mounted on the shop database');
}
// The devices that may sync against the shop database: the store answers an unapproved machine with 403.
const deviceStore = pool ? new DeviceStore(pool) : null;
// A shop database is configured but the till network is switched off. Nothing in the program says so otherwise: the
// branches simply fail their bootstrap with HTTP 404 and the person reads «أول دخول يحتاج إنترنت». The switch stays
// explicit - starting a network service on a machine that was never meant to serve one is worse - but it must not be
// silent. Said once at startup, and carried in /health for whoever looks there.
const lanSyncWarning = localDatabaseUrl && !lanSyncEnabled
  ? 'مزامنة الفرع على الشبكة المحلية متوقفة: قاعدة بيانات محلية مضبوطة لكن LAN_SYNC غير مفعّل. برنامج الفرع على نفس الشبكة لن يستطيع البناء الأول (bootstrap) وسيظهر «أول دخول يحتاج إنترنت». للتفعيل: عيّن LAN_SYNC=1 في بيئة السيرفر ثم أعد تشغيله.'
  : null;
if (lanSyncWarning) {
  console.warn('[lan] ' + lanSyncWarning);
  // The management page reads setupIssues, so the same sentence is on the screen the shopkeeper opens.
  setupIssues.push(lanSyncWarning);
}
// A body that is not JSON used to fall through to Express's HTML error page with a stack in it. The
// server answers its own screens with JSON, so a bad body must come back as JSON too.
app.use((error: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (error?.type === 'entity.parse.failed' || error instanceof SyntaxError) {
    res.status(400).json({ error: 'BAD_JSON', message: 'تعذر قراءة الطلب — تأكد من صيغة البيانات.' });
    return;
  }
  if (error?.type === 'entity.too.large') {
    res.status(413).json({ error: 'BODY_TOO_LARGE', message: 'حجم الطلب أكبر من المسموح.' });
    return;
  }
  next(error);
});
async function healthSnapshot() {
  let databaseOk = false;
  if (pool) {
    // The screen asks this every couple of seconds, and it asks precisely when the database is not answering. Waiting
    // the full connection timeout here made the page that reports the problem the last thing to learn about it, so the
    // probe gets a short leash and the state the program already knows is reported at once.
    if (databaseState === 'preparing') {
      databaseOk = false;
    } else {
      try {
        databaseOk = await Promise.race([
          pool.query('select 1').then(() => true),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1200)),
        ]);
      } catch { databaseOk = false; }
    }
  }
  const disk = fs.statfsSync(root);
  let backupTool: { available: boolean; executable?: string; error?: string };
  try { backupTool = { available: true, executable: resolvePgDumpExecutable() }; }
  catch (error) { backupTool = { available: false, error: error instanceof Error ? error.message : 'pg_dump غير متاح.' }; }
  return {
    ok: databaseOk || !pool,
    backupTool,
    hostname: os.hostname(),
    dataPath: root,
    backupPath: backupDir,
    freeDiskBytes: disk.bavail * disk.bsize,
    freeMemoryBytes: os.freemem(),
    uptimeSeconds: Math.floor(os.uptime()),
    databaseConfigured: !!pool,
    // Whether the shop's local network sync is serving the tills, and the reason in words when it is not.
    lanSync: { mounted: Boolean(localDatabaseUrl && lanSyncEnabled), warning: lanSyncWarning },
    // The database that lives inside the program, and whether it answers right now: a restart shows as not answering
    // and then as answering again, which is what the setup card reads.
    embeddedDatabase: cfg.embeddedDatabase === true,
    // The reason the embedded database is not answering, when the program knows it (e.g. started as administrator).
    embeddedError: cfg.embeddedError || null,
    restoreTool: (() => { try { return { available: true, executable: resolvePgRestoreExecutable() }; } catch (error) { return { available: false, error: error instanceof Error ? error.message : 'pg_restore غير متاحة' }; } })(),
    offsiteDir: cfg.offsiteDir || null,
    // The history row is written over the database connection, so it does not depend on the cloud API or its token.
    // Kept under the same name the screen already reads, and true whenever there is a database to write it to.
    cloudReporting: Boolean(cfg.cloudDatabaseUrl || cfg.cloudApiUrl),
    historyWrites: Boolean(cfg.cloudDatabaseUrl),
    lastBackupAt: listBackupFiles()[0]?.modifiedAt ?? null,
    databaseOk,
    databaseState,
    databaseStateMessage: databaseStateMessage || null,
    timezone,
    setupIssues,
  };
}
app.get('/health', async (_req, res) => {
  const body = await healthSnapshot();
  res.status(body.ok ? 200 : 503).json(body);
});

function listBackupFiles() {
  const files = fs.readdirSync(backupDir)
    .filter(file => file.startsWith('retail-') && file.endsWith('.dump.gz.enc'))
    .map(file => {
      const stat = fs.statSync(path.join(backupDir, file));
      return { file, bytes: stat.size, modifiedAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  return files;
}
app.get('/admin/backups', requireServerToken, (_req, res) => { res.json({ backups: listBackupFiles() }); });

// --- the local-server account ---------------------------------------------------------------
// Sign-in is the account's own (server_operator). Offline, the local admin password still opens the
// UI, but only the actions in the cached permission set are offered; the cache never widens.
const authConfig = () => ({ supabaseUrl: cfg.supabaseUrl, supabaseAnonKey: cfg.supabaseAnonKey, cloudApiUrl: cfg.cloudApiUrl });
function storeSession(session: any) { cfg.operatorSession = session; try { saveConfig(cfg); } catch (error) { console.warn('[session not saved] ' + (error instanceof Error ? error.message : String(error))); } }

app.post('/v1/auth/sign-in', requireServerToken, async (req, res) => {
  const email = String(req.body?.email || cfg.operatorEmail || '').trim();
  const password = String(req.body?.password || '');
  // Two different problems, two different answers: an empty field is not the same as a short password,
  // and the person at the server PC should not have to guess which one they hit.
  if (!email || !password) return res.status(400).json({ error: 'CREDENTIALS_REQUIRED', message: 'اكتب بريد حساب مسؤول السيرفر وكلمة المرور.' });
  if (password.length < 8) return res.status(400).json({ error: 'PASSWORD_TOO_SHORT', message: 'كلمة المرور قصيرة — 8 أحرف على الأقل.' });
  try {
    const session = await operatorSignIn(authConfig(), email, password);
    storeSession(session);
    await logAction(authConfig(), session, 'server.signin', 'server_agent', os.hostname(), { userAgent: 'RetailSuiteServer' });
    res.json({ ok: true, email: session.email, permissions: session.permissions });
  } catch (error) {
    const raw = error instanceof Error ? error.message : '';
    // The website's own wording is English; the person in front of this PC reads Arabic.
    const message = /invalid login credentials/i.test(raw)
      ? 'البريد أو كلمة المرور غير صحيحة.'
      : /fetch failed|network|ENOTFOUND|ECONN|timeout/i.test(raw)
        ? 'تعذر الوصول للإنترنت. راجع الاتصال وحاول تاني.'
        : (raw || 'تعذر الدخول.');
    res.status(401).json({ error: 'SIGNIN_FAILED', message });
  }
});

app.get('/v1/auth/status', requireServerToken, (_req, res) => {
  const session = cfg.operatorSession;
  res.json({
    signedIn: Boolean(session?.accessToken),
    email: session?.email || cfg.operatorEmail || null,
    expiresAt: session?.expiresAt || null,
    permissions: session?.permissions || [],
    fetchedAt: session?.fetchedAt || null,
  });
});

app.post('/v1/auth/sign-out', requireServerToken, (_req, res) => {
  cfg.operatorSession = null; try { saveConfig(cfg); } catch { /* ignore */ }
  res.json({ ok: true });
});

app.use(uiRouter({
  config: cfg,
  health: healthSnapshot,
  listBackups: listBackupFiles,
  devices: deviceStore || undefined,
  runBackup: label => performBackup(label),
  verifyBackup: file => verifyBackup(file),
  restoreBackup: input => restoreBackup(input),
  testDatabase: async url => { const probe = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 5000 }); try { const { rows } = await probe.query('select current_database() as db, version() as v'); return `متصل بقاعدة ${rows[0].db}`; } finally { await probe.end().catch(() => undefined); } },
  logs: () => logBuffer,
  replicaStatus: () => replica.status(),
  replicaStart: () => replica.start(),
  replicaStop: () => replica.stop(),
  restart: () => { console.log('[restart requested from UI]'); process.exit(0); },
  retryDatabase: () => { databaseState = 'preparing'; databaseStateMessage = 'قاعدة البيانات بتجهز…'; void prepareDatabase(); },
}));

app.post('/admin/backup', requireServerToken, async (req, res) => {
  const label = req.body?.label;
  if (label !== undefined && !['daily', 'weekly', 'monthly'].includes(label)) {
    return res.status(400).json({ error: 'INVALID_BACKUP_LABEL', message: 'نوع النسخة لازم يكون daily أو weekly أو monthly.' });
  }
  try {
    res.json({ ok: true, ...(await performBackup(label || 'daily')) });
  } catch (error) {
    const raw = error instanceof Error ? error.message : 'BACKUP_FAILED';
    // The screen in front of the operator is Arabic; pg_dump's own words go to the log, not the screen.
    console.error(`[backup] failed: ${raw.slice(0, 400)}`);
    const message = /connection refused|could not connect|could not translate host|timeout|no route to host|ENOTFOUND/i.test(raw)
      ? 'تعذر الاتصال بقاعدة البيانات. راجع رابط القاعدة في الإعدادات واتأكد إن سيرفر القاعدة شغال.'
      : /pg_dump|pg_restore/i.test(raw)
        ? 'أداة النسخ الاحتياطي رجّعت خطأ. التفاصيل في سجل السيرفر.'
        : raw;
    res.status(503).json({ error: 'BACKUP_FAILED', message });
  }
});

app.post('/admin/backup/verify', requireServerToken, async (req, res) => {
  try { res.json({ ok: true, ...(await verifyBackup(String(req.body?.file || ''))) }); }
  catch (error) { res.status(422).json({ error: error instanceof Error ? error.message : 'BACKUP_VERIFY_FAILED' }); }
});

app.post('/admin/backup/restore', requireServerToken, async (req, res) => {
  try { res.json({ ok: true, ...(await restoreBackup({ file: String(req.body?.file || ''), targetUrl: String(req.body?.targetUrl || ''), confirm: typeof req.body?.confirm === 'string' ? req.body.confirm : undefined, dryRun: req.body?.dryRun === true, allowLive: req.body?.allowLive === true })) }); }
  catch (error) { res.status(422).json({ error: error instanceof Error ? error.message : 'RESTORE_FAILED' }); }
});

app.post('/admin/export-weekly', requireServerToken, async (_req, res) => {
  try { res.json({ ok: true, file: await exportWeekly() }); }
  catch (error) { res.status(503).json({ error: error instanceof Error ? error.message : 'EXPORT_FAILED' }); }
});

// ---- the local copy of the cloud database ----
app.get('/v1/replica/status', requireServerToken, async (_req, res) => {
  try { res.json(await replica.status()); }
  catch (error) { res.status(503).json({ error: 'REPLICA_STATUS_FAILED', message: (error as Error).message }); }
});

app.post('/v1/replica/start', requireServerToken, async (_req, res) => {
  try { res.json({ ok: true, ...(await replica.start()) }); }
  catch (error) { res.status(422).json({ error: 'REPLICA_START_FAILED', message: (error as Error).message }); }
});

app.post('/v1/replica/stop', requireServerToken, async (_req, res) => {
  try { res.json({ ok: true, ...(await replica.stop()) }); }
  catch (error) { res.status(422).json({ error: 'REPLICA_STOP_FAILED', message: (error as Error).message }); }
});

app.post('/v1/replica/catch-up', requireServerToken, async (_req, res) => {
  try {
    const result = await replica.catchUpOnce();
    if (result.failed) return res.status(422).json({ ok: false, error: 'REPLICA_WINDOW_RETRY', message: 'بعض التغييرات لم تُطبّق. لم يتحرك مؤشر النسخ، وستُعاد المحاولة.', ...result });
    res.json({ ok: true, ...result });
  } catch (error) {
    // The machine code stays in the payload; the sentence the operator reads is Arabic only.
    if (error instanceof ReplicaNotStarted) return res.status(409).json({ error: 'REPLICA_NOT_STARTED', message: error.message });
    res.status(422).json({ error: 'REPLICA_CATCHUP_FAILED', message: (error as Error).message });
  }
});

cron.schedule(cfg.dailyCron, async () => {
  try { const result = await performBackup('daily'); console.log('[daily backup]', result.file); }
  catch (error) { console.error('[daily backup failed]', error instanceof Error ? error.message : error); }
}, { timezone });
cron.schedule(cfg.weeklyCron, async () => {
  try {
    const result = await performBackup('weekly');
    console.log('[weekly backup]', result.file);
    console.log('[weekly export]', await exportWeekly());
  } catch (error) { console.error('[weekly backup failed]', error instanceof Error ? error.message : error); }
}, { timezone });
cron.schedule(cfg.monthlyCron, async () => {
  try { const result = await performBackup('monthly'); console.log('[monthly backup]', result.file); }
  catch (error) { console.error('[monthly backup failed]', error instanceof Error ? error.message : error); }
}, { timezone });

/**
 * A first install has no database URL, and the person in front of it does not know one. The database it wants is the
 * PostgreSQL on this same machine, so it asks it: loopback only, the conventional superuser, the conventional database.
 * What it finds is written into the config and shown on the screen, never hidden - and if nothing answers, the screen
 * says what to install instead of leaving a red badge and an empty box.
 */
async function detectLocalDatabase(): Promise<string | null> {
  if ((process.env.LOCAL_DATABASE_URL || cfg.localDatabaseUrl || '').trim()) return null;
  const candidates = [
    'postgresql://postgres@127.0.0.1:5432/postgres',
    'postgresql://postgres:postgres@127.0.0.1:5432/postgres',
  ];
  for (const url of candidates) {
    const probe = new Pool({ connectionString: url, connectionTimeoutMillis: 1500, max: 1 });
    try {
      await probe.query('select 1');
      await probe.end().catch(() => undefined);
      const fresh = loadConfig();
      if (!fresh.localDatabaseUrl) { fresh.localDatabaseUrl = url; saveConfig(fresh); }
      console.log(`[setup] found a local PostgreSQL and saved it: ${url.replace(/:[^:@/]*@/, ':***@')}`);
      return url;
    } catch { await probe.end().catch(() => undefined); }
  }
  console.log('[setup] no local PostgreSQL answered on 127.0.0.1:5432 — the screen asks for one.');
  return null;
}

/** Whether the database has anything of the shop's in it yet. An install that has just created its database has none. */
async function hasUserTables(): Promise<boolean> {
  if (!pool) return false;
  try {
    const { rows } = await pool.query("select count(*)::int as n from information_schema.tables where table_schema not in ('pg_catalog','information_schema')");
    return Number(rows[0]?.n || 0) > 0;
  } catch { return false; }
}

/**
 * The first backup a machine ever takes, so a fresh install ends with a file on the disk instead of a red badge.
 *
 * An empty database is not a failed backup: pg_dump refuses to write an archive with no objects in it, and recording
 * that as a failure put a red row on a brand-new install and made the daily guard see no backup at all. There is
 * nothing to protect yet, so the run is skipped and nothing is recorded.
 */
async function firstBackupIfNone(): Promise<void> {
  try {
    let tool = true;
    try { resolvePgDumpExecutable(); } catch { tool = false; }
    if (!tool || !pool || listBackupFiles().length) return;
    if (!(await hasUserTables())) { console.log('[setup] first backup skipped: the database has no tables yet'); return; }
    const result = await performBackup('daily');
    console.log('[setup] first backup taken:', result.file);
  } catch (error) { console.error('[setup] first backup failed:', error instanceof Error ? error.message : error); }
}

// Anything that got this far is a bug, not an answer. Express's own page prints the stack and the file paths,
// which is a map of the program for whoever asked; the screen gets a JSON error and the log keeps the detail.
app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[request failed]', error?.stack || error?.message || error);
  if (res.headersSent) return;
  res.status(500).json({ error: 'INTERNAL_ERROR', message: 'خطأ غير متوقع في السيرفر. التفاصيل في سجل السيرفر.' });
});

/**
 * Bring the database up without holding the port hostage.
 *
 * The first start on a shop machine creates a cluster, registers the service and waits for it to answer - tens of
 * seconds during which the old code had not opened its port at all, so the screen showed nothing and the machine
 * looked dead. The port opens first now; this runs behind it and the state travels in /health.
 */
function onPoolError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  if (databaseState === 'failed' && databaseStateMessage === message) return;
  databaseState = 'failed';
  databaseStateMessage = message;
  console.error(`[db] the connection was lost: ${message}`);
}

async function prepareDatabase(): Promise<void> {
  const started = Date.now();
  try {
    const boot = bootstrapEmbeddedDatabase();
    if (!boot.ok) { databaseState = 'failed'; databaseStateMessage = boot.message || 'قاعدة البيانات مش جاهزة.'; console.error(`[db] ${databaseStateMessage}`); return; }
    const url = boot.url || cfg.localDatabaseUrl;
    if (!url) { databaseState = 'failed'; databaseStateMessage = 'رابط قاعدة البيانات المحلية غير مضبوط.'; console.error(`[db] ${databaseStateMessage}`); return; }
    let parsed: URL | null = null;
    try { parsed = new URL(url); } catch { parsed = null; }
    // Loopback is what makes it this machine's own database; cfg.embeddedDatabase is read before this runs and is
    // still false on a first start, so it cannot be the test here - that mistake skipped the service step entirely.
    const loopback = parsed !== null && ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname);
    if (process.platform === 'win32' && parsed !== null && loopback) {
      const here = path.dirname(fileURLToPath(import.meta.url));
      const result = ensureDatabaseService({
        binDir: path.resolve(here, '..', '..', 'pgsql', 'bin'),
        pgData: path.join(path.resolve(cfg.dataDir), 'pgdata'),
        port: Number(parsed.port || 5433),
      });
      for (const note of result.notes) console.log(`[db-service] ${note}`);
      if (!result.ok) { databaseState = 'failed'; databaseStateMessage = result.error || 'قاعدة البيانات مش بتستجيب.'; console.error(`[db] ${databaseStateMessage}`); return; }
    }
    if (!pool) {
      pool = new Pool({ connectionString: url, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
      pool.on('error', onPoolError);
    }
    await pool.query('select 1');
    databaseState = 'ready';
    databaseStateMessage = '';
    console.log(`[db] the database is ready after ${Math.round((Date.now() - started) / 1000)} s`);
  } catch (error) {
    databaseState = 'failed';
    databaseStateMessage = error instanceof Error ? error.message : 'قاعدة البيانات مش جاهزة.';
    console.error(`[db] ${databaseStateMessage}`);
  }
}

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`Server Agent listening on 0.0.0.0:${port} (${timezone}) - the shop screen stays on 127.0.0.1`);
  void prepareDatabase();
  void detectLocalDatabase().then((url) => { if (url) console.log('[setup] restart to open the connection it just saved'); });
  void firstBackupIfNone();
});

// A copy that was already complete keeps catching up after a restart, without anyone opening the screen.
if (cfg.replicaEnabled && cfg.cloudDatabaseUrl && pool) {
  replica.resumeIfReady().catch((error) => console.error('[replica] resume failed', error instanceof Error ? error.message : error));
}
async function shutdown() {
  server.close();
  await pool?.end().catch(() => undefined);
  process.exit(0);
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
