// Branch program settings stored on the cashier PC (not inside the install folder, so updates never erase them).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function settingsDir(app) {
  return path.join(process.env.ProgramData || app.getPath('userData'), 'BIGGEST', 'Branch');
}
function settingsFile(app) { return path.join(settingsDir(app), 'branch-settings.json'); }

function defaults(app) {
  return {
    dataDir: process.env.BRANCH_DATA_DIR || path.join(process.env.ProgramData || app.getPath('userData'), 'RetailSuite', 'Branch'),
    backupDir: process.env.BRANCH_BACKUP_DIR || '',
    port: Number(process.env.BRANCH_PORT || 4317),
    cloudApiUrl: process.env.CLOUD_API_URL || '',
    branchId: process.env.BRANCH_ID || '',
    locationId: process.env.BRANCH_LOCATION_ID || '',
    deviceId: process.env.BRANCH_DEVICE_ID || '',
    deviceToken: process.env.BRANCH_DEVICE_TOKEN || '',
    backupKey: process.env.BRANCH_BACKUP_ENCRYPTION_KEY || '',
    localToken: process.env.BRANCH_LOCAL_TOKEN || '',
    adminPinHash: '',
  };
}

function load(app) {
  let stored = {};
  try { stored = JSON.parse(fs.readFileSync(settingsFile(app), 'utf8')); } catch { /* first run */ }
  const merged = { ...defaults(app), ...Object.fromEntries(Object.entries(stored).filter(([, v]) => v !== undefined && v !== null && v !== '')) };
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
  next.dataDir = path.resolve(str('dataDir') || current.dataDir);
  next.backupDir = str('backupDir') ? path.resolve(str('backupDir')) : '';
  const port = Number(input.port ?? current.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('المنفذ يجب أن يكون بين 1024 و65535.');
  next.port = port;
  next.cloudApiUrl = str('cloudApiUrl').replace(/\/$/, '');
  if (next.cloudApiUrl && !/^https?:\/\//i.test(next.cloudApiUrl)) throw new Error('رابط الـ API يجب أن يبدأ بـ https://');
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
    BRANCH_DEVICE_ID: settings.deviceId, BRANCH_DEVICE_TOKEN: settings.deviceToken,
    BRANCH_BACKUP_ENCRYPTION_KEY: settings.backupKey, BRANCH_LOCAL_TOKEN: settings.localToken,
  };
  for (const [k, v] of Object.entries(map)) if (v) process.env[k] = v; else delete process.env[k];
}

module.exports = { load, save, validate, applyToEnv, hashPin, verifyPin, settingsFile };
