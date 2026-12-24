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
function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(source, target);
    else if (entry.isFile()) fs.copyFileSync(source, target);
  }
}

function applyPendingDataMove() {
  const pending = currentSettings.pendingDataMove;
  if (!pending || !pending.from || !pending.to || pending.from === pending.to) return;
  const clearPending = () => {
    const next = { ...currentSettings };
    delete next.pendingDataMove;
    settingsStore.save(app, next);
    currentSettings = next;
  };
  try {
    if (!fs.existsSync(pending.from)) { clearPending(); return; }
    if (fs.existsSync(path.join(pending.to, 'branch.sqlite'))) {
      dialog.showMessageBox({ type: 'warning', title: 'لم يتم نقل البيانات', message: 'المجلد الجديد فيه قاعدة بيانات بالفعل، فتم الاحتفاظ بالمجلد القديم.' });
      clearPending();
      return;
    }
    // The whole folder, not a fixed list of file names: the service log, the media and any snapshot saved beside the
    // database belong to this branch too. The move used to copy four names and leave the rest behind, then forget the
    // request in a finally block - so a copy that failed still pointed the program at a folder missing its data. Now the
    // request is cleared only once the new folder actually holds everything; otherwise it stays pending and is retried
    // on the next start, with the old folder untouched.
    copyTree(pending.from, pending.to);
    clearPending();
  } catch (error) {
    dialog.showMessageBox({ type: 'error', title: 'تعذر نقل البيانات', message: String(error?.message || error) });
  }
}

function isAllowedLocalPath(pathname, method) {
  if (method === 'GET') return [
    /^\/v1\/summary$/,
    /^\/v1\/catalog\/search(?:\?.*)?$/,
    // The catalogue screen («المنتجات والصور»): the list it draws and the one product its editor opens. Without these
    // two the whole screen answered LOCAL_ROUTE_NOT_ALLOWED in the installed program - the local service served them
    // all along, and only the bridge refused them.
    /^\/v1\/catalog\/models(?:\?[^#]*)?$/,
    /^\/v1\/catalog\/models\/[0-9a-f-]{36}$/i,
    // What this till actually enforces and where it came from; the receipt's return-window line reads it.
    /^\/v1\/settings\/state$/,
    // The customers screen reads the list itself, not only the search box: `GET /v1/customers` was missing here while
    // the screen called it, so the installed program answered LOCAL_ROUTE_NOT_ALLOWED and the screen stayed empty.
    /^\/v1\/customers(?:\?[^#]*)?$/,
    /^\/v1\/customers\/search(?:\?.*)?$/,
    /^\/v1\/sales(?:\?[^#]*)?$/,
    /^\/v1\/sales\/[0-9a-f-]{36}\/receipt$/i,
    /^\/v1\/sales\/lookup(?:\?[^#]*)?$/,
    /^\/v1\/shifts\/current$/,
    /^\/v1\/sync\/outbox$/,
    /^\/v1\/receipt\/template$/,
    /^\/v1\/print\/status$/,
    /^\/v1\/print\/printers$/,
    /^\/v1\/auth\/session$/,
    /^\/v1\/cloud\/context$/,
    /^\/v1\/cloud\/(?:stock|balances|availability|transfers|returns|attendance|employees|schedule|points|shifts|branches|expenses|queue|mirror)(?:\?[^#]*)?$/,
    /^\/v1\/backup\/summary$/,
    /^\/v1\/cloud\/sales(?:\?[^#]*)?$/,
    /^\/v1\/cloud\/sales\/[0-9a-f-]{36}$/i,
    // Reprint reads: the branch the account belongs to is checked by the row rules, and again on the way out.
    /^\/v1\/sales\/reprint\/[0-9a-f-]{36}$/i,
    /^\/v1\/cloud\/transfers\/[0-9a-f-]{36}\/timeline$/i,
    // The website's newer screens, read with the same token: online orders, purchasing, permission requests.
    /^\/v1\/cloud\/(?:orders|purchases|supplier-returns|stock-counts|permission-actions|permission-requests)(?:\?[^#]*)?$/,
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
    // `return` was missing here while the screen offered the button: a shipment that never arrived could not be sent
    // back from the installed program.
    /^\/v1\/cloud\/transfers\/[0-9a-f-]{36}\/(?:receive|refuse|approve|dispatch|return)$/i,
    /^\/v1\/cloud\/shifts\/[0-9a-f-]{36}\/(?:review|force-close)$/i,
    /^\/v1\/cloud\/orders\/[0-9a-f-]{36}\/status$/i,
    /^\/v1\/cloud\/permission-requests$/,
    // The catalogue editor: a new product, a save, a size's own price, a delete, a picture order.
    /^\/v1\/catalog\/models$/,
    /^\/v1\/catalog\/models\/[0-9a-f-]{36}\/(?:save|delete)$/i,
    /^\/v1\/catalog\/models\/[0-9a-f-]{36}\/images\/order$/i,
    /^\/v1\/catalog\/size-price$/,
    /^\/v1\/labels\/printer$/,
    /^\/v1\/labels\/printed$/,
    /^\/v1\/prints\/record$/,
    // The counter's own corrections and the shelf's own documents. The local service has served these
    // routes all along; without them in this list the window was refused with LOCAL_ROUTE_NOT_ALLOWED and
    // the buttons behind them did nothing: a cashier could not drop cash, cancel an invoice, or take in,
    // send back or count stock.
    /^\/v1\/cash\/movement$/,
    /^\/v1\/sales\/[0-9a-f-]{36}\/void$/i,
    /^\/v1\/stock\/(?:receipt|supplier-return|count)$/,
  ].some((rule) => rule.test(pathname));
  return false;
}

ipcMain.handle('branch:request', async (event, input) => {
  try {
    if (!win || event.sender.id !== win.webContents.id || event.senderFrame !== win.webContents.mainFrame || !String(event.senderFrame.url).startsWith('file://')) {
      return { ok: false, status: 403, data: { error: 'UNTRUSTED_RENDERER' } };
    }
    const pathValue = typeof input?.path === 'string' ? input.path : '';
    // The preload used to turn every method that was not POST into GET, so a DELETE arrived at the service as a read.
    // Whatever the page asks for now has to be one of the two the allowlist below is written for.
    const method = String(input?.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'POST') return { ok: false, status: 405, data: { error: 'METHOD_NOT_ALLOWED', message: 'الطريقة دي مش مسموحة على الخدمة المحلية.' } };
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
  const printWindow = new BrowserWindow({
    show: false, width: 900, height: 1000, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  try {
    await printWindow.loadFile(file);
    const pageSize = payload?.format === 'receipt' ? { width: 80000, height: 297000 } : 'A4';
    // A4 goes straight to the printer. The print dialog put a second window in front of the cashier for every invoice,
    // and «مطبعش» in the shop usually meant that window was still open behind the till screen. The roll keeps its own
    // path, so this is the office paper only.
    const done = await new Promise((resolve) => {
      printWindow.webContents.print({ silent: true, printBackground: true, pageSize }, (success, reason) => resolve({ success, reason }));
    });
    return { ok: done.success !== false, reason: done.reason || null };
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
    // SQLite's write-ahead log and shared-memory file belong to the database that is being replaced. Renaming only the
    // database left them in place, and SQLite then replayed the old branch's latest writes over the imported file.
    for (const name of ['branch.sqlite-wal', 'branch.sqlite-shm']) {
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

// A branch machine can be slow: the first start writes the mirror database and the catalogue, and 20 seconds was not
// enough on a real one - the app quit before the service answered and looked like a program that does not open.
async function waitForServer(timeoutMs = 60000) {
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
function settingsSenderOk(event) { return settingsWin && event.sender.id === settingsWin.webContents.id && String(event.senderFrame.url).startsWith('file://'); }
ipcMain.handle('settings:get', (event, pin) => {
  if (!settingsSenderOk(event)) return { ok: false, error: 'UNTRUSTED_RENDERER' };
  const fresh = settingsStore.load(app);
  if (!fresh.adminPinHash) return { ok: true, needsPin: true };
  if (settingAttempts.until > Date.now()) return { ok: false, error: 'محاولات كثيرة، انتظر دقيقة.' };
  if (!pin) return { ok: false, needsPin: false };
  if (!settingsStore.verifyPin(pin, fresh.adminPinHash)) { if (++settingAttempts.count >= 5) { settingAttempts.until = Date.now() + 60000; settingAttempts.count = 0; } return { ok: false, error: 'رمز المسؤول غير صحيح.' }; }
  const { adminPinHash, deviceToken, backupKey, localToken, ...safe } = fresh;
  return { ok: true, settings: { ...safe, hasDeviceToken: Boolean(deviceToken), hasBackupKey: Boolean(backupKey) } };
});
ipcMain.handle('settings:save', (event, payload) => {
  if (!settingsSenderOk(event)) return { ok: false, error: 'UNTRUSTED_RENDERER' };
  try {
    const fresh = settingsStore.load(app);
    // One counter for reading and writing: guessing the PIN is not cheaper just because it is the save button.
    if (settingAttempts.until > Date.now()) return { ok: false, error: 'محاولات كثيرة، انتظر دقيقة.' };
    if (fresh.adminPinHash) {
      if (!settingsStore.verifyPin(String(payload?.pin || ''), fresh.adminPinHash)) {
        if (++settingAttempts.count >= 5) { settingAttempts.until = Date.now() + 60000; settingAttempts.count = 0; }
        return { ok: false, error: 'رمز المسؤول غير صحيح.' };
      }
      settingAttempts.count = 0;
    } else {
      // A machine with no PIN yet accepts exactly one thing: the PIN that creates it. Before this, the first person to
      // open this screen could set a PIN and repoint cloudApiUrl and the device token in the same save, which handed
      // them the branch's data. The screen already offers this as "إنشاء رمز المسؤول" with no other values.
      const wanted = String(payload?.newPin || '');
      if (wanted.length < 6) return { ok: false, error: 'الجهاز ده لسه من غير رمز مسؤول. حدّد رمزًا (6 خانات على الأقل) الأول.' };
      const values = payload?.values || {};
      const changed = Object.keys(values).filter((key) => {
        const value = values[key];
        if (value === undefined || value === null || value === '') return false;
        return String(value) !== String(fresh?.[key] ?? '');
      });
      if (changed.length) return { ok: false, error: 'أول مرة: احفظ رمز المسؤول لوحده، وبعدها عدّل بقية الإعدادات.' };
    }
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
ipcMain.handle('settings:pick-folder', async (event) => {
  if (!settingsSenderOk(event)) return null;
  const result = await dialog.showOpenDialog(settingsWin, { properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? null : result.filePaths[0];
});
/** Ask the local service something on the settings screen's behalf. The page has no token and no route to the
 *  service, so these two calls went to handlers that did not exist: the printer card stayed empty and the test-print
 *  button disabled itself, printed nothing and re-enabled without a word. */
async function callLocalService(pathname, method = 'GET') {
  const response = await fetch(new URL(pathname, api), {
    method,
    headers: { 'content-type': 'application/json', 'x-branch-token': process.env.BRANCH_LOCAL_TOKEN },
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}
ipcMain.handle('settings:print-status', async (event) => {
  if (!settingsSenderOk(event)) return { ok: false, error: 'UNTRUSTED_RENDERER' };
  try {
    const result = await callLocalService('/v1/print/status');
    if (!result.ok) return { ok: false, error: 'تعذر قراءة حالة الطابعة من الخدمة المحلية.' };
    return { ok: true, status: result.data };
  } catch { return { ok: false, error: 'الخدمة المحلية مش شغالة.' }; }
});
ipcMain.handle('settings:test-print', async (event) => {
  if (!settingsSenderOk(event)) return { ok: false, error: 'UNTRUSTED_RENDERER' };
  try {
    const result = await callLocalService('/v1/print/test', 'POST');
    return result.ok ? { ok: true, result: result.data } : { ok: false, error: result.data?.message || 'فشلت الطباعة التجريبية.' };
  } catch { return { ok: false, error: 'الخدمة المحلية مش شغالة.' }; }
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
// While the local service starts, a window says so. Before this the program simply did not appear for the first
// seconds, and on a slow machine it quit before it ever did.
let splash = null;
function showSplash(text) {
  const body = encodeURIComponent(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><body style="margin:0;height:100vh;display:grid;place-items:center;background:#14261d;color:#e7eee9;font:15px/1.9 Arial,sans-serif;text-align:center"><div><div style="font:800 20px Arial;letter-spacing:2px;margin-bottom:10px">BIGGEST</div><div>${text}</div></div></body></html>`);
  if (splash && !splash.isDestroyed()) { splash.loadURL(`data:text/html;charset=utf-8,${body}`); splash.show(); return; }
  splash = new BrowserWindow({ width: 420, height: 200, frame: false, resizable: false, center: true, backgroundColor: '#14261d', webPreferences: { sandbox: true } });
  splash.loadURL(`data:text/html;charset=utf-8,${body}`);
  splash.show();
}
function closeSplash() { if (splash && !splash.isDestroyed()) splash.close(); splash = null; }
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 900, minHeight: 650, show: false,
    autoHideMenuBar: true, icon: iconPath, backgroundColor: '#f4f5f2',
    // The page fetches each product picture from the local service (preload.cjs reads --branch-api). Without this the
    // address was empty, every mediaUrl came back '', and the catalogue showed no pictures at all.
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.cjs'), additionalArguments: [`--branch-api=${api}`] },
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('close', (event) => { if (tray && !quitting) { event.preventDefault(); win.hide(); } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (!url.startsWith('file://')) event.preventDefault(); });
}

// Two copies of the program - the installed one and a standalone build, or a double click on the icon - both open the
// same database and both bind port 4317, and the second one loses that race after it has already started writing.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { showWindow(); });
}
app.whenReady().then(async () => {
  applyPendingDataMove();
  settingsStore.applyToEnv(currentSettings);
  if (!process.env.BRANCH_LOCAL_TOKEN || process.env.BRANCH_LOCAL_TOKEN.length < 32) {
    // The installer writes this value; it is missing on a machine where the program was copied by hand or the .env was
    // deleted. The sentence says what to do and where, instead of naming a variable to someone who has never seen one.
    await dialog.showMessageBox({
      type: 'warning', title: 'البرنامج محتاج إعداد لمرة واحدة',
      message: 'ملف إعدادات البرنامج ناقص أو تالف، فمش هيقدر يفتح.',
      detail: `شغّل مسطّب البرنامج (Retail Suite Branch Setup) تاني على الجهاز ده — هو بيكتب الملف لوحده.\n\n`
        + `ولو بتفتح نسخة منقولة، الملف المطلوب اسمه .env جنب البرنامج، وفيه BRANCH_LOCAL_TOKEN (32 حرف على الأقل).\n`
        + `مسار بيانات البرنامج: ${currentSettings.dataDir || app.getPath('userData')}`,
      buttons: ['حسنًا'],
    });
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
  const startServiceAndWait = async () => {
    showSplash('جارٍ تشغيل خدمة الفرع…');
    try {
      await waitForServer();
      return true;
    } catch (error) {
      closeSplash();
      const { response } = await dialog.showMessageBox({
        type: 'error', title: 'تعذر تشغيل خدمة الفرع', message: 'خدمة الفرع المحلية ما اشتغلتش في الوقت المتوقع.',
        detail: `${error.message}\n\nالبرنامج سجّل التفاصيل في service.log. جرّب تاني، ولو بتتكرر ابعت لنا الملف ده.`,
        buttons: ['حاول تاني', 'إغلاق البرنامج'], defaultId: 0, cancelId: 1,
      });
      if (response !== 0) return false;
      try { server?.kill(); } catch {}
      server = startService(logStream);
      server.on('exit', (code) => { if (!quitting && code !== 0) dialog.showMessageBox({ type: 'error', title: 'توقفت خدمة الفرع', message: `تم إيقاف الخدمة المحلية برمز ${code ?? 'غير معروف'}.` }); });
      return startServiceAndWait();
    }
  };
  try {
    if (!await startServiceAndWait()) { quitting = true; app.quit(); return; }
    closeSplash();
    createWindow();
    const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
    tray = new Tray(icon);
    tray.setToolTip('BIGGEST · برنامج الفرع');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'فتح البرنامج', click: showWindow },
      { label: 'إعدادات البرنامج (للمسؤول)', click: openSettings },
      { type: 'separator' },
      { label: 'إغلاق البرنامج', click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on('double-click', showWindow);
  } catch (error) {
    closeSplash();
    await dialog.showMessageBox({ type: 'error', title: 'تعذر تشغيل الفرع', message: error.message });
    quitting = true; app.quit();
  }
});
app.on('before-quit', () => { quitting = true; if (server && !server.killed) server.kill(); if (tray) tray.destroy(); });
app.on('window-all-closed', () => {});
