// The local server as its own program: the same Express service (`dist/index.js`), the same
// 127.0.0.1 admin page, in a window with a tray icon and start-with-Windows. Nothing about the
// service changes: same config file in ProgramData, same PostgreSQL and pg_dump requirements.
const { app, BrowserWindow, Tray, Menu, nativeImage, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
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

let win = null;
let tray = null;
let child = null;
let quitting = false;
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

function startServer() {
  const entry = path.join(ROOT, 'dist', 'index.js');
  if (!fs.existsSync(entry)) {
    dialog.showMessageBox({ type: 'error', title: 'ملفات البرنامج غير مكتملة', message: 'لم يتم العثور على dist/index.js داخل البرنامج.' });
    return;
  }
  child = spawn(process.execPath, [entry], {
    cwd: ROOT,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_ENV: 'production' },
    stdio: 'ignore',
    windowsHide: true,
  });
  child.on('exit', (code) => {
    if (!quitting) dialog.showMessageBox({ type: 'error', title: 'توقفت خدمة النسخ الاحتياطي', message: `توقف السيرفر برمز ${code ?? 'غير معروف'}. افتح السجل من الواجهة أو أعد التشغيل.` });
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

app.whenReady().then(async () => {
  app.setLoginItemSettings({ openAtLogin: true });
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

app.on('before-quit', () => { quitting = true; try { child?.kill(); } catch {} if (tray) tray.destroy(); });
app.on('window-all-closed', () => {});
