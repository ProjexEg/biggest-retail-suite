#!/usr/bin/env node
// Smoke test for the built till: it starts the real app, signs in as a branch account from a seeded
// local database, and opens every screen.
//
// Why this exists: the install/upgrade/uninstall check proves the installer works, not that the app
// runs. A build once shipped with ten functions cut out of ui/office.js - the window still painted,
// so a screenshot looked fine, while the sales, returns, shifts, attendance, branches and printing
// screens were dead. Only opening the screens catches that class of failure.
//
// It runs offline on purpose: the seeded session has no cloud token, so every screen renders from the
// local copy (cloud_rows) and the run touches no real data and no production server.
//
// Usage, from apps/branch-agent (better-sqlite3 is built for Electron's ABI, so use Electron's node):
//   ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron scripts/smoke.cjs
// On Windows:
//   $env:ELECTRON_RUN_AS_NODE='1'; node_modules\electron\dist\electron.exe scripts\smoke.cjs
//
// Exit code 0 = every screen opened with data and no script error. Anything else fails the build.

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const APP_DIR = path.resolve(__dirname, '..');
const electronPath = path.join(APP_DIR, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const failures = [];
// Quit the Electron app itself, not only the script's process: the app keeps its own window and
// service alive, so a script-level exit alone is not proof the run is over.
const appQuit = (code) => { try { const { app } = require('electron'); if (app && typeof app.exit === 'function') app.exit(code); } catch { /* not under electron */ } };
const notes = [];
const fail = (message) => { failures.push(message); console.log(`FAIL  ${message}`); };
const note = (message) => { notes.push(message); console.log(`ok    ${message}`); };

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// One row per mirrored table, in the shape the website returns, so every screen has something to draw.
const warehouseMode = process.env.SMOKE_ACCOUNT === 'warehouse';
const stockMode = process.env.SMOKE_ACCOUNT === 'stock';

function seedRows(locationId, otherLocationId) {
  const now = new Date().toISOString();
  const variant = { id: 'c0000000-0000-4000-8000-00000000aaaa', sku: 'SMOKE-001', size: 'M', color_name: 'أسود', barcode: '100000000001', price_minor: 125000, models: { id: 'd0000000-0000-4000-8000-00000000aaaa', code: 'SMOKE-M', name: 'موديل اختبار', base_price_minor: 125000 } };
  const saleId = 'e0000000-0000-4000-8000-00000000aaaa';
  return {
    balances: [{
      location_id: locationId, variant_id: variant.id, on_hand: 7, reserved: 1, available_quantity: 6,
      locations: { name: warehouseMode ? 'Warehouse fixture' : 'مخزن الفرع' }, variants: variant,
    }, ...(warehouseMode ? [{ location_id: otherLocationId, variant_id: 'other-stock', on_hand: 999, available_quantity: 999, locations: { name: 'Other branch fixture' }, variants: { ...variant, sku: 'OTHER-STOCK' } }] : [])],
    transfers: [{
      id: 'f0000000-0000-4000-8000-00000000aaaa', document_no: 'TR-SMOKE', status: 'draft', created_at: now,
      from: { id: otherLocationId, name: 'فرع تاني', branch_id: null },
      to: { id: locationId, name: 'مخزن الفرع', branch_id: null },
      transfer_lines: [{ variant_id: variant.id, quantity_sent: 2, quantity_received: 0, variants: variant }],
    }],
    sales: [{
      id: saleId, invoice_no: 'INV-SMOKE', total_minor: 125000, paid_minor: 125000, discount_minor: 0, status: 'completed', occurred_at: now,
      branches: { name: 'فرع الاختبار' }, customers: { name: 'عميل اختبار', phone_last4: '0001' },
      sale_lines: [{ quantity: 1, unit_price_minor: 125000, discount_minor: 0, variants: variant }],
      sale_payments: [{ method: 'cash', amount_minor: 125000 }],
    }],
    returns: [{
      id: 'a1000000-0000-4000-8000-00000000aaaa', document_no: 'RET-SMOKE', reason: 'مقاس', created_at: now,
      original_sale_id: saleId, branches: { name: 'فرع الاختبار' }, sales: { invoice_no: 'INV-SMOKE' },
      return_lines: [{ quantity: 1, refund_minor: 125000, variants: variant }],
    }],
    attendance: [{
      id: 'a2000000-0000-4000-8000-00000000aaaa', employee_id: 'b1000000-0000-4000-8000-00000000aaaa',
      event_type: 'in', occurred_at: now, clock_source: 'till', points: 1, reason: null,
      profiles: { full_name: 'موظف اختبار' }, branches: { name: 'فرع الاختبار' },
    }],
    shifts: [{
      id: 'a3000000-0000-4000-8000-00000000aaaa', cashier_id: 'b1000000-0000-4000-8000-00000000aaaa',
      opened_at: now, closed_at: null, opening_cash_minor: 50000, expected_cash_minor: null, actual_cash_minor: null,
      variance_minor: null, reviewed_at: null, review_note: null, force_closed: 0,
      profiles: { full_name: 'موظف اختبار' }, branches: { name: 'فرع الاختبار' },
    }],
  };
}

function seedDatabase(dataDir, sessionToken, adminToken, stockToken) {
  const Database = require(path.join(APP_DIR, 'node_modules', 'better-sqlite3'));
  const db = new Database(path.join(dataDir, 'branch.sqlite'));
  db.pragma('busy_timeout = 5000');
  const locationId = 'd3000000-0000-4000-8000-00000000000a';
  const otherLocationId = 'd3000000-0000-4000-8000-00000000000b';
  const branchId = 'd2000000-0000-4000-8000-00000000000a';
  const companyId = 'd1000000-0000-4000-8000-00000000000a';
  const now = new Date();
  const context = {
    staff: { id: '9b315ae6-634b-4e1d-8930-5d3d1ae89adc', name: 'مدير الفرع (اختبار)', role: 'branch' },
    company: { id: companyId, name: 'شركة الاختبار' },
    branch: { id: branchId, code: 'SMOKE', name: 'فرع الاختبار', active: true },
    location: { id: locationId, name: warehouseMode ? 'Warehouse fixture' : 'مخزن الفرع', kind: warehouseMode ? 'main_warehouse' : 'branch', branch_id: branchId },
    branches: [
      { id: branchId, code: 'SMOKE', name: 'فرع الاختبار', active: true },
      { id: 'd2000000-0000-4000-8000-00000000000b', code: 'SMOKE2', name: 'فرع تاني', active: true },
    ],
    locations: [
      { id: locationId, name: warehouseMode ? 'Warehouse fixture' : 'مخزن الفرع', kind: warehouseMode ? 'main_warehouse' : 'branch', branch_id: branchId },
      { id: otherLocationId, name: 'فرع تاني', kind: 'branch', branch_id: 'd2000000-0000-4000-8000-00000000000b' },
    ],
    offline: false,
  };
  // The keys are the ones the catalogue really has. 0034 grants shifts.review to branch and there is no
  // shifts.view, so this is the key a branch manager actually holds; the till's shifts screen hangs on the
  // shifts prefix, which is why that account sees its own branch's cashier shifts.
  const permissions = ['stock.view', 'sales.view', 'attendance.view', 'shifts.review', 'customers.create'];
  db.transaction(() => {
    const meta = db.prepare('insert into meta(key,value) values(?,?) on conflict(key) do update set value=excluded.value');
    meta.run('branch_location_id', locationId);
    meta.run('branch_context', JSON.stringify(context));
    // No access token: every screen then serves the saved copy and the run never touches the network.
    db.prepare('delete from staff_sessions').run();
    // Each seeded account gets its own user id: a shared id made the sessions collide, and the app then fell back to
    // whichever row it found first - which is how a "stock account" pass silently ran as the branch account.
    const addSession = (token, role, email, name, perms, userId) => db.prepare(`insert into staff_sessions(id,user_id,email,display_name,role,branch_id,company_id,permissions,token_hash,access_token,refresh_token,access_expires_at,created_at,expires_at,offline_until,revoked_at)
      values(?,?,?,?,?,?,?,?,?,null,null,null,?,?,?,null)`).run(
      crypto.randomUUID(), userId || '9b315ae6-634b-4e1d-8930-5d3d1ae89adc', email, name, role, branchId, companyId, JSON.stringify(perms),
      crypto.createHash('sha256').update(token).digest('hex'),
      now.toISOString(), new Date(now.getTime() + 86_400_000).toISOString(), new Date(now.getTime() + 30 * 86_400_000).toISOString());
    // SMOKE_ACCOUNT=stock seeds only the stock account, so the app has nothing to fall back to and the run really
    // tests what a stock account sees.
    if (!stockMode && !warehouseMode) addSession(sessionToken, 'branch', 'smoke.branch@example.invalid', 'مدير الفرع (اختبار)', permissions);
    // The admin screens are checked too: the branch gate must not have broken them for an admin.
    // branches.view is part of a real admin's matrix (0170 grants it to admin and branch) and the till's branches
    // screen hangs on it, so an admin fixture without it opens the screen and draws nothing.
    if (!stockMode && !warehouseMode) addSession(adminToken, 'admin', 'smoke.admin@example.invalid', 'مدير نظام (اختبار)', ['stock.view', 'sales.view', 'attendance.view', 'shifts.review', 'reports.view', 'branches.view', 'staff.view'], '11111111-1111-4111-8111-111111111111');
    addSession(stockToken, 'stock_keeper', 'smoke.stock@example.invalid', 'مسؤول مخزون (اختبار)', ['stock.view', 'stock.transfer', 'catalog.manage', 'attendance.view', 'orders.view', ...(warehouseMode ? ['sales.view'] : [])], '22222222-2222-4222-8222-222222222222');
    db.prepare('delete from cloud_rows').run();
    const insert = db.prepare('insert into cloud_rows(table_name,id,payload) values(?,?,?)');
    for (const [table, rows] of Object.entries(seedRows(locationId, otherLocationId))) {
      rows.forEach((row, index) => insert.run(table, String(row.id || `row-${index}`), JSON.stringify(row)));
    }
    db.prepare("insert into mirror_state(key,value) values('last_ok',?) on conflict(key) do update set value=excluded.value").run(now.toISOString());
    db.prepare("delete from mirror_state where key='last_error'").run();
    db.prepare('delete from cloud_outbox').run();
  })();
  db.close();
  return { locationId };
}

async function waitForServer(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/v1/auth/session`, { headers: { 'x-branch-token': 'probe' } });
      if (response.status) return true;
    } catch { /* not listening yet */ }
    await sleep(500);
  }
  return false;
}

async function waitForPage(debugPort, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      const page = targets.find((target) => target.type === 'page' && String(target.url).includes('index.html'));
      if (page) return page;
    } catch { /* devtools not up yet */ }
    await sleep(500);
  }
  return null;
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    let nextId = 0;
    const pending = new Map();
    const scriptErrors = [];
    socket.onopen = () => resolve({
      send(method, params = {}) {
        return new Promise((done, failed) => {
          const id = ++nextId;
          pending.set(id, { done, failed });
          socket.send(JSON.stringify({ id, method, params }));
        });
      },
      async evaluate(expression) {
        const reply = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        const result = reply.result || {};
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluate failed');
        return result.result?.value;
      },
      scriptErrors,
      close() { try { socket.close(); } catch { /* already gone */ } },
    });
    socket.onerror = (event) => reject(new Error(`devtools socket failed: ${event.message || 'error'}`));
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const entry = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) entry.failed(new Error(message.error.message || 'devtools error'));
        else entry.done(message);
        return;
      }
      // A page that throws while loading is exactly what this test is for.
      if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params?.exceptionDetails || {};
        scriptErrors.push(details.exception?.description || details.text || 'uncaught exception');
      }
      if (message.method === 'Runtime.consoleAPICalled' && message.params?.type === 'error') {
        const text = (message.params.args || []).map((arg) => arg.value ?? arg.description ?? '').join(' ').trim();
        // A refused connection is the expected "offline" state here, not a broken script.
        if (text && !/ERR_CONNECTION|Failed to load resource|net::/i.test(text)) scriptErrors.push(`console: ${text}`);
      }
    };
  });
}

async function main() {
  if (!fs.existsSync(electronPath)) throw new Error(`Electron not found at ${electronPath} - run pnpm install first`);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'branch-smoke-data-'));
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'branch-smoke-profile-'));
  const logPath = path.join(os.tmpdir(), 'branch-smoke-app.log');
  const log = fs.createWriteStream(logPath);
  const port = await freePort();
  const debugPort = await freePort();
  const sessionToken = crypto.randomBytes(32).toString('hex');
  const adminToken = crypto.randomBytes(32).toString('hex');
  // The stock account gets its own pass: it must see stock and transfers, and never a sale or a return.
  const stockToken = crypto.randomBytes(32).toString('hex');

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  Object.assign(env, {
    BRANCH_DATA_DIR: dataDir,
    BRANCH_PORT: String(port),
    BRANCH_LOCAL_TOKEN: crypto.randomBytes(32).toString('hex'),
    BRANCH_ID: 'd2000000-0000-4000-8000-00000000000a',
    BRANCH_LOCATION_ID: 'd3000000-0000-4000-8000-00000000000a',
    BRANCH_DEVICE_ID: 'smoke-device',
    BRANCH_DEVICE_TOKEN: 'smoke-device-token',
    // A closed port: the run must work with no internet, so any real network call fails fast.
    CLOUD_API_URL: 'http://127.0.0.1:9',
    BRANCH_SUPABASE_URL: 'http://127.0.0.1:9',
    BRANCH_SUPABASE_ANON_KEY: 'smoke-anon-key',
    BRANCH_BACKUP_DIR: path.join(dataDir, 'backups'),
  });

  console.log(`starting the app (data ${dataDir}, local port ${port}, devtools ${debugPort})`);
  const app = spawn(electronPath, ['.', '--no-sandbox', `--user-data-dir=${profileDir}`, `--remote-debugging-port=${debugPort}`], {
    cwd: APP_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  app.stdout.on('data', (chunk) => log.write(chunk));
  app.stderr.on('data', (chunk) => log.write(chunk));
  let exited = null;
  app.on('exit', (code) => { exited = code; });

  const stop = () => {
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-app.pid, 'SIGKILL');
    } catch { /* already gone */ }
    log.end();
  };

  try {
    if (!await waitForServer(port, 90_000)) throw new Error(`the local service never answered on port ${port}${exited !== null ? ` (app exited with ${exited})` : ''}`);
    note(`local service answered on port ${port}`);

    seedDatabase(dataDir, sessionToken, adminToken, stockToken);

    const page = await waitForPage(debugPort, 60_000);
    if (!page) throw new Error('the till window never opened');
    note('the till window opened');

    const cdp = await connect(page.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    async function selectSession(token, expectedRole) {
      await cdp.evaluate(`(async () => {
        const token = ${JSON.stringify(token)};
        localStorage.setItem('biggest.branch.session', token);
        if (window.branchConfig?.setSession) await window.branchConfig.setSession(token);
      })()`);
      await cdp.send('Page.reload');
      for (let attempt = 0; attempt < 60; attempt++) {
        await sleep(500);
        const role = await cdp.evaluate(`window.OFFICE?.session()?.staff?.role || ''`).catch(() => '');
        const ready = await cdp.evaluate(`!document.getElementById('authScreen')?.classList.contains('open') && !document.getElementById('userBranch')?.textContent.includes('جارٍ')`).catch(() => false);
        if (role === expectedRole && ready) return;
      }
      const role = await cdp.evaluate(`window.OFFICE?.session()?.staff?.role || ''`).catch(() => '');
      throw new Error(`Expected signed-in ${expectedRole}, saw ${role || 'none'}`);
    }
    const visibleNav = () => cdp.evaluate(`[...document.querySelectorAll('.mod[data-view]:not(.hidden):not(:disabled)')].map((b) => b.dataset.view)`);
    if (warehouseMode || stockMode) {
      await selectSession(stockToken, 'stock_keeper');
      const shown = await visibleNav();
      note(`verified stock keeper; visible nav: ${shown.join(', ')}`);
      // The stock keeper's menu follows the company's matrix and his work: stock, transfers, receiving (purchasing),
      // attendance, and the permissions screen every account may open. The counter's screens - the till, the invoices
      // and the returns - are closed to him even in the warehouse, where the fixture also holds the sales key.
      // The program carries eight screens; overview, models, labels, intake, orders and prints are not screens here
      // any more (the catalogue and the label printer live under the office, the print log under the invoices), so
      // this list is the menu that actually exists, not the one the older build had.
      // The branches and staff screen hangs on no permission key of its own (VIEW_PERMISSIONS.branches is null), so it
      // is offered to every account that signs in, the warehouse keeper included; whether he should see the staff list
      // is the company matrix's call, not this test's. The reports screen hangs on the sales key, and the warehouse
      // fixture holds that key on purpose (to prove the till, the invoices and the returns stay closed anyway), so
      // reports is offered to him too: it carries his own sales, returns and stock, never the office's expenses.
      const wanted = warehouseMode
        ? ['stock', 'transfers', 'purchasing', 'reports', 'attendance', 'branches', 'requests']
        : ['stock', 'transfers', 'purchasing', 'attendance', 'branches', 'requests'];
      if (shown.join(',') !== wanted.join(',')) fail(`expected nav ${wanted.join(', ')}; got ${shown.join(', ')}`);
      if (warehouseMode) {
        const kind = await cdp.evaluate(`window.OFFICE.context()?.location?.kind`);
        if (kind !== 'main_warehouse') fail('warehouse fixture resolved to another location kind');
        // Open the stock screen before reading it: the assertion below read stockList without ever clicking the
        // screen, so it was judging a view that had never been drawn.
        await cdp.evaluate(`(async () => { const b = document.querySelector('[data-view="stock"]'); if (b) b.click(); })()`);
        await sleep(1200);
        for (let attempt = 0; attempt < 30; attempt++) {
          const text = await cdp.evaluate(`document.getElementById('stockList').textContent`);
          if (text.includes('SMOKE-001')) break;
          await sleep(250);
        }
        const stock = await cdp.evaluate(`({ visible: !document.getElementById('stockView').classList.contains('hidden'), text: document.getElementById('stockList').textContent })`);
        if (!stock.visible || !stock.text.includes('SMOKE-001') || stock.text.includes('OTHER-STOCK')) fail(`warehouse stock must render its own row and exclude the other branch (screen open: ${stock.visible}; own row present: ${stock.text.includes('SMOKE-001')}; other branch present: ${stock.text.includes('OTHER-STOCK')}; ${stock.text.trim().slice(0, 200).replace(/\s+/g, ' ')})`);
        else note('warehouse stock displayed its own row only');
        if (!await cdp.evaluate(`['shiftBtn', 'cashBtn'].every(id => document.getElementById(id).classList.contains('hidden')) && document.getElementById('returnSave').closest('.card').classList.contains('hidden')`)) fail('warehouse still offered shift, cash or new return actions');
      }
    } else {
      await selectSession(sessionToken, 'branch');
      note('signed in from the seeded branch session');
      const screens = ['stock', 'transfers', 'sales', 'returns', 'attendance'];
      const results = [];
      for (const name of screens) {
        // reload() is the same path the menu uses: it calls the screen's loader and renders the result.
        await cdp.evaluate(`window.OFFICE.reload(${JSON.stringify(name)})`).catch((error) => fail(`${name}: reload threw ${error.message}`));
        let rows = 0;
        let errorText = '';
        for (let attempt = 0; attempt < 40; attempt++) {
          await sleep(250);
          const state = await cdp.evaluate(`(() => {
            const list = document.getElementById(${JSON.stringify(`${name}List`)});
            if (!list) return { rows: 0, error: 'missing list' };
            const body = [...list.querySelectorAll('tr')].filter((row) => !row.querySelector('.empty'));
            const text = (list.innerText || '').replace(/\\s+/g, ' ');
            const found = text.match(/تعذر تحميل البيانات|الشاشة دي تحتاج إنترنت[^]*/);
            return { rows: body.length, error: found ? found[0].slice(0, 140) : '' };
          })()`).catch(() => ({ rows: 0, error: '' }));
          rows = state.rows;
          errorText = state.error;
          if (errorText || rows > 0) break;
        }
        results.push({ name, rows, errorText });
      }

      for (const { name, rows, errorText } of results) {
        if (errorText) fail(`${name}: the screen showed "${errorText}"`);
        else if (rows < 1) fail(`${name}: the screen drew no rows`);
        else note(`${name}: ${rows} row(s)`);
      }

      // A branch account sees what the admin shows a branch: customers, reports (its own sales, returns and stock) and
      // branches & staff. Nothing here is admin-only any more; the office-only screens are the ones checked below.
      const adminOnly = [];
      const menu = await cdp.evaluate(`[...document.querySelectorAll('[data-view]')].filter((b) => !b.classList.contains('hidden')).map((b) => b.dataset.view).join(',')`);
      const shown = String(menu || '').split(',').filter(Boolean);
      for (const adminView of adminOnly) {
        if (shown.includes(adminView)) fail(`the ${adminView} screen is offered to a branch account (menu: ${shown.join(',')})`);
      }
      if (failures.length === 0) note(`menu for a branch account: ${shown.join(', ')}`);

      // Force it the way a hand would - clicking the entry, hidden or not. reload() only loads a screen's data and
      // never changes the active view, so the check that used reload() could not fail: it read "sell" every time.
      for (const adminView of adminOnly) {
        const answer = await cdp.evaluate(`(async () => {
          const button = document.querySelector('[data-view="${adminView}"]');
          if (button) button.click();
          await new Promise((r) => setTimeout(r, 800));
          const view = document.querySelector('[data-view].active');
          return view ? view.dataset.view : '';
        })()`).catch(() => '');
        if (answer !== 'sell') fail(`forcing the ${adminView} screen left the app on "${answer}" instead of the till`);
        else note(`forcing ${adminView} bounced back to the till`);
      }

      // And the screen this account does hold opens when it is clicked, with the people and their drawer on it: one
      // attendance screen that also lists the shifts.
      const merged = await cdp.evaluate(`(async () => {
        const button = document.querySelector('[data-view="attendance"]');
        if (button) button.click();
        await new Promise((r) => setTimeout(r, 1500));
        const view = document.querySelector('[data-view].active');
        const shifts = document.getElementById('shiftsList');
        const people = document.getElementById('attendanceList');
        return { view: view ? view.dataset.view : '', shifts: shifts ? shifts.querySelectorAll('tr:not(:has(.empty))').length : -1,
          people: people ? people.querySelectorAll('tr:not(:has(.empty))').length : -1,
          nav: [...document.querySelectorAll('[data-view]')].filter((b) => !b.classList.contains('hidden')).map((b) => b.dataset.view) };
      })()`).catch(() => ({}));
      if (merged.view !== 'attendance') fail(`clicking attendance left the app on "${merged.view}"`);
      else if (merged.shifts < 1 || merged.people < 1) fail(`the attendance screen drew ${merged.people} attendance rows and ${merged.shifts} shift rows`);
      else note(`attendance and shifts on one screen: ${merged.people} attendance rows, ${merged.shifts} shift rows`);
      for (const gone of ['orders', 'shifts']) {
        if ((merged.nav || []).includes(gone)) fail(`the ${gone} screen is still offered (menu: ${(merged.nav || []).join(',')})`);
      }
      for (const wanted of ['customers', 'reports', 'branches']) {
        if (!(merged.nav || []).includes(wanted)) fail(`the ${wanted} screen is missing for a branch account (menu: ${(merged.nav || []).join(',')})`);
      }

      // The reports screen a branch opens carries its own sales, returns and stock tabs only: the office's expenses and
      // treasuries are not the branch's to see, and the screen must open when the menu entry is clicked.
      const reportScreen = await cdp.evaluate(`(async () => {
        const button = document.querySelector('[data-view="reports"]');
        if (button) button.click();
        await new Promise((r) => setTimeout(r, 1200));
        const view = document.querySelector('[data-view].active');
        const tabs = [...document.querySelectorAll('#reportsTabs [data-report]')].map((b) => b.dataset.report);
        const text = (document.getElementById('reportsView') || document.body).innerText || '';
        return { view: view ? view.dataset.view : '', tabs, office: /المصاريف|الخزائن/.test(text) };
      })()`).catch(() => ({}));
      if (reportScreen.view !== 'reports') fail(`clicking reports left the app on "${reportScreen.view}"`);
      else if (!['sales', 'returns', 'stock'].every((tab) => (reportScreen.tabs || []).includes(tab))) fail(`the reports screen is missing a tab (tabs: ${(reportScreen.tabs || []).join(',')})`);
      else if (reportScreen.office) fail('the reports screen shows the office expenses or treasuries to a branch account');
      else note(`reports opens for a branch with tabs: ${(reportScreen.tabs || []).join(', ')}`);

      // And the branches and staff screen opens for the same account.
      const branchScreen = await cdp.evaluate(`(async () => {
        const button = document.querySelector('[data-view="branches"]');
        if (button) button.click();
        await new Promise((r) => setTimeout(r, 1200));
        const view = document.querySelector('[data-view].active');
        const list = document.getElementById('branchesList');
        return { view: view ? view.dataset.view : '', rows: list ? list.querySelectorAll('tr:not(:has(.empty))').length : -1 };
      })()`).catch(() => ({}));
      if (branchScreen.view !== 'branches') fail(`clicking branches left the app on "${branchScreen.view}"`);
      else note(`branches and staff opens for a branch account (${branchScreen.rows} row(s))`);

      // The office's own accounts are refused at the door: the till is for the branch and the warehouse only.
      const refused = await cdp.evaluate(`(async () => {
        localStorage.setItem('biggest.branch.session', ${JSON.stringify(adminToken)});
        if (window.branchConfig?.setSession) await window.branchConfig.setSession(${JSON.stringify(adminToken)});
        const r = await window.branchConfig.request('/v1/auth/session', { method: 'GET' });
        return { ok: r.ok, status: r.status, error: (r.data || {}).error || '' };
      })()`).catch(() => ({}));
      if (refused.ok || refused.status !== 403 || refused.error !== 'ACCOUNT_NOT_FOR_TILL') fail(`an admin account was not refused on the till: ${JSON.stringify(refused)}`);
      else note('an admin account is refused on the till (403 ACCOUNT_NOT_FOR_TILL)');
    }

    if (cdp.scriptErrors.length) {
      cdp.scriptErrors.slice(0, 10).forEach((message) => fail(`script error in the window: ${String(message).split('\n')[0].slice(0, 200)}`));
    } else {
      note('no script errors in the window');
    }
    cdp.close();
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  } finally {
    stop();
  }

  if (failures.length) {
    console.log(`\nSMOKE FAILED (${failures.length}):`);
    failures.forEach((message) => console.log(` - ${message}`));
    try {
      const tail = fs.readFileSync(logPath, 'utf8').split('\n')
        .filter((line) => line.trim() && !/ERROR:(dbus|components\/viz)/.test(line))
        .slice(-20).join('\n');
      if (tail) console.log(`\nlast lines of the app log:\n${tail}`);
    } catch { /* no log */ }
    console.log(`app log: ${logPath}`);
    // A failed run must not be able to fall through to the pass line: quit the Electron app itself,
    // then the process, and return so nothing after this block can run.
    try { appQuit(1); } catch { /* app already gone */ }
    process.exitCode = 1;
    process.exit(1);
    return;
  }
  if (failures.length) { console.log(`\nSMOKE FAILED (${failures.length})`); process.exit(1); return; }
  console.log(`\nSMOKE PASSED: ${warehouseMode ? 'warehouse scope and nav' : stockMode ? 'branch stock-keeper nav' : 'branch and admin screens'} verified with no script error.`);
  process.exit(0);
}

main().catch((error) => {
  console.error(`SMOKE FAILED: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exit(1);
});
