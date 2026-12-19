// The local server as its own program: the same Express service (`dist/index.js`), the same
// 127.0.0.1 admin page, in a window with a tray icon and start-with-Windows. Nothing about the
// service changes: same config file in ProgramData, same PostgreSQL and pg_dump requirements.
const { app, BrowserWindow, Tray, Menu, nativeImage, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CONFIG_DIR = process.platform === 'win32'
  ? path.join(process.env.PROGRAMDATA || path.join(os.homedir(), 'AppData', 'Local'), 'BIGGEST', 'server-agent')
  : path.join(os.homedir(), '.config', 'BIGGEST', 'server-agent');
const CONFIG_FILE = path.join(CONFIG_DIR, 'server-config.json');

function port() {
  try { const stored = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); if (stored.port) return Number(stored.port); } catch { /* first run */ }
  return Number(process.env.SERVER_AGENT_PORT || 4399);
}

// --background: started by the machine itself (scheduled task at boot) instead of by a person. No
// window, no tray, no dialogs - a dialog nobody can see would hang the start - and everything goes to
// a log file. The Express service is kept alive here, so the machine has the server running even when
// nobody is signed in.
const BACKGROUND = process.argv.includes('--background');

// A start that nobody can see must still leave a trace. This runs before anything else, so the next
// person to look at a machine where the server "did not start" has the first line of the story even if
// the program dies during startup, and even when ProgramData is not writable (it falls back to temp).
function bootstrapLog(message) {
  const line = `${new Date().toISOString()} [bootstrap] ${message}\n`;
  for (const target of [path.join(CONFIG_DIR, 'bootstrap.log'), path.join(os.tmpdir(), 'biggest-server-agent-bootstrap.log')]) {
    try { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.appendFileSync(target, line); return; } catch { /* try the next place */ }
  }
}
// No GPU work is needed for a server, and skipping it avoids GPU failures on a machine with nobody
// signed in. This has to run before the app is ready, not inside whenReady, or Electron throws and the
// service is never started.
if (BACKGROUND) app.disableHardwareAcceleration();
bootstrapLog(`start argv=${JSON.stringify(process.argv.slice(1))} background=${BACKGROUND} config=${CONFIG_FILE} exe=${process.execPath}`);
process.on('uncaughtException', (error) => bootstrapLog(`uncaught: ${error && error.stack ? error.stack : String(error)}`));
process.on('unhandledRejection', (reason) => bootstrapLog(`unhandled rejection: ${String(reason)}`));
let win = null;
let tray = null;
let child = null;
let quitting = false;
let restartDelay = 2000;
let restartTimer = null;

function logLine(message) {
  const line = `${new Date().toISOString()} ${message}\n`;
  try { fs.mkdirSync(CONFIG_DIR, { recursive: true }); fs.appendFileSync(path.join(CONFIG_DIR, 'server-agent.log'), line); } catch { /* logging must never stop the server */ }
  if (!BACKGROUND) console.log(line.trim());
}
const url = () => `http://127.0.0.1:${port()}/`;

async function waitForServer(timeoutMs = 25000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url(), { signal: AbortSignal.timeout(1500) });
      if (response.ok || response.status < 500) return true;
    } catch { /* still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

/**
 * Where the backups go is his decision, not a default buried in ProgramData.
 *
 * On the first start a person can see, the program asks once, with a folder already offered that is not on the same
 * disk as the data when another disk exists - a backup beside the database it protects is not a backup. The answer is
 * written into the config, and the page shows it with the way to change it. Background starts never ask: nobody is
 * there to answer, and a dialog nobody can see would hang the boot.
 */
function chooseBackupFolderOnFirstRun() {
  if (BACKGROUND) return;
  let stored = {};
  try { stored = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { stored = {}; }
  if (stored.backupDirChosen === true) return;
  const dataDir = stored.dataDir || path.join(CONFIG_DIR, 'data');
  const suggestion = (() => {
    const dataDrive = path.parse(path.resolve(dataDir)).root;
    const candidates = ['D:\\', 'E:\\', 'F:\\'];
    for (const drive of candidates) { try { if (fs.existsSync(drive) && drive !== dataDrive) return path.join(drive, 'BIGGEST-Backups'); } catch { /* drive not there */ } }
    return path.join(app.getPath('documents'), 'BIGGEST-Backups');
  })();
  const picked = dialog.showOpenDialogSync({
    title: 'اختر مجلد النسخ الاحتياطي',
    message: 'النسخ الاحتياطية تُحفظ هنا. اختَر قرصًا آخر غير اللي فيه بيانات الفرع لو تقدر.',
    defaultPath: suggestion,
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'احفظ النسخ هنا',
  });
  if (picked && picked[0]) {
    stored.backupDir = picked[0];
    stored.backupDirChosen = true;
    try { fs.mkdirSync(CONFIG_DIR, { recursive: true }); fs.writeFileSync(CONFIG_FILE, JSON.stringify(stored, null, 2), { mode: 0o600 }); } catch { /* the page still shows where it is going */ }
    bootstrapLog(`backup folder chosen: ${picked[0]}`);
  }
}

/**
 * The database the server carries with it.
 *
 * A shop machine will never have PostgreSQL installed by hand, so the installer ships the official portable
 * PostgreSQL and the program runs it itself: initdb once into the data folder with a generated superuser password,
 * then a supervised child process on loopback. Nothing is asked of the person beyond the folder he already chose.
 * His own database, if he has one, always wins: a configured LOCAL_DATABASE_URL is never overwritten.
 */
let pgChild = null;
/** Why the embedded database is not running, in the words the screen shows. Null when it is fine. */
let embeddedFailure = null;
let pgRestartDelay = 3000;

function readConfig() {
  let raw;
  try {
    raw = fs.readFileSync(CONFIG_FILE, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};      // a first start
    bootstrapLog(`config read failed: ${error.message}`);
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed;
  } catch (error) {
    // A settings file that does not parse still holds the backup key and the embedded database password. Writing
    // an "empty" config over it destroys both, and every backup on this machine stops opening. Leave it alone.
    bootstrapLog(`config file is unreadable (${error.message}); it will not be written over`);
    return null;
  }
}
function writeConfig(next) {
  try { fs.mkdirSync(CONFIG_DIR, { recursive: true }); fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2), { mode: 0o600 }); } catch (error) { bootstrapLog(`config write failed: ${error.message}`); }
}
function bundledPgBin() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'pgsql', 'bin') : '',
    path.join(ROOT, 'vendor', 'pgsql', 'bin'),
  ];
  for (const dir of candidates) { if (dir && fs.existsSync(path.join(dir, process.platform === 'win32' ? 'postgres.exe' : 'postgres'))) return dir; }
  return null;
}
function embeddedDbUrl(stored, port) {
  return `postgresql://postgres:${encodeURIComponent(stored.embeddedDbPassword || '')}@127.0.0.1:${port}/postgres`;
}

function ensureEmbeddedDatabase() {
  const stored = readConfig();
  if (!stored) return;                           // unreadable settings: the screen reports it, nothing is overwritten
  if (stored.embeddedDatabase === false) return;
  if (stored.localDatabaseUrl && !String(stored.localDatabaseUrl).includes('127.0.0.1:') ) return; // his own database
  const bin = bundledPgBin();
  if (!bin) { logLine('embedded PostgreSQL is not in this build; the page will ask for a database'); return; }
  const exe = (name) => path.join(bin, process.platform === 'win32' ? `${name}.exe` : name);
  const dataDir = stored.dataDir || path.join(CONFIG_DIR, 'data');
  const pgData = path.join(dataDir, 'pgdata');
  const port = Number(stored.embeddedDbPort || 5433);
  try {
    if (!fs.existsSync(path.join(pgData, 'PG_VERSION'))) {
      const password = crypto.randomBytes(24).toString('hex');
      const pwfile = path.join(os.tmpdir(), `biggest-pg-${Date.now()}.txt`);
      fs.writeFileSync(pwfile, password, { mode: 0o600 });
      fs.mkdirSync(dataDir, { recursive: true });
      const init = require('node:child_process').spawnSync(exe('initdb'),
        ['-D', pgData, '-U', 'postgres', '--auth=scram-sha-256', `--pwfile=${pwfile}`, '-E', 'UTF8', '--locale=C'],
        { encoding: 'utf8', windowsHide: true });
      try { fs.rmSync(pwfile, { force: true }); } catch { /* the password file is deleted below in any case */ }
      if (init.status !== 0) { logLine(`initdb failed: ${(init.stderr || init.stdout || '').slice(0, 400)}`); return; }
      stored.embeddedDbPassword = password;
      logLine(`embedded database created at ${pgData}`);
    }
    if (!stored.embeddedDbPassword) { logLine('embedded database exists but its password is missing from the config; the page asks for a database'); return; }
    // Written before the process is spawned: the password and the URL belong to the database that now exists on disk,
    // and a failed spawn must not lose them.
    stored.embeddedDatabase = true;
    stored.localDatabaseUrl = embeddedDbUrl(stored, port);
    if (!stored.pgDumpPath) stored.pgDumpPath = exe('pg_dump');
    writeConfig(stored);
    startPgProcess(exe('postgres'), pgData, port);
  } catch (error) { logLine(`embedded database setup failed: ${error.message}`); }
}

/**
 * Whether this process is running with an administrator token.
 *
 * PostgreSQL refuses to start under one - «execution of PostgreSQL by a user with administrative permissions is not
 * permitted» - and it exits in about forty milliseconds. That is not a transient failure, so retrying seven times with
 * backoff only turns a clear problem into a silent one. The check is Windows' own mandatory-integrity SID: High
 * (S-1-16-12288) or System (S-1-16-16384) means elevated. The SIDs are language-independent, unlike the tool's text.
 */
function isElevatedWindows() {
  if (process.platform !== 'win32') return false;
  try {
    const out = require('node:child_process').spawnSync('whoami', ['/groups'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    const text = String(out.stdout || '');
    return /S-1-16-(12288|16384)/.test(text);
  } catch { return false; }
}

const ELEVATED_DB_MESSAGE = 'قاعدة البيانات اللي جوه البرنامج مش بتشتغل لما البرنامج يتفتح «كمسؤول» (Run as administrator) — ده منع من PostgreSQL نفسه. اقفل البرنامج وافتحه بشكل عادي، ومش هتحتاج تعمل حاجة تانية.';

function startPgProcess(exePath, pgData, port) {
  const logFile = path.join(CONFIG_DIR, 'postgres.log');
  // An open descriptor, not a stream: a stream has no descriptor yet when spawn reads its stdio, and spawn refuses it.
  let fd = null;
  try { fs.mkdirSync(CONFIG_DIR, { recursive: true }); fd = fs.openSync(logFile, 'a'); } catch { fd = null; }
  // One sentence, said once, instead of seven retries that end in a generic failure.
  if (isElevatedWindows()) {
    embeddedFailure = ELEVATED_DB_MESSAGE;
    logLine('embedded PostgreSQL not started: the program is running elevated, which PostgreSQL refuses');
    // The service is a separate process and the screen is served by it, so the reason travels in the config file.
    try { const current = readConfig(); if (current) { current.embeddedError = ELEVATED_DB_MESSAGE; writeConfig(current); } } catch { /* the dialog and the log still say it */ }
    if (!BACKGROUND) { try { dialog.showMessageBox({ type: 'warning', title: 'شغّل البرنامج بشكل عادي', message: ELEVATED_DB_MESSAGE }); } catch { /* no window yet */ } }
    return;
  }
  pgChild = spawn(exePath, ['-D', pgData, '-p', String(port), '-c', 'listen_addresses=127.0.0.1'], {
    stdio: fd !== null ? ['ignore', fd, fd] : 'ignore', windowsHide: true,
  });
  if (fd !== null) { try { fs.closeSync(fd); } catch { /* the child holds its own copy */ } }
  pgChild.on('exit', (code) => {
    pgChild = null;
    if (quitting) return;
    logLine(`embedded PostgreSQL exited with ${code ?? 'unknown'}; restarting in ${pgRestartDelay} ms`);
    setTimeout(() => { if (!quitting) startPgProcess(exePath, pgData, port); pgRestartDelay = Math.min(pgRestartDelay * 2, 60_000); }, pgRestartDelay);
  });
  logLine(`embedded PostgreSQL starting on 127.0.0.1:${port}`);
}

function stopEmbeddedDatabase() {
  if (!pgChild) return;
  try { if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pgChild.pid), '/T', '/F'], { stdio: 'ignore' }); else pgChild.kill('SIGTERM'); } catch { /* already gone */ }
  pgChild = null;
}

function startServer() {
  // Inside the installer the program lives in app.asar, which is an archive, not a folder: it cannot be a
  // working directory, and a plain Node process cannot run a script from inside it. The service's files
  // are unpacked next to it (see asarUnpack), so the service starts from real files on disk.
  const unpacked = ROOT.includes('app.asar') ? ROOT.replace('app.asar', 'app.asar.unpacked') : ROOT;
  const entry = path.join(unpacked, 'dist', 'index.js');
  if (!fs.existsSync(entry)) {
    logLine(`service entry missing: ${entry}`);
    if (!BACKGROUND) dialog.showMessageBox({ type: 'error', title: 'ملفات البرنامج غير مكتملة', message: 'لم يتم العثور على dist/index.js داخل البرنامج.' });
    return;
  }
  bootstrapLog(`spawning the service: ${entry}`);
  // The service's own words go to its log too. With stdio ignored, a service that dies on a missing
  // module or a bad config left nothing behind but "service exited with 1".
  const serviceLog = fs.createWriteStream(path.join(CONFIG_DIR, 'service-output.log'), { flags: 'a' });
  child = spawn(process.execPath, [entry], {
    cwd: unpacked,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.pipe(serviceLog);
  child.stderr.pipe(serviceLog);
  child.on('error', (error) => bootstrapLog(`the service could not be started: ${error && error.message ? error.message : String(error)}`));
  logLine(`service started (pid ${child.pid})`);
  child.on('exit', (code) => {
    bootstrapLog(`service exited with ${code ?? 'unknown'}`);
    if (quitting) return;
    logLine(`service exited with ${code ?? 'unknown'}`);
    if (!BACKGROUND) {
      dialog.showMessageBox({ type: 'error', title: 'توقفت خدمة النسخ الاحتياطي', message: `توقف السيرفر برمز ${code ?? 'غير معروف'}. افتح السجل من الواجهة أو أعد التشغيل.` });
      return;
    }
    // Nobody is watching in background mode, so the program brings the service back itself, backing
    // off when it keeps dying so a broken configuration cannot spin the machine.
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
      if (quitting) return;
      logLine(`restarting the service after ${restartDelay} ms`);
      startServer();
      restartDelay = Math.min(restartDelay * 2, 60_000);
    }, restartDelay);
  });
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 860, minWidth: 900, minHeight: 640, show: false, autoHideMenuBar: true,
    backgroundColor: '#f4f6f3', title: 'BIGGEST — السيرفر المحلي',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadURL(url());
  win.once('ready-to-show', () => win.show());
  win.on('close', (event) => { if (tray && !quitting) { event.preventDefault(); win.hide(); } });
  win.webContents.setWindowOpenHandler(({ url: target }) => { shell.openExternal(target); return { action: 'deny' }; });
}

// One program per machine. The boot task starts it, and a person double-clicking the shortcut must not
// start a second copy that fights for the port - that copy just wakes the running one.
const singleInstance = app.requestSingleInstanceLock();
app.on('second-instance', () => { if (!BACKGROUND) showWindow(); });

app.whenReady().then(async () => {
  bootstrapLog(`ready: singleInstance=${singleInstance} port=${port()}`);
  if (!singleInstance) { bootstrapLog('another copy is already running; this one exits'); app.quit(); return; }
  if (BACKGROUND) {
    // Started by the machine: run the service and stay out of the way.
    ensureEmbeddedDatabase();
    startServer();
    const ready = await waitForServer();
    logLine(ready ? 'background start: service answering' : 'background start: service did not answer yet');
    return;
  }
  app.setLoginItemSettings({ openAtLogin: true });
  // Before the service starts, so the very first backup it takes already lands where he chose.
  chooseBackupFolderOnFirstRun();
  // And before the service starts, because the service connects to it on its first breath.
  ensureEmbeddedDatabase();
  startServer();
  const ready = await waitForServer();
  if (!ready) {
    await dialog.showMessageBox({ type: 'warning', title: 'السيرفر لم يبدأ بعد', message: 'الخدمة لم تستجب على المنفذ بعد. تقدر تفتح الواجهة وتقرأ السجل، أو تتأكد إن PostgreSQL مثبّت.' });
  }
  createWindow();
  const icon = path.join(ROOT, 'assets', 'brand', 'icon.ico');
  tray = new Tray(fs.existsSync(icon) ? nativeImage.createFromPath(icon) : nativeImage.createEmpty());
  tray.setToolTip('BIGGEST · السيرفر المحلي');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'فتح الواجهة', click: showWindow },
    { label: 'إعادة تشغيل الخدمة', click: () => { quitting = true; try { child?.kill(); } catch {} quitting = false; startServer(); } },
    { type: 'separator' },
    { label: 'إغلاق', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('double-click', showWindow);
});

app.on('before-quit', () => { quitting = true; clearTimeout(restartTimer); try { child?.kill(); } catch {} stopEmbeddedDatabase(); if (tray) tray.destroy(); });
app.on('window-all-closed', () => {});
