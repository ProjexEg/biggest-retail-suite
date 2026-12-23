import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

/**
 * Server Agent settings. Precedence: server-config.json (edited from the built-in UI) > .env / environment > defaults.
 * The file lives in a per-machine config folder that is NOT inside the program folder, so upgrades never overwrite it.
 */
export type ServerConfig = {
  dataDir: string;
  backupDir: string;
  port: number;
  timezone: string;
  localDatabaseUrl: string;
  /**
   * True when the program started and supervises the PostgreSQL that ships inside it. Set by the desktop shell, never
   * by hand; the screen uses it to say «القاعدة اللي جوه البرنامج» instead of asking him to install one.
   */
  embeddedDatabase: boolean;
  /** Why the embedded database is not running, in the words the screen shows - set by the program, never by hand. */
  embeddedError?: string;
  /**
   * The superuser password of the database this machine carries, generated once when the cluster is created. It is
   * never shown and never asked for; it exists so the local server can connect to its own database.
   */
  embeddedDbPassword?: string;
  /** The cloud database this machine keeps a full local copy of (Supabase's own Postgres connection). */
  cloudDatabaseUrl: string;
  /** Full copy + continuous catch-up, on by default once a cloud database is configured. */
  replicaEnabled: boolean;
  /** How often the catch-up pass runs, in seconds. */
  replicaIntervalSeconds: number;
  pgDumpPath: string;
  backupEncryptionKey: string;
  apiToken: string;
  /** optional second copy of every backup (external drive / synced folder) */
  offsiteDir: string;
  /** cloud API that records backup results in backup_runs so admins are alerted when a backup fails or stops */
  cloudApiUrl: string;
  cloudReportToken: string;
  /** sign-in for the local-server account (server_operator); the password is never stored */
  supabaseUrl: string;
  supabaseAnonKey: string;
  operatorEmail: string;
  /** access/refresh token and the last known permission set, so an offline PC keeps its bounds */
  operatorSession: { accessToken: string; refreshToken: string; userId: string; email: string; expiresAt: number; permissions: string[]; fetchedAt: string } | null;
  /** What the backup carries: the database only, or the database plus a safekeeping copy of the product images. */
  backupIncludeMedia: boolean;
  keepDaily: number;
  keepWeekly: number;
  keepMonthly: number;
  dailyCron: string;
  weeklyCron: string;
  monthlyCron: string;
  adminPasswordHash: string;
};

export function configDirectory(): string {
  if (process.env.SERVER_CONFIG_DIR) return path.resolve(process.env.SERVER_CONFIG_DIR);
  if (process.platform === 'win32') return path.join(process.env.PROGRAMDATA || path.join(os.homedir(), 'AppData', 'Local'), 'BIGGEST', 'server-agent');
  return path.join(os.homedir(), '.biggest-server-agent');
}
export const configFile = () => path.join(configDirectory(), 'server-config.json');

/**
 * The config file holds the backup key, the API token, the cloud report token and the operator's refresh token.
 * On this disk that is one file every local account could read, which is the same as publishing the backup key:
 * the encrypted backups sit on the same machine. So the file is owner-only, with the ACL spelled out on Windows
 * (mode bits are advisory there) using SIDs, which read the same in any language.
 *
 * The folder is deliberately NOT locked down. It holds the database's data folder as well as this file, and a
 * folder whose inherited permissions have been removed is a folder only its owner can enter: the server, started by
 * the machine's boot task as SYSTEM, could not create its own data folder inside it and exited with EPERM before it
 * served anything. The secret is in the file; protecting the file is what protects the secret.
 */
export function protectSecrets(): void {
  const file = configFile();
  try { fs.chmodSync(file, 0o600); } catch { /* a file on a share may refuse; the ACL below is the guard there */ }
  if (process.platform === 'win32') restrictToOwnerWindows(file);
}

/**
 * The current account for icacls, as its SID.
 *
 * A name built from USERNAME and USERDOMAIN is only right when both variables describe the token that is actually
 * running. They do not always: a program started by another process, a service, or a scheduled task can carry a
 * different identity from the environment it inherited, and the ACE then protects the folder from the very account
 * that has to use it - the server could not create its own log or read its own data folder. The token's own SID
 * cannot be wrong.
 */
function windowsAccount(): string {
  try {
    const out = spawnSync('whoami', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
    const sid = /"(S-1-[\d-]+)"/.exec(String(out.stdout || ''));
    if (sid) return `*${sid[1]}`;
  } catch { /* fall back to the environment */ }
  const user = (process.env.USERNAME || '').trim();
  if (!user) return '';
  const domain = (process.env.USERDOMAIN || '').trim();
  return domain ? `${domain}\\${user}` : user;
}

/** Owner, SYSTEM and Administrators only; inherited permissions (Users, Everyone) are removed. */
function restrictToOwnerWindows(target: string): void {
  const account = windowsAccount();
  const grants = [account ? `${account}:F` : '', '*S-1-5-18:F', '*S-1-5-32-544:F'].filter(Boolean);
  if (!grants.length) return;
  try {
    // Grants first, inheritance second, in that order and in separate calls. One call with both can leave a folder
    // whose inherited permissions are gone and whose explicit ones never landed: nobody but the owner can enter it,
    // and the server - started by the boot task as SYSTEM - cannot create its own data folder inside. Each explicit
    // grant survives the inheritance removal that follows it.
    spawnSync('icacls', [target, ...grants.flatMap((grant) => ['/grant:r', grant])], { windowsHide: true, stdio: 'ignore' });
    spawnSync('icacls', [target, '/inheritance:r'], { windowsHide: true, stdio: 'ignore' });
  } catch { /* icacls missing or the volume refuses ACLs: the mode bits above are what is left */ }
}

/** The settings file could not be read, or is missing something the program must never invent. */
export class ConfigError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; this.name = 'ConfigError'; }
}

function defaults(): ServerConfig {
  const dataDir = path.resolve(process.env.SERVER_DATA_DIR || path.join(configDirectory(), 'data'));
  return {
    dataDir,
    // Not under the data folder: a backup beside the database it protects dies with it. On Windows the offer is a
    // folder the person owns and can see; the program asks once on first start and this is only what it falls back to.
    backupDir: path.resolve(process.env.SERVER_BACKUP_DIR || (process.platform === 'win32' ? path.join(os.homedir(), 'Documents', 'BIGGEST-Backups') : path.join(dataDir, 'backups'))),
    port: Number(process.env.SERVER_AGENT_PORT || 4399),
    timezone: process.env.SERVER_TIMEZONE || 'Africa/Cairo',
    localDatabaseUrl: process.env.LOCAL_DATABASE_URL || '',
    embeddedDatabase: process.env.EMBEDDED_DATABASE === '1',
    cloudDatabaseUrl: process.env.CLOUD_DATABASE_URL || '',
    replicaEnabled: process.env.REPLICA_ENABLED !== '0',
    replicaIntervalSeconds: Number(process.env.REPLICA_INTERVAL_SECONDS || 15),
    pgDumpPath: (process.env.PG_DUMP_PATH || '').trim().replace(/^(["'])(.*)\1$/, '$2'),
    backupEncryptionKey: process.env.BACKUP_ENCRYPTION_KEY || '',
    apiToken: process.env.SERVER_API_TOKEN || '',
    offsiteDir: process.env.SERVER_OFFSITE_DIR ? path.resolve(process.env.SERVER_OFFSITE_DIR) : '',
    cloudApiUrl: (process.env.CLOUD_API_URL || '').replace(/\/$/, ''),
    cloudReportToken: process.env.BACKUP_REPORT_TOKEN || '',
    supabaseUrl: (process.env.SUPABASE_URL || '').replace(/\/$/, ''),
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
    operatorEmail: process.env.SERVER_OPERATOR_EMAIL || '',
    operatorSession: null,
    backupIncludeMedia: process.env.BACKUP_INCLUDE_MEDIA === '1',
    keepDaily: 7, keepWeekly: 4, keepMonthly: 12,
    dailyCron: '15 2 * * *', weeklyCron: '10 3 * * 0', monthlyCron: '20 4 1 * *',
    adminPasswordHash: '',
  };
}

/** The file as it is on disk: absent (a first start), or the stored settings. A file that cannot be read is an error. */
function readStoredConfig(): { present: boolean; stored: Partial<ServerConfig> } {
  let raw: string;
  try {
    raw = fs.readFileSync(configFile(), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { present: false, stored: {} };
    throw new ConfigError('CONFIG_UNREADABLE', `تعذر قراءة ملف إعدادات السيرفر «${configFile()}»: ${(error as Error).message}`);
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return { present: true, stored: parsed as Partial<ServerConfig> };
  } catch {
    // Not "no settings": a file that exists and does not parse is a file whose backup key is still in there.
    // Carrying on with defaults would make this program generate a fresh key and leave every backup on this
    // machine unreadable, so it stops here and says which file and what to do.
    throw new ConfigError('CONFIG_CORRUPT',
      `ملف إعدادات السيرفر «${configFile()}» تالف ولا يمكن قراءته. لا تحذفه: بداخله مفتاح تشفير النسخ، ولو اتولّد مفتاح جديد كل النسخ القديمة مش هتتفتح. ` +
      'رجّع نسخة من الملف، أو اكتب مفتاح النسخ في متغير البيئة BACKUP_ENCRYPTION_KEY قبل التشغيل.');
  }
}

export function loadConfig(): ServerConfig {
  const base = defaults();
  const { present, stored } = readStoredConfig();
  const merged = { ...base, ...Object.fromEntries(Object.entries(stored).filter(([, v]) => v !== undefined && v !== null)) } as ServerConfig;
  // Two secrets the server can make for itself, and should: a machine that ships with an empty API token and an empty
  // backup key cannot take a backup at all, and asking a shopkeeper to invent 64 random characters is how a first
  // install ends up with no backups for a week. They are written once, kept in the config file (owner-only on the
  // server's own disk), and never regenerated while they exist.
  let generated = false;
  if (!merged.apiToken || merged.apiToken.length < 32) { merged.apiToken = randomSecret(); generated = true; }
  const storedKey = typeof stored.backupEncryptionKey === 'string' ? stored.backupEncryptionKey : '';
  if (!merged.backupEncryptionKey || merged.backupEncryptionKey.length < 32) {
    // A first start has no file and nothing to protect yet, so the key is made here. A file that exists but lost
    // its key is a different thing: backups on this disk were written with a key that is now missing, and quietly
    // replacing it makes every one of them unreadable. That one stops and asks.
    if (!present) {
      merged.backupEncryptionKey = randomSecret();
      generated = true;
    } else {
      throw new ConfigError('BACKUP_KEY_MISSING',
        `ملف الإعدادات «${configFile()}» موجود لكن مفتاح تشفير النسخ مش موجود فيه أو أقصر من 32 حرفًا. ` +
        'مينفعش يتولّد مفتاح جديد بدلًا منه: النسخ القديمة على الجهاز اتكتبت بالمفتاح القديم ومش هتتفتح بغيره. ' +
        'رجّع المفتاح في الملف (هو في ملف «BIGGEST-backup-key-*.txt» اللي اتصدّر وقت التثبيت)، أو اكتبه في متغير البيئة BACKUP_ENCRYPTION_KEY.');
    }
  } else if (present && storedKey.length < 32) {
    // The key came from the environment while the file had none: write it into the file, so the next start does
    // not depend on a variable somebody has to remember.
    generated = true;
  }
  if (generated) { try { saveConfig(merged); } catch { /* a read-only config folder is reported on the screen, not here */ } }
  else if (present) protectSecrets();
  return merged;
}

export function saveConfig(config: ServerConfig): void {
  fs.mkdirSync(configDirectory(), { recursive: true });
  const tmp = `${configFile()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, configFile());
  protectSecrets();
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${crypto.scryptSync(password, salt, 32).toString('hex')}`;
}
export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

const CRON = /^(\S+\s+){4}\S+$/;
/** Validates and normalises an edited configuration. Throws a Arabic message for the first problem. */
export function validateConfig(input: Record<string, unknown>, current: ServerConfig): ServerConfig {
  const text = (key: keyof ServerConfig, max = 500) => { const v = input[key]; return typeof v === 'string' ? v.trim().slice(0, max) : String(current[key] ?? ''); };
  const int = (key: keyof ServerConfig, min: number, max: number, label: string) => { const n = Number(input[key] ?? current[key]); if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label} يجب أن يكون رقمًا صحيحًا بين ${min} و${max}.`); return n; };
  const next: ServerConfig = { ...current };
  next.dataDir = path.resolve(text('dataDir') || current.dataDir);
  next.backupDir = path.resolve(text('backupDir') || path.join(next.dataDir, 'backups'));
  next.port = int('port', 1024, 65535, 'المنفذ');
  next.timezone = text('timezone', 80) || 'Africa/Cairo';
  try { new Intl.DateTimeFormat('en', { timeZone: next.timezone }); } catch { throw new Error('المنطقة الزمنية غير صحيحة (مثال: Africa/Cairo).'); }
  next.localDatabaseUrl = text('localDatabaseUrl', 1000);
  if (next.localDatabaseUrl && !/^postgres(ql)?:\/\//i.test(next.localDatabaseUrl)) throw new Error('رابط قاعدة البيانات يجب أن يبدأ بـ postgresql://');
  next.cloudDatabaseUrl = text('cloudDatabaseUrl', 1000);
  if (next.cloudDatabaseUrl && !/^postgres(ql)?:\/\//i.test(next.cloudDatabaseUrl)) throw new Error('رابط قاعدة البيانات السحابية يجب أن يبدأ بـ postgresql://');
  if (next.cloudDatabaseUrl && next.localDatabaseUrl && next.cloudDatabaseUrl === next.localDatabaseUrl) throw new Error('رابط القاعدة السحابية لا يمكن أن يكون نفسه رابط القاعدة المحلية.');
  next.replicaEnabled = input.replicaEnabled === undefined ? current.replicaEnabled : input.replicaEnabled === true || input.replicaEnabled === 'true' || input.replicaEnabled === '1';
  next.replicaIntervalSeconds = int('replicaIntervalSeconds', 5, 3600, 'الفاصل بين مزامنات النسخة المحلية (بالثواني)');
  next.pgDumpPath = text('pgDumpPath', 1000);
  next.keepDaily = int('keepDaily', 1, 365, 'عدد النسخ اليومية');
  next.keepWeekly = int('keepWeekly', 1, 104, 'عدد النسخ الأسبوعية');
  next.keepMonthly = int('keepMonthly', 1, 120, 'عدد النسخ الشهرية');
  for (const key of ['dailyCron', 'weeklyCron', 'monthlyCron'] as const) { next[key] = text(key, 60) || current[key]; if (!CRON.test(next[key])) throw new Error('صيغة جدول التشغيل غير صحيحة (5 حقول مثل 15 2 * * *).'); }
  // Secrets: an empty value keeps the stored one; a non-empty value replaces it.
  const key = typeof input.backupEncryptionKey === 'string' ? input.backupEncryptionKey.trim() : '';
  if (key) { if (key.length < 32) throw new Error('مفتاح تشفير النسخ يجب ألا يقل عن 32 حرفًا.'); next.backupEncryptionKey = key; }
  const offsite = text('offsiteDir');
  next.offsiteDir = offsite ? path.resolve(offsite) : '';
  if (next.offsiteDir && path.resolve(next.offsiteDir) === path.resolve(next.backupDir)) throw new Error('مكان النسخة الخارجية يجب أن يختلف عن مكان النسخ الأساسي.');
  next.cloudApiUrl = text('cloudApiUrl', 300).replace(/\/$/, '');
  if (next.cloudApiUrl && !/^https?:\/\//i.test(next.cloudApiUrl)) throw new Error('رابط الـ API السحابي يجب أن يبدأ بـ https://');
  const report = typeof input.cloudReportToken === 'string' ? input.cloudReportToken.trim() : '';
  if (report) { if (report.length < 32) throw new Error('رمز إبلاغ السحابة يجب ألا يقل عن 32 حرفًا.'); next.cloudReportToken = report; }
  const token = typeof input.apiToken === 'string' ? input.apiToken.trim() : '';
  if (token) { if (token.length < 32) throw new Error('رمز الـ API يجب ألا يقل عن 32 حرفًا.'); next.apiToken = token; }
  return next;
}

export const randomSecret = () => crypto.randomBytes(32).toString('hex');
