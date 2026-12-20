// Branch program settings stored on the cashier PC (not inside the install folder, so updates never erase them).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// Shipped with the installer: the same API and the same Supabase project the website uses.
let shipped = {};
try { shipped = JSON.parse(fs.readFileSync(path.join(__dirname, 'cloud.config.json'), 'utf8')); } catch { shipped = {}; }

function settingsDir(app) {
  return path.join(process.env.ProgramData || app.getPath('userData'), 'BIGGEST', 'Branch');
}
function settingsFile(app) { return path.join(settingsDir(app), 'branch-settings.json'); }

function defaults(app) {
  return {
    dataDir: process.env.BRANCH_DATA_DIR || path.join(process.env.ProgramData || app.getPath('userData'), 'RetailSuite', 'Branch'),
    backupDir: process.env.BRANCH_BACKUP_DIR || '',
    // Off by default: the data folder only becomes editable once an admin turns it on for this PC.
    allowDataDirChange: process.env.BRANCH_ALLOW_DATA_DIR_CHANGE === '1',
    // Same idea for export/import: hidden until an admin turns it on for this PC.
    allowBackupTools: process.env.BRANCH_ALLOW_BACKUP_TOOLS === '1',
    port: Number(process.env.BRANCH_PORT || 4317),
    cloudApiUrl: process.env.CLOUD_API_URL || shipped.apiUrl || '',
    supabaseUrl: process.env.BRANCH_SUPABASE_URL || shipped.supabaseUrl || '',
    supabaseAnonKey: process.env.BRANCH_SUPABASE_ANON_KEY || shipped.supabaseAnonKey || '',
    branchId: process.env.BRANCH_ID || '',
    locationId: process.env.BRANCH_LOCATION_ID || '',
    deviceId: process.env.BRANCH_DEVICE_ID || '',
    deviceToken: process.env.BRANCH_DEVICE_TOKEN || '',
    backupKey: process.env.BRANCH_BACKUP_ENCRYPTION_KEY || '',
    localToken: process.env.BRANCH_LOCAL_TOKEN || '',
    printerTransport: process.env.BRANCH_PRINTER_TRANSPORT || '',
    printerQueue: process.env.BRANCH_PRINTER_QUEUE || '',
    printerHost: process.env.BRANCH_PRINTER_HOST || '',
    printerPort: Number(process.env.BRANCH_PRINTER_PORT || 9100),
    printerWidth: Number(process.env.BRANCH_PRINTER_WIDTH || 576),
    printerCut: process.env.BRANCH_PRINTER_CUT !== '0',
    printerDrawer: process.env.BRANCH_PRINTER_DRAWER === '1',
    labelPrinter: process.env.BRANCH_LABEL_PRINTER || '',
    adminPinHash: '',
  };
}

function load(app) {
  let stored = {};
  try { stored = JSON.parse(fs.readFileSync(settingsFile(app), 'utf8')); } catch { /* first run */ }
  const merged = { ...defaults(app), ...Object.fromEntries(Object.entries(stored).filter(([, v]) => v !== undefined && v !== null)) };
  if (!merged.localToken || merged.localToken.length < 32) { merged.localToken = crypto.randomBytes(32).toString('hex'); save(app, merged); }
  return merged;
}

function save(app, settings) {
  fs.mkdirSync(settingsDir(app), { recursive: true });
  const tmp = settingsFile(app) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, settingsFile(app));
}

function hashPin(pin) { const salt = crypto.randomBytes(16); return `scrypt$${salt.toString('hex')}$${crypto.scryptSync(pin, salt, 32).toString('hex')}`; }
function verifyPin(pin, stored) {
  const [scheme, saltHex, hashHex] = String(stored || '').split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  return crypto.timingSafeEqual(crypto.scryptSync(String(pin), Buffer.from(saltHex, 'hex'), expected.length), expected);
}

/** Validates an edited settings object and returns the new full settings. Throws Arabic messages. */
function validate(input, current) {
  const str = (k, max = 600) => (typeof input[k] === 'string' ? input[k].trim().slice(0, max) : current[k] || '');
  const next = { ...current };
  next.allowBackupTools = input.allowBackupTools === undefined
    ? current.allowBackupTools === true
    : (input.allowBackupTools === true || input.allowBackupTools === 'on');
  next.allowDataDirChange = input.allowDataDirChange === undefined
    ? current.allowDataDirChange === true
    : (input.allowDataDirChange === true || input.allowDataDirChange === 'on');
  // A folder change only counts while an admin has allowed it; otherwise the saved folder stays.
  const requestedDataDir = path.resolve(str('dataDir') || current.dataDir);
  next.dataDir = next.allowDataDirChange ? requestedDataDir : current.dataDir;
  next.backupDir = str('backupDir') ? path.resolve(str('backupDir')) : '';
  const port = Number(input.port ?? current.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('المنفذ يجب أن يكون بين 1024 و65535.');
  next.port = port;
  next.printerTransport = str('printerTransport', 20).toLowerCase();
  if (next.printerTransport && ['windows','network','file'].indexOf(next.printerTransport) === -1) throw new Error('طريقة توصيل الطابعة غير معروفة.');
  next.printerQueue = str('printerQueue', 120);
  next.printerHost = (str('printerHost', 120).split('://').pop() || '').split('/')[0];
  next.printerPort = Number(input.printerPort || current.printerPort || 9100);
  if (!Number.isInteger(next.printerPort) || next.printerPort < 1 || next.printerPort > 65535) throw new Error('منفذ الطابعة غير صحيح.');
  next.printerWidth = Number(input.printerWidth || current.printerWidth || 576);
  if (next.printerWidth !== 384 && next.printerWidth !== 576) throw new Error('عرض الورق يجب أن يكون 384 أو 576 نقطة.');
  next.printerCut = input.printerCut === undefined ? current.printerCut !== false : (input.printerCut === true || input.printerCut === 'on');
  next.printerDrawer = (input.printerDrawer === true || input.printerDrawer === 'on');
  // A typed label printer wins over the one picked in the app: this is the fallback for a PC where the printer
  // list cannot be read at all, so it has to be settable by hand.
  next.labelPrinter = str('labelPrinter', 120);
  next.cloudApiUrl = str('cloudApiUrl').replace(/\/$/, '');
  if (next.cloudApiUrl && !/^https?:\/\//i.test(next.cloudApiUrl)) throw new Error('رابط الـ API يجب أن يبدأ بـ http:// أو https://');
  next.supabaseUrl = str('supabaseUrl').replace(/\/$/, '');
  if (next.supabaseUrl && !/^https?:\/\//i.test(next.supabaseUrl)) throw new Error('رابط قاعدة البيانات يجب أن يبدأ بـ http:// أو https://');
  next.supabaseAnonKey = str('supabaseAnonKey', 400);
  const uuid = /^[0-9a-f-]{36}$/i;
  for (const [key, label] of [['branchId', 'معرّف الفرع'], ['locationId', 'معرّف موقع المخزون']]) {
    next[key] = str(key);
    if (next[key] && !uuid.test(next[key])) throw new Error(`${label} يجب أن يكون UUID صحيحًا.`);
  }
  next.deviceId = str('deviceId', 80);
  if (typeof input.deviceToken === 'string' && input.deviceToken.trim()) next.deviceToken = input.deviceToken.trim();
  if (typeof input.backupKey === 'string' && input.backupKey.trim()) {
    if (input.backupKey.trim().length < 32) throw new Error('مفتاح تشفير النسخ يجب ألا يقل عن 32 حرفًا.');
    next.backupKey = input.backupKey.trim();
  }
  return next;
}

/** Copies the settings into the environment variables the local service reads. */
function applyToEnv(settings) {
  const map = {
    BRANCH_DATA_DIR: settings.dataDir, BRANCH_BACKUP_DIR: settings.backupDir, BRANCH_PORT: String(settings.port),
    CLOUD_API_URL: settings.cloudApiUrl, BRANCH_ID: settings.branchId, BRANCH_LOCATION_ID: settings.locationId,
    BRANCH_SUPABASE_URL: settings.supabaseUrl, BRANCH_SUPABASE_ANON_KEY: settings.supabaseAnonKey,
    BRANCH_DEVICE_ID: settings.deviceId, BRANCH_DEVICE_TOKEN: settings.deviceToken,
    BRANCH_BACKUP_ENCRYPTION_KEY: settings.backupKey, BRANCH_LOCAL_TOKEN: settings.localToken,
    BRANCH_PRINTER_TRANSPORT: settings.printerTransport || '', BRANCH_PRINTER_QUEUE: settings.printerQueue || '',
    BRANCH_PRINTER_HOST: settings.printerHost || '', BRANCH_PRINTER_PORT: String(settings.printerPort || 9100),
    BRANCH_PRINTER_WIDTH: String(settings.printerWidth || 576), BRANCH_PRINTER_CUT: settings.printerCut === false ? '0' : '1',
    BRANCH_PRINTER_DRAWER: settings.printerDrawer ? '1' : '0',
    BRANCH_LABEL_PRINTER: settings.labelPrinter || '',
  };
  for (const [k, v] of Object.entries(map)) if (v) process.env[k] = v; else delete process.env[k];
}

module.exports = { load, save, validate, applyToEnv, hashPin, verifyPin, settingsFile };
