// The till's local service (127.0.0.1:4317) as a standalone program: same service, same database,
// same settings file as the branch program. The cashier app keeps starting its own copy exactly as
// before; this one is an addition for a machine that should run the service without the till UI.
const { app, BrowserWindow, Tray, Menu, nativeImage, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const settingsStore = require('../settings.cjs');

const ROOT = path.join(__dirname, '..');
let settings = settingsStore.load(app);
settingsStore.applyToEnv(settings);
const api = `http://127.0.0.1:${process.env.BRANCH_PORT || 4317}`;

let child = null;
let win = null;
let tray = null;
let quitting = false;

function start() {
  const entry = path.join(ROOT, 'dist', 'server.js');
  if (!fs.existsSync(entry)) {
    dialog.showMessageBox({ type: 'error', title: 'ملفات غير مكتملة', message: 'لم يتم العثور على dist/server.js.' });
    return;
  }
  const proc = spawn(process.execPath, [entry], { cwd: ROOT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_ENV: 'production' }, stdio: 'ignore', windowsHide: true });
  child = proc;
  // Only the service that is still the current one reports a crash. «إعادة تشغيل الخدمة» kills the old process and
  // starts a new one in the same click, so without this check every deliberate restart ended with an error box saying
  // the service had stopped - over a service that was already running again.
  proc.on('exit', (code) => {
    if (quitting || child !== proc) return;
    dialog.showMessageBox({ type: 'error', title: 'توقفت خدمة الفرع', message: `توقفت الخدمة المحلية برمز ${code ?? 'غير معروف'}.` });
  });
}

async function status() {
  try {
    const response = await fetch(`${api}/v1/summary`, { headers: { 'x-branch-token': process.env.BRANCH_LOCAL_TOKEN || '' }, signal: AbortSignal.timeout(3000) });
    const body = await response.json();
    return { ok: response.ok, body };
  } catch (error) { return { ok: false, body: { message: String(error?.message || error) } }; }
}

function page() {
  return `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">
<body style="font-family:'Segoe UI',Tahoma,Arial;background:#f4f6f3;color:#1b2a21;padding:28px">
<h2 style="margin:0 0 6px">BIGGEST — خدمة الفرع المحلية</h2>
<p style="color:#6a7c70;margin:0 0 18px">تعمل في الخلفية. برنامج الكاشير يستخدم نفس الخدمة ونفس قاعدة البيانات.</p>
<p>العنوان: <b dir="ltr">${api}</b></p><p>مكان البيانات: <b dir="ltr">${settings.dataDir}</b></p>
<p id="state">جارٍ الفحص…</p>
<script>fetch('${api}/v1/summary',{headers:{'x-branch-token':'${process.env.BRANCH_LOCAL_TOKEN || ''}'}}).then(r=>r.json()).then(j=>{document.getElementById('state').textContent='الخدمة تعمل · '+JSON.stringify(j).slice(0,200)}).catch(e=>{document.getElementById('state').textContent='لا تستجيب: '+e.message})</script>
</body></html>`)}`;
}

function showWindow() {
  if (!win) {
    win = new BrowserWindow({ width: 760, height: 460, autoHideMenuBar: true, title: 'خدمة الفرع المحلية', backgroundColor: '#f4f6f3',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    win.loadURL(page());
    win.on('close', (event) => { if (tray && !quitting) { event.preventDefault(); win.hide(); } });
    win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

app.whenReady().then(() => {
  app.setLoginItemSettings({ openAtLogin: true });
  start();
  const icon = path.join(ROOT, 'assets', 'brand', 'icon.ico');
  tray = new Tray(fs.existsSync(icon) ? nativeImage.createFromPath(icon) : nativeImage.createEmpty());
  tray.setToolTip('BIGGEST · خدمة الفرع المحلية');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'حالة الخدمة', click: showWindow },
    { label: 'فتح في المتصفح', click: () => shell.openExternal(api) },
    { label: 'إعادة تشغيل الخدمة', click: () => { quitting = true; try { child?.kill(); } catch {} quitting = false; start(); } },
    { type: 'separator' },
    { label: 'إغلاق', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('double-click', showWindow);
  showWindow();
  void status();
});
app.on('before-quit', () => { quitting = true; try { child?.kill(); } catch {} if (tray) tray.destroy(); });
app.on('window-all-closed', () => {});
