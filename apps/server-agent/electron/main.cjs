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
/**
 * The two secrets the server refuses to start without, created if they are not there yet.
 *
 * The program writes the settings file before the server process exists (the database URL has to be in it), and the
 * server treats a settings file that exists but has no backup key as a damaged one: it stops, because generating a
 * fresh key would make every backup on that machine unreadable. Together that was a first run that wrote a file the
 * server then refused to read - the server exited with 1 within half a second and the screen had nothing behind it.
 * A key that is absent or shorter than the server's own minimum cannot have written a backup, so filling it in
 * cannot orphan one.
 */
function ensureServerSecrets(stored) {
  const filled = [];
  for (const key of ['backupEncryptionKey', 'apiToken']) {
    if (!stored[key] || String(stored[key]).length < 32) {
      stored[key] = crypto.randomBytes(32).toString('hex');
      filled.push(key);
    }
  }
  if (filled.length) bootstrapLog(`created the settings the server needs to start: ${filled.join(', ')}`);
  return stored;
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
    writeConfig(ensureServerSecrets(stored));
    startEmbeddedDatabase(bin, exe, pgData, port);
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

/**
 * The database, as a Windows service of its own.
 *
 * PostgreSQL refuses to run under an administrative token, and the program itself runs as SYSTEM so it is there
 * before anyone signs in. A separate service under NETWORK SERVICE is a standard account by construction: no local
 * account to create, no password to carry, no "log on as a batch job" right to grant. The program only asks the
 * service to run and then talks to it on loopback.
 *
 * Nothing here uses PowerShell: an installer-built program is 32-bit on Windows, and the cmdlets that create
 * accounts live in a module the 32-bit shell does not have. `pg_ctl`, `sc` and `icacls` are plain programs and are
 * the same in either bitness.
 */
const PG_SERVICE_NAME = 'biggest-pg';
/** NETWORK SERVICE by SID: the name is localised, the SID is not. */
const NETWORK_SERVICE_SID = '*S-1-5-20';

function runProgram(file, args, timeout = 60000) {
  return require('node:child_process').spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout });
}
function sleepMs(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* best effort */ } }

/** The data folder belongs to the account the service runs as; the files initdb wrote belong to whoever ran it. */
function grantDataFolder(pgData) {
  const r = runProgram('icacls', [pgData, '/grant', `${NETWORK_SERVICE_SID}:(OI)(CI)F`, '/T', '/C', '/Q'], 300000);
  if (r.status !== 0) logLine(`icacls on the data folder failed: ${(r.stderr || r.stdout || '').slice(0, 300)}`);
  else logLine('the data folder is writable by the account the database service runs as');
}

/** absent, or the state Windows reports: RUNNING, STOPPED, START_PENDING, ... */
function serviceState(name) {
  const r = runProgram('sc', ['query', name], 30000);
  if (r.status !== 0) return 'absent';
  const m = /STATE\s*:\s*\d+\s+([A-Z_]+)/i.exec(String(r.stdout || ''));
  return m ? m[1].toUpperCase() : 'unknown';
}

function registerPgService(pgCtl, pgData, port) {
  const options = `-p ${port} -c listen_addresses=127.0.0.1`;
  const reg = runProgram(pgCtl, ['register', '-N', PG_SERVICE_NAME, '-D', pgData, '-S', 'auto',
    '-U', 'NT AUTHORITY\\NetworkService', '-o', options], 120000);
  if (reg.status === 0) {
    logLine(`registered the database service ${PG_SERVICE_NAME} (runs as NETWORK SERVICE)`);
    return true;
  }
  // pg_ctl asks for a password in some builds even for a built-in account. The SCM entry it would have written is
  // one `sc create` away, and that one never asks: a built-in service account has no password to give.
  logLine(`pg_ctl register did not take: ${(reg.stderr || reg.stdout || '').slice(0, 200)}; registering with sc`);
  const binPath = `"${pgCtl}" runservice -N "${PG_SERVICE_NAME}" -D "${pgData}" -w -o "${options}"`;
  const created = runProgram('sc', ['create', PG_SERVICE_NAME, 'binPath=', binPath,
    'obj=', 'NT AUTHORITY\\NetworkService', 'start=', 'auto', 'DisplayName=', 'BIGGEST Local Database'], 60000);
  if (created.status !== 0) {
    logLine(`sc create failed: ${(created.stderr || created.stdout || '').slice(0, 300)}`);
    return false;
  }
  logLine(`registered the database service ${PG_SERVICE_NAME} with sc (runs as NETWORK SERVICE)`);
  return true;
}

function startEmbeddedDatabase(bin, exe, pgData, port) {
  if (process.platform !== 'win32') { startPgProcess(exe('postgres'), pgData, port); return; }
  try {
    const pgCtl = exe('pg_ctl');
    grantDataFolder(pgData);
    let state = serviceState(PG_SERVICE_NAME);
    if (state === 'absent' && !registerPgService(pgCtl, pgData, port)) {
      embeddedFailure = 'خدمة قاعدة البيانات مش متسجلة على الجهاز ده. أعد تثبيت البرنامج.';
      return;
    }
    if (state !== 'RUNNING') {
      const started = runProgram('sc', ['start', PG_SERVICE_NAME], 120000);
      // 1056 is "an instance is already running", which is the state we wanted anyway.
      if (started.status !== 0 && !/1056/.test(String(started.stdout || '') + String(started.stderr || ''))) {
        logLine(`starting the database service failed: ${(started.stderr || started.stdout || '').slice(0, 300)}`);
      }
    }
    // A service that is "running" is not a database that answers: poll pg_isready rather than believe the SCM.
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const ready = runProgram(exe('pg_isready'), ['-h', '127.0.0.1', '-p', String(port), '-U', 'postgres'], 15000);
      if (ready.status === 0) {
        embeddedFailure = null;
        // The health endpoint reports the reason from the settings file, and an old build could have written one
        // there. A database that answers must not keep reporting yesterday's failure.
        try { const current = readConfig(); if (current && current.embeddedError) { delete current.embeddedError; writeConfig(current); } } catch { /* the answer is the evidence */ }
        logLine(`database service ${PG_SERVICE_NAME} answers on 127.0.0.1:${port}`);
        return;
      }
      sleepMs(1500);
    }
    embeddedFailure = 'خدمة قاعدة البيانات متسجلة بس مش بتستجيب. شوف Services → biggest-pg.';
    logLine(`database service ${PG_SERVICE_NAME} did not answer on 127.0.0.1:${port}`);
  } catch (error) {
    logLine(`embedded database service failed: ${error.message}`);
  }
}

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

/**
 * Why the program's own service died, in one block, the first time it dies.
 *
 * "service exited with 1" on a shop PC is a screen with no server behind it and no way to ask what happened. The
 * answer is in four places - its own output, the port, the folders it writes to, and the settings it reads - so
 * the program writes all four down as soon as it sees the exit, instead of leaving the next person to guess.
 */
function diagnoseServiceExit(code) {
  const lines = [`service diagnostic: exit=${code ?? 'unknown'}`];
  try {
    const out = path.join(CONFIG_DIR, 'service-output.log');
    if (fs.existsSync(out)) {
      const text = fs.readFileSync(out, 'utf8').split(/\r?\n/).filter(Boolean);
      lines.push(`service-output.log (last 50 of ${text.length}):`);
      for (const line of text.slice(-50)) lines.push(`  ${line}`);
    } else lines.push('service-output.log: missing');
  } catch (error) { lines.push(`service-output.log unreadable: ${error.message}`); }
  try {
    const r = runProgram('netstat', ['-ano', '-p', 'TCP'], 20000);
    const busy = String(r.stdout || '').split(/\r?\n/).filter((line) => /:4399\s/.test(line));
    lines.push(`port 4399: ${busy.length ? busy.join(' | ') : 'free'}`);
  } catch (error) { lines.push(`port check failed: ${error.message}`); }
  for (const dir of [CONFIG_DIR, path.join(CONFIG_DIR, 'data')]) {
    try {
      fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK);
      lines.push(`${dir}: readable and writable`);
    } catch (error) { lines.push(`${dir}: ${error.code || error.message}`); }
  }
  try {
    const cfg = readConfig();
    if (!cfg) lines.push('server-config.json: unreadable');
    else {
      const missing = ['localDatabaseUrl', 'embeddedDbPassword', 'backupEncryptionKey', 'apiToken', 'port'].filter((key) => !cfg[key]);
      lines.push(`server-config.json: ${missing.length ? `missing ${missing.join(', ')}` : 'complete'}`);
      lines.push(`database url host: ${String(cfg.localDatabaseUrl || '').replace(/:[^:@/]*@/, ':***@')}`);
    }
  } catch (error) { lines.push(`config check failed: ${error.message}`); }
  for (const line of lines) logLine(line);
  try { fs.writeFileSync(path.join(CONFIG_DIR, 'service-diagnostic.log'), lines.join('\n') + '\n'); } catch { /* the log above still has it */ }
}

/**
 * Whether something is already listening on the program's port.
 *
 * netstat rather than a connect: this runs before the window exists and must not wait on anything. The address is
 * loopback only, which is the only place this program ever listens.
 */
function portAlreadyServing() {
  try {
    const cfg = readConfig() || {};
    const port = Number(cfg.port || 4399);
    const r = runProgram('netstat', ['-ano', '-p', 'TCP'], 15000);
    const listening = String(r.stdout || '').split(/\r?\n/).some((line) => line.includes(`:${port} `) && /LISTENING/i.test(line));
    return listening;
  } catch { return false; }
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
  // The server may already be running: on a shop machine the boot task starts it with no Electron around it, and a
  // person opening the program must not start a second copy that fights it for the port. If the port already
  // answers, the program is only the window.
  if (portAlreadyServing()) {
    logLine('the server is already running on this machine; this window will use it');
    bootstrapLog('service not spawned: the port already answers');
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
    if (code !== 0 && code !== null) diagnoseServiceExit(code);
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
