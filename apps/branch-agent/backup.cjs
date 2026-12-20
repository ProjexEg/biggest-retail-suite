// The backup file: one JSON envelope with a consistent snapshot of the local database, the settings
// needed to restore it, and a checksum. Reading one back refuses anything it cannot vouch for before
// a single file is touched.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const BACKUP_FORMAT = 'biggest-branch-backup';
const BACKUP_FILES = ['branch.sqlite', 'printer-config.json'];

const versionParts = (value) => String(value || '0.0.0').split('.').map((n) => Number(n) || 0);
const isNewer = (version, appVersion) => {
  const a = versionParts(version);
  const b = versionParts(appVersion);
  // Every part counts, patch included. Comparing major.minor alone let a 2.9.8 backup load into a 2.9.7 install, which
  // is the direction that loses data: the newer database carries columns the older program does not know about.
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const left = a[i] || 0;
    const right = b[i] || 0;
    if (left !== right) return left > right;
  }
  return false;
};

const SETTING_KEYS = ['cloudApiUrl', 'supabaseUrl', 'supabaseAnonKey', 'branchId', 'locationId', 'deviceId', 'deviceToken', 'backupKey',
  'printerTransport', 'printerQueue', 'printerHost', 'printerPort', 'printerWidth', 'printerCut'];

// The checksum used to cover the meta block and the files, and not the settings - so the branch id, the device token
// and the cloud address inside a backup could be edited without the file being called tampered with, and a restore
// would then point the till somewhere else. The settings are part of the checksum now. A backup written by an older
// build has no settings in its sum; that sum is still accepted, because refusing every backup already in a shop's
// drawer is worse than the hole it leaves in files we can recognise as old.
function checksumOf(meta, files, settings) {
  return crypto.createHash('sha256').update(JSON.stringify(settings === undefined ? { meta, files } : { meta, files, settings })).digest('hex');
}

function metaOf(envelope) {
  return { format: envelope.format, appVersion: envelope.appVersion, exportedAt: envelope.exportedAt, branch: envelope.branch, device: envelope.device, counts: envelope.counts };
}

/** Build the envelope from a snapshot file the local service produced. */
function buildEnvelope({ snapshotPath, settings, counts, appVersion, now = new Date() }) {
  const files = { 'branch.sqlite': fs.readFileSync(snapshotPath).toString('base64') };
  const printerFile = path.join(settings.dataDir, 'printer-config.json');
  if (fs.existsSync(printerFile)) files['printer-config.json'] = fs.readFileSync(printerFile, 'utf8');
  const meta = {
    format: BACKUP_FORMAT,
    appVersion,
    exportedAt: now.toISOString(),
    branch: { id: settings.branchId || null },
    device: { id: settings.deviceId || null },
    counts,
  };
  const chosen = {};
  for (const key of SETTING_KEYS) chosen[key] = settings[key];
  return { ...meta, settings: chosen, files, checksum: checksumOf(meta, files, chosen), checksumVersion: 2 };
}

/** Read and validate a backup file. Throws an Arabic message for anything it will not accept. */
function readBackup(filePath, { appVersion, currentBranchId } = {}) {
  let text;
  try { text = fs.readFileSync(filePath, 'utf8'); }
  catch { throw new Error('مش قادر أفتح الملف — تأكد إنه موجود ومش مفتوح في برنامج تاني.'); }
  let parsed;
  try { parsed = JSON.parse(text); }
  catch { throw new Error('الملف ده مش نسخة احتياطية صالحة — محتواه مش مقروء.'); }
  if (parsed?.format !== BACKUP_FORMAT) throw new Error('الملف ده مش نسخة احتياطية من برنامج الفرع.');
  if (!parsed.files?.['branch.sqlite']) throw new Error('الملف مفيهوش قاعدة بيانات.');
  const sum = String(parsed.checksum || '');
  const current = checksumOf(metaOf(parsed), parsed.files, parsed.settings || {});
  const legacy = Number(parsed.checksumVersion || 1) < 2 ? checksumOf(metaOf(parsed), parsed.files) : '';
  if (sum !== current && sum !== legacy) throw new Error('الملف تالف أو متعدَّل — رفضت تحميله.');
  if (isNewer(parsed.appVersion, appVersion)) throw new Error(`النسخة دي من برنامج أحدث (${parsed.appVersion}) — حدّث البرنامج الأول.`);
  const backupBranch = parsed.branch?.id || null;
  if (backupBranch && currentBranchId && backupBranch !== currentBranchId) throw new Error('النسخة دي لفرع تاني — مش هتتحمّل على الجهاز ده.');
  return parsed;
}

module.exports = { BACKUP_FORMAT, BACKUP_FILES, SETTING_KEYS, buildEnvelope, readBackup, checksumOf, metaOf, isNewer };
