const { app, BrowserWindow, Tray, Menu, nativeImage, dialog, ipcMain } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const dotenv = require('dotenv');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { BACKUP_FILES, buildEnvelope, readBackup } = require('./backup.cjs');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
const settingsStore = require('./settings.cjs');
// Settings saved from the admin screen (ProgramData\BIGGEST\Branch) win over .env so an installed copy needs no .env file.
let currentSettings = settingsStore.load(app);
settingsStore.applyToEnv(currentSettings);
let win;
let settingsWin;
let tray;
let server;
let quitting = false;
let sessionToken = '';
const api = `http://127.0.0.1:${process.env.BRANCH_PORT || 4317}`; // evaluated after settings are applied
const iconPath = path.join(__dirname, 'assets', 'brand', 'icon.png');

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

/**
 * Moving the data folder carries the data with it: the copy happens at start-up, before the local
 * service opens the database, so nothing is read or written while it is being copied. If the target
 * already holds a database the move is skipped rather than overwriting a branch's records.
 */
function applyPendingDataMove() {
  const pending = currentSettings.pendingDataMove;
  if (!pending || !pending.from || !pending.to || pending.from === pending.to) return;
  const names = ['branch.sqlite', 'branch.sqlite-wal', 'branch.sqlite-shm', 'printer-config.json'];
  try {
    fs.mkdirSync(pending.to, { recursive: true });
    if (fs.existsSync(path.join(pending.to, 'branch.sqlite'))) {
      dialog.showMessageBox({ type: 'warning', title: 'لم يتم نقل البيانات', message: 'المجلد الجديد فيه قاعدة بيانات بالفعل، فتم الاحتفاظ بالمجلد القديم.' });
    } else {
      for (const name of names) {
        const from = path.join(pending.from, name);
        if (fs.existsSync(from)) fs.copyFileSync(from, path.join(pending.to, name));
      }
    }
  } catch (error) {
    dialog.showMessageBox({ type: 'error', title: 'تعذر نقل البيانات', message: String(error?.message || error) });
  } finally {
    const next = { ...currentSettings };
    delete next.pendingDataMove;
    settingsStore.save(app, next);
    currentSettings = next;
  }
}

function isAllowedLocalPath(pathname, method) {
  if (method === 'GET') return [
    /^\/v1\/summary$/,
    /^\/v1\/catalog\/search(?:\?.*)?$/,
    /^\/v1\/customers\/search(?:\?.*)?$/,
    /^\/v1\/sales(?:\?[^#]*)?$/,
    /^\/v1\/sales\/[0-9a-f-]{36}\/receipt$/i,
    /^\/v1\/shifts\/current$/,
    /^\/v1\/sync\/outbox$/,
    /^\/v1\/receipt\/template$/,
    /^\/v1\/print\/status$/,
    /^\/v1\/print\/printers$/,
    /^\/v1\/auth\/session$/,
    /^\/v1\/cloud\/context$/,
    /^\/v1\/cloud\/(?:stock|availability|transfers|returns|attendance|employees|schedule|points|shifts|branches|expenses|queue|mirror)(?:\?[^#]*)?$/,
    /^\/v1\/backup\/summary$/,
    /^\/v1\/cloud\/sales(?:\?[^#]*)?$/,
    /^\/v1\/cloud\/sales\/[0-9a-f-]{36}$/i,
    // Reprint reads: the branch the account belongs to is checked by the row rules, and again on the way out.
    /^\/v1\/sales\/reprint\/[0-9a-f-]{36}$/i,
    /^\/v1\/cloud\/transfers\/[0-9a-f-]{36}\/timeline$/i,
    // The website's newer screens, read with the same token: online orders, purchasing, permission requests.
    /^\/v1\/cloud\/(?:orders|purchases|supplier-returns|stock-counts|permission-actions|permission-requests)(?:\?[^#]*)?$/,
    // The products screen: the catalogue with its pictures, read from the office with the signed-in token.
    /^\/v1\/catalog\/models(?:\?[^#]*)?$/,
    /^\/v1\/catalog\/models\/[0-9a-f-]{36}$/i,
    // Goods in and purchasing: the shelf the person picks from, and the suppliers they have bought from.
    /^\/v1\/stock\/(?:shelf|suppliers)(?:\?[^#]*)?$/,
    // Labels: the design row, and the catalogue the till prints from.
    /^\/v1\/labels\/(?:template|products|sizes)(?:\?[^#]*)?$/,
    // The shelf the stock dialog searches, and the suppliers its return tab offers. Both are reads, and both
    // were refused by this list too: the dialog could not find an item to receive, return or count.
    /^\/v1\/stock\/(?:shelf|suppliers)(?:\?.*)?$/,
    /^\/v1\/returns\/[0-9a-f-]{36}\/receipt$/i,
    /^\/v1\/labels\/last$/,
    /^\/v1\/prints\/recent(?:\?[^#]*)?$/,
  ].some((rule) => rule.test(pathname));
  if (method === 'POST') return [
    /^\/v1\/sales$/,
    /^\/v1\/returns$/,
    /^\/v1\/customers$/,
    /^\/v1\/shifts\/(?:open|close)$/,
    /^\/v1\/attendance$/,
    /^\/v1\/print\/(?:receipt|bitmap|test|config)$/,
    /^\/v1\/receipt\/template$/,
    /^\/v1\/auth\/(?:login|logout)$/,
    /^\/v1\/cloud\/(?:transfers|warehouse-request|mirror)$/,
    /^\/v1\/backup\/snapshot$/,
    /^\/v1\/cloud\/transfers\/[0-9a-f-]{36}\/(?:receive|refuse|approve|dispatch)$/i,
    /^\/v1\/cloud\/shifts\/[0-9a-f-]{36}\/(?:review|force-close)$/i,
    /^\/v1\/cloud\/orders\/[0-9a-f-]{36}\/status$/i,
    /^\/v1\/cloud\/permission-requests$/,
    // A delivery in, part of it back to the supplier, and a count: the three stock documents a warehouse writes.
    /^\/v1\/stock\/(?:receipt|supplier-return|count)$/,
    // Editing the catalogue: the office's own endpoints do the writing, and a conflict comes back instead of a save.
    /^\/v1\/catalog\/models\/[0-9a-f-]{36}\/(?:save|delete)$/i,
    /^\/v1\/catalog\/size-price$/,
    /^\/v1\/catalog\/models$/,
    /^\/v1\/labels\/printer$/,
    /^\/v1\/labels\/printed$/,
    /^\/v1\/prints\/record$/,
    // The counter's own corrections: money out of the drawer, and an invoice cancelled. The local service has
    // served both all along; without them in this list the window was refused with LOCAL_ROUTE_NOT_ALLOWED
    // and the two buttons did nothing.
    /^\/v1\/cash\/movement$/,
    /^\/v1\/sales\/[0-9a-f-]{36}\/void$/i,
    // The return slip the returns screen prints.
    /^\/v1\/returns\/[0-9a-f-]{36}\/receipt$/i,
  ].some((rule) => rule.test(pathname));
  return false;
}

/**
 * Adding pictures to a product. The page is sandboxed and cannot read a file, so the picker lives here: the person
 * chooses the files in a real dialog, this reads them, and the local service builds the upload the office expects.
 * The page never sees a path and never sees the token.
 */
ipcMain.handle('catalog:images:pick', async (event, modelId) => {
  if (!win || event.sender.id !== win.webContents.id) return { ok: false, message: 'طلب غير موثوق.' };
  if (!/^[0-9a-f-]{36}$/i.test(String(modelId || ''))) return { ok: false, message: 'منتج غير معروف.' };
  const picked = await dialog.showOpenDialog(win, {
    title: 'صور المنتج',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'صور', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
  });
  if (picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
  const files = [];
  for (const file of picked.filePaths.slice(0, 8)) {
    try {
      const stat = fs.statSync(file);
      if (stat.size > 8 * 1024 * 1024) return { ok: false, message: `${path.basename(file)} أكبر من 8 ميجا.` };
      const extension = path.extname(file).toLowerCase();
      const type = extension === '.png' ? 'image/png' : extension === '.webp' ? 'image/webp' : 'image/jpeg';
      files.push({ name: path.basename(file), type, base64: fs.readFileSync(file).toString('base64') });
    } catch (error) { return { ok: false, message: `تعذر قراءة ${path.basename(file)}.` }; }
  }
  const token = sessionToken;
  try {
    const response = await fetch(`${api}/v1/catalog/models/${modelId}/images`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-branch-token': process.env.BRANCH_LOCAL_TOKEN, ...(token ? { 'x-session-token': token } : {}) },
      body: JSON.stringify({ files }),
    });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, message: answer?.message || 'تعذر رفع الصور.' };
    return { ok: true, saved: answer.saved || [], failed: answer.failed || [] };
  } catch (error) { return { ok: false, message: 'تعذر الاتصال بالخدمة المحلية.' }; }
});

ipcMain.handle('branch:request', async (event, input) => {
  try {
    if (!win || event.sender.id !== win.webContents.id || event.senderFrame !== win.webContents.mainFrame || !String(event.senderFrame.url).startsWith('file://')) {
      return { ok: false, status: 403, data: { error: 'UNTRUSTED_RENDERER' } };
    }
    const pathValue = typeof input?.path === 'string' ? input.path : '';
    const method = input?.method === 'POST' ? 'POST' : 'GET';
    if (!pathValue.startsWith('/v1/') || pathValue.length > 500 || !isAllowedLocalPath(pathValue, method)) {
      return { ok: false, status: 400, data: { error: 'LOCAL_ROUTE_NOT_ALLOWED', message: 'المسار المطلوب غير مسموح.' } };
    }
    const url = new URL(pathValue, api);
    if (url.origin !== api) return { ok: false, status: 400, data: { error: 'INVALID_LOCAL_URL' } };
    let body;
    if (method === 'POST') {
      body = input?.body == null ? {} : input.body;
      if (typeof body === 'string') {
        if (Buffer.byteLength(body, 'utf8') > 256 * 1024) return { ok: false, status: 413, data: { error: 'PAYLOAD_TOO_LARGE' } };
        body = JSON.parse(body);
      }
      if (body == null || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, data: { error: 'INVALID_BODY' } };
    }
    const response = await fetch(url, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-branch-token': process.env.BRANCH_LOCAL_TOKEN,
        ...(sessionToken ? { 'x-session-token': sessionToken } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20000),
    });
    const data = await response.json().catch(() => ({ error: 'INVALID_LOCAL_RESPONSE' }));
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    // The cashier reads this line. A dropped connection is not a sentence to print in English, and the
    // machine detail belongs beside it, not in front of the person at the counter.
    return { ok: false, status: 503, data: { error: 'LOCAL_SERVICE_UNAVAILABLE', message: 'تعذر الوصول للخدمة المحلية على هذا الجهاز. الحركة محفوظة، أعد المحاولة بعد لحظات.', detail: String(error?.message || error || '') } };
  }
});

/** The renderer holds the local session token for the signed-in person; the main process adds it to every call. */
ipcMain.handle('branch:session', (event, token) => {
  if (!win || event.sender.id !== win.webContents.id) return { ok: false };
  sessionToken = typeof token === 'string' ? token.slice(0, 200) : '';
  return { ok: true };
});

/**
 * A4 invoices and any other paper the website lays out as HTML: rendered in an off-screen window and
 * sent to the printer the cashier picks. The 80mm receipt keeps its own ESC/POS path.
 */
ipcMain.handle('print:document', async (event, payload) => {
  if (!win || event.sender.id !== win.webContents.id) return { ok: false, error: 'UNTRUSTED_RENDERER' };
  const html = typeof payload?.html === 'string' ? payload.html : '';
  if (!html || html.length > 400_000) return { ok: false, error: 'INVALID_DOCUMENT' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'biggest-doc-'));
  const file = path.join(dir, 'document.html');
  fs.writeFileSync(file, html, 'utf8');
  const printer = BrowserWindow.getAllWindows().length;
  const printWindow = new BrowserWindow({
    show: false, width: 900, height: 1000, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  try {
    await printWindow.loadFile(file);
    const pageSize = payload?.format === 'receipt' ? { width: 80000, height: 297000 } : 'A4';
    const done = await new Promise((resolve) => {
      printWindow.webContents.print({ silent: false, printBackground: true, pageSize }, (success, reason) => resolve({ success, reason }));
    });
    return { ok: done.success !== false, reason: done.reason || null, printer };
  } catch (error) {
    return { ok: false, error: error?.message || 'PRINT_FAILED' };
  } finally {
    setTimeout(() => { if (!printWindow.isDestroyed()) printWindow.destroy(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }, 1500);
  }
});

/**
 * Product labels: one label per page, printed with no dialog to the label printer the shop saved, at the size the
 * office designed. The 80mm receipt keeps its ESC/POS path; this is the paper printer's own driver, silent.
 */
ipcMain.handle('print:labels', async (event, payload) => {
  if (!win || event.sender.id !== win.webContents.id || event.senderFrame !== win.webContents.mainFrame || !String(event.senderFrame.url).startsWith('file://')) {
    return { ok: false, error: 'UNTRUSTED_RENDERER' };
  }
  const html = typeof payload?.html === 'string' ? payload.html : '';
  const widthMm = Number(payload?.widthMm), heightMm = Number(payload?.heightMm);
  const printer = String(payload?.printer || '').trim().slice(0, 200);
  if (!html || html.length > 4_000_000) return { ok: false, error: 'INVALID_DOCUMENT' };
  if (!(widthMm >= 20 && widthMm <= 120) || !(heightMm >= 15 && heightMm <= 120)) return { ok: false, error: 'INVALID_LABEL_SIZE' };
  // Silent means silent: with no saved printer there is nothing honest to print to, so the screen asks for one
  // instead of opening a dialog the cashier would have to answer at the counter.
  if (!printer) return { ok: false, error: 'LABEL_PRINTER_REQUIRED' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'biggest-labels-'));
  const file = path.join(dir, 'labels.html');
  fs.writeFileSync(file, html, 'utf8');
  const printWindow = new BrowserWindow({
    show: false, width: 600, height: 400, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  try {
    await printWindow.loadFile(file);
    const done = await new Promise((resolve) => {
      printWindow.webContents.print({
        silent: true,
        deviceName: printer,
        printBackground: true,
        margins: { marginType: 'none' },
        pageSize: { width: Math.round(widthMm * 1000), height: Math.round(heightMm * 1000) },
      }, (success, reason) => resolve({ success, reason }));
    });
    return { ok: done.success !== false, reason: done.reason || null, printer, widthMm, heightMm };
  } catch (error) {
    return { ok: false, error: error?.message || 'LABEL_PRINT_FAILED' };
  } finally {
    setTimeout(() => { if (!printWindow.isDestroyed()) printWindow.destroy(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }, 1500);
  }
});

// --- Backup: one file out, the same file back -------------------------------------------
// The export is a consistent snapshot of the local database plus the settings needed to restore it,
// stamped with the app version, the branch and the time. An import validates everything before it
// touches a single file, and refuses a backup from another branch or from a newer version.
async function localCall(pathname, method = 'GET') {
  const response = await fetch(new URL(pathname, api), {
    method,
    headers: { 'content-type': 'application/json', 'x-branch-token': process.env.BRANCH_LOCAL_TOKEN },
    signal: AbortSignal.timeout(60000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || `HTTP ${response.status}`);
  return body;
}

ipcMain.handle('backup:export', async (event) => {
  if (!settingsSenderOk(event)) return { ok: false, error: 'UNTRUSTED_RENDERER' };
  if (!currentSettings.allowBackupTools) return { ok: false, error: 'NOT_ALLOWED' };
  try {
    const snapshot = await localCall('/v1/backup/snapshot', 'POST');
    const envelope = buildEnvelope({ snapshotPath: snapshot.path, settings: currentSettings, counts: snapshot.counts, appVersion: app.getVersion() });
    try { fs.rmSync(snapshot.path, { force: true }); } catch {}
    const stamp = new Date().toISOString().slice(0, 10);
    const suggested = `BIGGEST-branch-backup-${stamp}.json`;
    const target = await dialog.showSaveDialog(settingsWin, { title: 'حفظ نسخة احتياطية', defaultPath: path.join(app.getPath('documents'), suggested), filters: [{ name: 'BIGGEST backup', extensions: ['json'] }] });
    if (target.canceled || !target.filePath) return { ok: false, canceled: true };
    fs.writeFileSync(target.filePath, JSON.stringify(envelope), 'utf8');
    return { ok: true, path: target.filePath, size: fs.statSync(target.filePath).size, counts: snapshot.counts };
  } catch (error) { return { ok: false, error: String(error?.message || error) }; }
});

function readBackupFile(filePath) {
  return readBackup(filePath, { appVersion: app.getVersion(), currentBranchId: currentSettings.branchId || null });
}

ipcMain.handle('backup:inspect', async (event) => {
  if (!settingsSenderOk(event)) return { ok: false, error: 'UNTRUSTED_RENDERER' };
  if (!currentSettings.allowBackupTools) return { ok: false, error: 'NOT_ALLOWED' };
  try {
    const picked = await dialog.showOpenDialog(settingsWin, { title: 'اختيار ملف النسخة الاحتياطية', properties: ['openFile'], filters: [{ name: 'BIGGEST backup', extensions: ['json'] }] });
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true };
    const filePath = picked.filePaths[0];
    const backup = readBackupFile(filePath);
    const temp = path.join(os.tmpdir(), `biggest-import-${Date.now()}.sqlite`);
    fs.writeFileSync(temp, Buffer.from(backup.files['branch.sqlite'], 'base64'));
    let counts = null;
    try {
      const db = new Database(temp, { readonly: true });
      const count = (sql) => Number(db.prepare(sql).get()?.n || 0);
      counts = {
        sales: count('select count(*) n from sales'),
        returns: count('select count(*) n from returns'),
        customers: count('select count(*) n from customers'),
        queued: count("select count(*) n from outbox where status in ('pending','failed','blocked')"),
        lastSaleAt: db.prepare('select max(occurred_at) m from sales').get()?.m || null,
      };
      db.close();
    } finally { try { fs.rmSync(temp, { force: true }); } catch {} }
    let current = { sales: 0, returns: 0, customers: 0, queued: 0 };
    try { current = await localCall('/v1/backup/summary'); } catch { /* the service may be down */ }
    return { ok: true, filePath, exportedAt: backup.exportedAt, appVersion: backup.appVersion, branch: backup.branch, counts, current };
  } catch (error) { return { ok: false, error: String(error?.message || error) }; }
});

ipcMain.handle('backup:apply', async (event, filePath) => {
  if (!settingsSenderOk(event)) return { ok: false, error: 'UNTRUSTED_RENDERER' };
  if (!currentSettings.allowBackupTools) return { ok: false, error: 'NOT_ALLOWED' };
  if (typeof filePath !== 'string' || !filePath) return { ok: false, error: 'INVALID_FILE' };
  try {
    const backup = readBackupFile(filePath); // validated again: nothing is written before this passes
    const dir = currentSettings.dataDir;
    fs.mkdirSync(dir, { recursive: true });
    if (server && !server.killed) { server.kill(); await sleep(1200); }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    for (const name of BACKUP_FILES) {
      const live = path.join(dir, name);
      if (fs.existsSync(live)) fs.renameSync(live, `${live}.before-import-${stamp}`);
    }
    fs.writeFileSync(path.join(dir, 'branch.sqlite'), Buffer.from(backup.files['branch.sqlite'], 'base64'));
    if (backup.files['printer-config.json']) fs.writeFileSync(path.join(dir, 'printer-config.json'), backup.files['printer-config.json'], 'utf8');
    // Keep the queued events exactly as they were (their ids are what stops the server applying them
    // twice) and let the catalogue be re-verified against the server on the next sync.
    try {
      const db = new Database(path.join(dir, 'branch.sqlite'));
      db.prepare("insert into sync_state(key,value) values('bootstrapped','0') on conflict(key) do update set value='0'").run();
      db.prepare("delete from sync_state where key in ('last_error','last_attempt')").run();
      db.close();
    } catch { /* the app will still open; sync reports its own error */ }
    const next = { ...currentSettings };
    for (const [key, value] of Object.entries(backup.settings || {})) if (value !== undefined && value !== null && value !== '') next[key] = value;
    delete next.pendingDataMove;
    settingsStore.save(app, next); currentSettings = next;
    app.relaunch(); quitting = true; app.exit(0);
    return { ok: true };
  } catch (error) { return { ok: false, error: String(error?.message || error) }; }
});

async function waitForServer(timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`${api}/health`);
      if (response.ok) return true;
    } catch {}
    await sleep(250);
  }
  throw new Error('لم تستجب خدمة الفرع المحلية خلال المهلة المحددة.');
}
const settingAttempts = { count: 0, until: 0 };

/**
 * What this PC actually is, read from the till's own database rather than from the settings file.
 *
 * The identifiers a person sees on this page are not typed in: the device names itself on first sign-in and the
 * branch and stock location come from the account that signed in. They live in the database, so a settings file
 * with empty fields is not a machine with no identity - it is the normal state, and showing blank boxes for them
 * made the page look broken.
 */
function liveIdentity() {
  const out = {
    deviceId: process.env.BRANCH_DEVICE_ID || '', deviceTokenSet: false, deviceRegisteredAt: '', deviceEnrolment: 'none',
    branchId: '', branchName: '', companyName: '', locationId: '', locationName: '',
    dataDir: '', databaseBytes: 0, lastSync: '', lastError: '', signedInAs: '', error: null,
  };
  try {
    out.deviceTokenSet = Boolean(currentSettings.deviceToken);
    out.dataDir = currentSettings.dataDir;
    const dbPath = path.join(currentSettings.dataDir, 'branch.sqlite');
    if (!fs.existsSync(dbPath)) { out.error = 'قاعدة بيانات الفرع لم تُنشأ بعد — أول تشغيل بينشئها.'; return out; }
    // The live pages sit in the write-ahead log until a checkpoint, so a size read from the main file alone reads
    // as an empty database on a busy till.
    out.databaseBytes = [dbPath, `${dbPath}-wal`].reduce((sum, file) => { try { return sum + fs.statSync(file).size; } catch { return sum; } }, 0);
    const Database = require('better-sqlite3');
    const db = new Database(dbPath, { readonly: true });
    try {
      const meta = (key) => { try { return db.prepare('select value from meta where key=?').get(key)?.value || ''; } catch { return ''; } };
      const state = (key) => { try { return db.prepare('select value from sync_state where key=?').get(key)?.value || ''; } catch { return ''; } };
      let context = {};
      try { context = JSON.parse(meta('branch_context') || '{}'); } catch { context = {}; }
      out.deviceId = meta('device_id') || out.deviceId;
      out.deviceEnrolment = meta('device_enrolment') || (out.deviceId ? 'enrolled' : 'none');
      out.deviceRegisteredAt = meta('device_registered_at') || '';
      out.branchId = context?.branch?.id || meta('branch_id') || '';
      out.branchName = context?.branch?.name || '';
      out.companyName = context?.company?.name || '';
      out.locationId = meta('branch_location_id') || context?.location?.id || '';
      out.locationName = context?.location?.name || '';
      out.lastSync = state('last_success') || '';
      out.lastError = state('last_error') || '';
      try { out.signedInAs = db.prepare('select display_name,email from staff_sessions where revoked_at is null order by created_at desc limit 1').get()?.display_name || ''; } catch { out.signedInAs = ''; }
    } finally { db.close(); }
  } catch (error) { out.error = error?.message || 'تعذر قراءة هوية الجهاز.'; }
  return out;
}

/** The printer as the till's own service sees it: the same answer the print status button gets. */
async function printerLive() {
  try {
    const response = await fetch(`http://127.0.0.1:${currentSettings.port}/v1/print/status`, {
      headers: { 'x-branch-token': currentSettings.localToken }, signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return { ok: false, error: `الخدمة المحلية ردّت ${response.status}` };
    return { ok: true, status: await response.json() };
  } catch (error) { return { ok: false, error: 'الخدمة المحلية مش شغالة' }; }
}
async function testPrint() {
  try {
    const response = await fetch(`http://127.0.0.1:${currentSettings.port}/v1/print/test`, {
      method: 'POST', headers: { 'x-branch-token': currentSettings.localToken, 'content-type': 'application/json' },
      body: '{}', signal: AbortSignal.timeout(20000),
    });
    const body = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, result: body } : { ok: false, error: body?.message || `فشلت الطباعة (${response.status})` };
  } catch (error) { return { ok: false, error: error?.message || 'تعذر الوصول للطابعة' }; }
}
function settingsSenderOk(event) { return settingsWin && event.sender.id === settingsWin.webContents.id && String(event.senderFrame.url).startsWith('file://'); }
ipcMain.handle('settings:get', async (event, pin) => {
  if (!settingsSenderOk(event)) return { ok: false, error: 'UNTRUSTED_RENDERER' };
  const fresh = settingsStore.load(app);
  if (!fresh.adminPinHash) return { ok: true, needsPin: true };
  if (settingAttempts.until > Date.now()) return { ok: false, error: 'محاولات كثيرة، انتظر دقيقة.' };
  if (!pin) return { ok: false, needsPin: false };
  if (!settingsStore.verifyPin(pin, fresh.adminPinHash)) { if (++settingAttempts.count >= 5) { settingAttempts.until = Date.now() + 60000; settingAttempts.count = 0; } return { ok: false, error: 'رمز المسؤول غير صحيح.' }; }
  const { adminPinHash, deviceToken, backupKey, localToken, ...safe } = fresh;
  return { ok: true, settings: { ...safe, hasDeviceToken: Boolean(deviceToken), hasBackupKey: Boolean(backupKey) },
    live: { ...liveIdentity(), printer: await printerLive() } };
});
ipcMain.handle('settings:save', (event, payload) => {
  if (!settingsSenderOk(event)) return { ok: false, error: 'UNTRUSTED_RENDERER' };
  try {
    const fresh = settingsStore.load(app);
    if (fresh.adminPinHash && !settingsStore.verifyPin(String(payload?.pin || ''), fresh.adminPinHash)) return { ok: false, error: 'رمز المسؤول غير صحيح.' };
    const next = settingsStore.validate(payload?.values || {}, fresh);
    // A folder change is applied on the next start, by copying, not by re-downloading anything.
    if (next.dataDir !== fresh.dataDir) next.pendingDataMove = { from: fresh.dataDir, to: next.dataDir };
    if (payload?.newPin) { if (String(payload.newPin).length < 6) throw new Error('رمز المسؤول يجب ألا يقل عن 6 خانات.'); next.adminPinHash = settingsStore.hashPin(String(payload.newPin)); }
    fs.mkdirSync(next.dataDir, { recursive: true });
    if (next.backupDir) fs.mkdirSync(next.backupDir, { recursive: true });
    settingsStore.save(app, next); currentSettings = next;
    return { ok: true };
  } catch (error) { return { ok: false, error: error?.message || 'تعذر الحفظ.' }; }
});
ipcMain.handle('settings:print-status', async (event) => {
  if (!settingsSenderOk(event)) return { ok: false, error: 'UNTRUSTED_RENDERER' };
  return printerLive();
});
ipcMain.handle('settings:test-print', async (event) => {
  if (!settingsSenderOk(event)) return { ok: false, error: 'UNTRUSTED_RENDERER' };
  return testPrint();
});
ipcMain.handle('settings:pick-folder', async (event) => {
  if (!settingsSenderOk(event)) return null;
  const result = await dialog.showOpenDialog(settingsWin, { properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? null : result.filePaths[0];
});
ipcMain.handle('settings:relaunch', (event) => { if (!settingsSenderOk(event)) return; app.relaunch(); quitting = true; app.exit(0); });
// The admin screen had no way in: nothing called openSettings(). A gear in the till's header and a
// menu accelerator (Ctrl+Shift+S) open it; the screen itself still asks for the admin PIN.
ipcMain.handle('settings:open', (event) => {
  if (!win || event.sender.id !== win.webContents.id) return false;
  openSettings();
  return true;
});
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({ width: 900, height: 800, autoHideMenuBar: true, title: 'إعدادات برنامج الفرع', icon: iconPath,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload-settings.cjs') } });
  settingsWin.loadFile(path.join(__dirname, 'ui', 'settings.html'));
  settingsWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  settingsWin.on('closed', () => { settingsWin = null; });
}
function showWindow() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 900, minHeight: 650, show: false,
    autoHideMenuBar: true, icon: iconPath, backgroundColor: '#f4f5f2',
    // The local address is handed to the page so a product picture can be an <img> pointing at this machine; the
    // page never learns a token, and pictures are the only thing served without one.
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.cjs'), additionalArguments: [`--branch-api=${api}`] },
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('close', (event) => { if (tray && !quitting) { event.preventDefault(); win.hide(); } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (!url.startsWith('file://')) event.preventDefault(); });
}

// One program, two jobs. A branch PC runs the till and the till starts the service with it. A machine that should run
// the service alone - no cashier in front of it - is the same install started with --service-only: the service comes up,
// the tray appears, and no till window opens. There is no Windows service and nothing to register.
const serviceOnly = process.argv.includes('--service-only') || process.env.BRANCH_SERVICE_ONLY === '1';

app.whenReady().then(async () => {
  applyPendingDataMove();
  settingsStore.applyToEnv(currentSettings);
  if (!process.env.BRANCH_LOCAL_TOKEN || process.env.BRANCH_LOCAL_TOKEN.length < 32) {
    await dialog.showMessageBox({ type: 'warning', title: 'إعداد الحماية مطلوب', message: 'أضف BRANCH_LOCAL_TOKEN بطول 32 حرفًا على الأقل إلى ملف .env قبل تشغيل نقطة البيع.' });
    app.quit(); return;
  }
  app.setLoginItemSettings({ openAtLogin: true });
  if (process.platform === 'darwin' && fs.existsSync(iconPath)) app.dock?.setIcon(iconPath);
  const serverPath = path.join(__dirname, 'dist', 'server.js');
  if (!fs.existsSync(serverPath)) {
    await dialog.showMessageBox({ type: 'error', title: 'ملفات البرنامج غير مكتملة', message: 'لم يتم العثور على dist/server.js. شغّل أمر بناء برنامج الفرع أولًا.' });
    app.quit(); return;
  }
  // The service keeps a log on the PC: a sync that stops working has to be readable, not guessed.
  const logPath = path.join(currentSettings.dataDir || app.getPath('userData'), 'service.log');
  let logStream = null;
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    logStream = fs.createWriteStream(logPath, { flags: 'a' });
    // A log that cannot be written must never stop the till from opening: drop the stream and carry on.
    logStream.on('error', () => { logStream = null; });
  } catch { logStream = null; }
  const startService = (stream) => spawn(process.execPath, [serverPath], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_ENV: 'production' },
    stdio: stream ? ['ignore', stream, stream] : 'ignore',
    windowsHide: true,
  });
  try {
    server = startService(logStream);
  } catch {
    server = startService(null);
  }
  server.on('exit', (code) => { if (!quitting && code !== 0) dialog.showMessageBox({ type: 'error', title: 'توقفت خدمة الفرع', message: `تم إيقاف الخدمة المحلية برمز ${code ?? 'غير معروف'}.` }); });
  try {
    await waitForServer();
    if (!serviceOnly) createWindow();
    const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
    tray = new Tray(icon);
    tray.setToolTip(serviceOnly ? 'BIGGEST · خدمة الفرع' : 'BIGGEST · برنامج الفرع');
    tray.setContextMenu(Menu.buildFromTemplate([
      ...(serviceOnly ? [] : [{ label: 'فتح البرنامج', click: showWindow }]),
      { label: serviceOnly ? 'حالة الخدمة' : 'إعدادات البرنامج (للمسؤول)', click: openSettings },
      { type: 'separator' },
      { label: 'إغلاق البرنامج', click: () => { quitting = true; app.quit(); } },
    ]));
    if (!serviceOnly) tray.on('double-click', showWindow);
  } catch (error) {
    await dialog.showMessageBox({ type: 'error', title: 'تعذر تشغيل الفرع', message: error.message });
    quitting = true; app.quit();
  }
});
app.on('before-quit', () => { quitting = true; if (server && !server.killed) server.kill(); if (tray) tray.destroy(); });
app.on('window-all-closed', () => {});
