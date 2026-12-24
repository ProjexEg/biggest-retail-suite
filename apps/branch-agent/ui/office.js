/* The branch program's account screens: the same modules the website shows a branch account,
   reading the same rows from the same database with the signed-in person's own token. */
window.OFFICE = (function () {
  const $ = (id) => document.getElementById(id);
  const P = window.POS;
  const esc = P.esc, fmt = P.fmt;
  const SESSION_KEY = 'biggest.branch.session';

  const MODULES = {
    sell: { eyebrow: 'BRANCH POS', title: greeting(), hint: 'امسح باركود القطعة أو ابحث بالاسم أو كود الموديل أو SKU.' },
    models: { eyebrow: 'CATALOGUE', title: 'المنتجات والصور', hint: 'كتالوج الفرع: المنتج ومقاساته وسعره ورصيده.' },
    intake: { eyebrow: 'GOODS IN', title: 'إدخال البضائع', hint: 'استلام من مورد بمستند وتكلفة وحدة — نفس المستند اللي بيتسجل على الموقع.' },
    purchasing: { eyebrow: 'RECEIVING', title: 'الاستلام والتوريد', hint: 'استلام من مورد، مرتجع للمورد، وجرد — والمستندات اللي اتسجلت.' },
    stock: { eyebrow: 'INVENTORY', title: 'المخزون', hint: 'الأرصدة المحسوبة من دفتر حركات المخزون، وليست أرقامًا قابلة للتعديل مباشرة.' },
    transfers: { eyebrow: 'TRANSFERS', title: 'التحويلات', hint: 'ابحث عن صنف لتطلبه من فرع تاني، وتابع الطلبات الصادرة والواردة لفرعك.' },
    sales: { eyebrow: 'SALES', title: 'الفواتير', hint: 'فواتير الفرع من نفس قاعدة بيانات الموقع، وطباعة أي فاتورة.' },
    returns: { eyebrow: 'RETURNS', title: 'المرتجعات والاستبدال', hint: 'سجّل مرتجع من فاتورة، وشوف كل مرتجعات الفرع.' },
    attendance: { eyebrow: 'ATTENDANCE', title: 'الحضور والوردية', hint: 'حضور الفريق ونقاطه، وورديات الكاشير ونقدية كل وردية — في شاشة واحدة.' },
    requests: { eyebrow: 'PERMISSIONS', title: 'الصلاحيات والموافقات', hint: 'اطلب الصلاحية اللي محتاجها بسببها، وتابع رد الإدارة.' },
    customers: { eyebrow: 'CUSTOMERS', title: 'العملاء', hint: 'العملاء اللي اشتروا من فرعك، بعدد فواتيرهم وإجمالي مشترياتهم وآخر زيارة.' },
    reports: { eyebrow: 'REPORTS', title: 'التقارير', hint: 'مبيعات الفرع ومرتجعاته ومخزونه في الفترة اللي تختارها.' },
    branches: { eyebrow: 'TEAM', title: 'الفروع والموظفون', hint: 'الفروع المتاحة للتحويل، وموظفين فرعك بس.' },
    labels: { eyebrow: 'LABELS', title: 'ملصقات المنتجات', hint: 'اطبع ملصقات المنتج بالمقاسات اللي تختارها على طابعة الملصقات، بتصميم الإدارة.' },
    prints: { eyebrow: 'PRINT LOG', title: 'سجل الطباعة', hint: 'كل مستند اتطبع من الجهاز — وزر واحد يعيد طباعة أي واحد بنفس الرقم والمحتوى.' },
  };
  const STATUS = {
    draft: ['مسودة', 'amber'], approved: ['معتمد', 'blue'], preparing: ['قيد التجهيز', 'blue'],
    in_transit: ['في الطريق', 'amber'], partially_received: ['استلام جزئي', 'amber'],
    completed: ['مكتمل', 'green'], cancelled: ['ملغي', 'red'], posted: ['مرحّلة', 'green'], void: ['ملغاة', 'red'],
    clock_in: ['حضور', 'green'], clock_out: ['انصراف', 'grey'],
  };
  const stateOf = (key) => STATUS[key] || [key || '—', 'grey'];
  const stateHtml = (key) => { const [label, tone] = stateOf(key); return `<span class="state ${tone}">${esc(label)}</span>`; };
  /**
   * After a write, the row is read again before the screen says anything.
   *
   * The call's own answer is not the proof - the row is. `ok` says what "changed" means for this screen, and `found`
   * turns the row as it came back into the sentence the person reads when it did not change. A screen that says «تم»
   * over a row that still holds the old value is worse than an error: the branch acts on it and nobody looks again.
   */
  function afterWrite(rows, id, ok, done, attempted, found) {
    const row = (rows || []).find((item) => item && item.id === id);
    if (row && ok(row)) { P.message(done); return row; }
    const state = row ? found(row) : 'السطر مش ظاهر في القايمة بعد';
    P.message(`${attempted}، لكن ${state} — اضغط تحديث وشوف السطر.`, 'error');
    return null;
  }
  // Western digits with the currency on the same line, exactly like the website's documents.
  const money = (minor) => { const value = (Number(minor) || 0) / 100; return `${value.toLocaleString('en-US', { minimumFractionDigits: value % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })} ج.م`; };
  // Inside an Arabic right-to-left cell the bidi algorithm reorders "03/11/2026, 09:55" into something
  // unreadable. The isolate marks keep the date one left-to-right run wherever it is pasted.
  const csvCell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  /** A spreadsheet-ready file the branch can open in Excel: the same columns the website exports. */
  function downloadCsv(name, head, rows) {
    if (!rows.length) { P.message('مفيش بيانات تتصدّر.', 'error'); return; }
    const lines = [head.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))];
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  const dayOnly = (v) => { if (!v) return '—'; const at = new Date(v); return Number.isNaN(at.getTime()) ? String(v).slice(0, 10) : at.toLocaleDateString('en-GB'); };
  const date = (v) => (v ? `\u2066${new Date(v).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}\u2069` : '—');
  const ago = (ms) => { if (ms === null || ms === undefined) return 'لم تُحدَّث بعد'; const m = Math.round(ms / 60000); if (m < 1) return 'دلوقتي'; if (m < 60) return `من ${m} دقيقة`; const h = Math.round(m / 60); return h < 24 ? `من ${h} ساعة` : `من ${Math.round(h / 24)} يوم`; };

  /** Every mirrored screen answers with the same envelope: rows, when they were pulled, offline or not. */
  async function fetchMirror(name, options = {}) {
    const suffix = options.refresh ? '?refresh=1' : '';
    const savedKey = `mirrorCache:${name}`;
    const readSaved = () => {
      try { const raw = localStorage.getItem(savedKey); const value = raw ? JSON.parse(raw) : null; return value && Array.isArray(value.rows) ? value : null; } catch { return null; }
    };
    let data;
    try {
      data = await api(`/v1/cloud/${name}${suffix}`);
    } catch (error) {
      // A device that has never synced has no copy in the mirror. The last list this screen drew is still the
      // truth as far as the branch knows, so draw it and say how old it is instead of an empty screen.
      const unsaved = error && (error.code === 'MIRROR_EMPTY' || error.status === 503 || error.code === 'CLOUD_UNREACHABLE' || error.code === 'CLOUD_OFFLINE');
      const saved = unsaved ? readSaved() : null;
      if (!saved) throw error;
      return { rows: saved.rows, fetchedAt: saved.fetchedAt || null, ageMs: Date.now() - Number(saved.savedAt || 0), stale: true, offline: true, fromDevice: true, lastError: error.message || null };
    }
    const meta = Array.isArray(data) ? { rows: data, fetchedAt: null, ageMs: null, offline: false } : data;
    if (meta && Array.isArray(meta.rows)) {
      try { localStorage.setItem(savedKey, JSON.stringify({ rows: meta.rows, fetchedAt: meta.fetchedAt || new Date().toISOString(), savedAt: Date.now() })); } catch { /* a full quota must not break the screen */ }
    }
    return meta;
  }
  /** The same sentence on every mirrored list: this is the copy on the device, and how old it is. */
  function syncNote(target, meta) {
    const el = $(target);
    if (!el || !meta) return;
    el.textContent = `${meta.offline ? 'الجهاز مش متصل دلوقتي — القايمة دي نسخة محفوظة' : 'القايمة دي نسخة محفوظة على الجهاز'} · آخر مزامنة ${ago(meta.ageMs)}${meta.stale ? ' · ممكن تكون قديمة، اضغط تحديث' : ''}`;
    el.style.display = '';
    el.classList.toggle('warn', !!meta.stale);
  }
  function freshnessLine(meta, target) {
    if (!$(target)) return;
    const offline = meta.offline ? ' · بدون إنترنت — نسخة محفوظة' : '';
    $(target).textContent = `آخر تحديث ${ago(meta.ageMs)}${meta.stale ? ' (قديمة)' : ''}${offline}`;
  }

  let session = null;
  let context = null;
  // The office's return window, for the last line of both invoice papers. Read once from the till's own settings.
  let RETURN_WINDOW = null;
  let view = 'sell';
  const cache = {};
  // The greeting follows the clock on this machine, in the shop's own time: a shop at five in the morning is not
  // having an evening. Split at noon, which is how the language does it.
  function greeting() {
    const reported = Number(window.__shopHour);
    const hour = Number.isFinite(reported) && reported >= 0 && reported <= 23 ? reported : new Date().getHours();
    return hour >= 4 && hour < 12 ? 'صباح الخير، نبدأ البيع؟' : 'مساء الخير، نبدأ البيع؟';
  }

  const api = (path, options) => P.request(path, options);

  /** Every print leaves a row: what, which document, whose hand, and whether it was a copy. */
  async function recordPrint(kind, ref, title, params, channel, reprint) {
    try {
      await api('/v1/prints/record', { method: 'POST', body: JSON.stringify({ kind, ref, title, params: params || {}, channel: channel || '', reprint: Boolean(reprint) }) });
    } catch { /* a failed log must never fail the print the cashier is holding */ }
  }
  const savedToken = () => localStorage.getItem(SESSION_KEY) || '';

  // --- sign in ---------------------------------------------------------------------------
  async function boot() {
    const token = savedToken();
    if (token && window.branchConfig?.setSession) await window.branchConfig.setSession(token);
    try {
      session = await api('/v1/auth/session');
      await afterSignIn();
    } catch {
      showAuth();
      if (!token) await refreshSummaryQuiet();
    }
  }
  function showAuth() { $('authScreen').classList.add('open'); $('signinEmail').focus(); }
  function hideAuth() { $('authScreen').classList.remove('open'); }
  async function refreshSummaryQuiet() { try { await P.refreshSummary(); } catch { /* the local service may still be starting */ } }

  $('signinForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('signinBtn');
    const error = $('signinError');
    error.classList.add('hidden');
    button.disabled = true;
    button.textContent = 'جارٍ الدخول…';
    try {
      const result = await api('/v1/auth/login', { method: 'POST', body: JSON.stringify({ email: $('signinEmail').value.trim(), password: $('signinPassword').value }) });
      localStorage.setItem(SESSION_KEY, result.token);
      if (window.branchConfig?.setSession) await window.branchConfig.setSession(result.token);
      session = { staff: result.staff, offline: !!result.offline };
      $('signinPassword').value = '';
      await afterSignIn();
      if (result.offline) P.message('تم الدخول من البيانات المحفوظة — بعض الشاشات تحتاج إنترنت.', 'error');
    } catch (e) {
      error.textContent = e.message || 'تعذر الدخول.';
      error.classList.remove('hidden');
    } finally {
      button.disabled = false;
      button.textContent = 'دخول';
    }
  });

  /**
   * The office stopped this account. Only a clear answer from the server gets here: the request wrapper calls this for
   * ACCOUNT_INACTIVE and for nothing else, so an unreachable server, a timeout or a working offline day never signs
   * anybody out. The session goes, the sign-in screen comes back, and the sentence stays where the person reads it.
   */
  function sessionStopped(message) {
    const reason = message || 'الحساب موقوف — كلم الإدارة.';
    try { localStorage.removeItem(SESSION_KEY); } catch { /* a storage that refuses still signs out in memory */ }
    if (window.branchConfig?.setSession) window.branchConfig.setSession('').catch(() => {});
    session = null; context = null; permissionCache = null; permissionRun++;
    for (const key of Object.keys(cache)) delete cache[key];
    $('userName').textContent = 'غير مسجل';
    $('userBranch').textContent = 'سجّل الدخول';
    $('userAvatar').textContent = '؟';
    showAuth();
    const error = $('signinError');
    if (error) { error.textContent = reason; error.classList.remove('hidden'); }
    P.message(reason, 'error');
  }

  $('signOutBtn').onclick = async () => {
    try { await api('/v1/auth/logout', { method: 'POST', body: '{}' }); } catch { /* already gone */ }
    localStorage.removeItem(SESSION_KEY);
    if (window.branchConfig?.setSession) await window.branchConfig.setSession('');
    session = null; context = null; permissionCache = null; permissionRun++;
    for (const key of Object.keys(cache)) delete cache[key];
    $('userName').textContent = 'غير مسجل';
    $('userBranch').textContent = 'سجّل الدخول';
    $('userAvatar').textContent = '؟';
    showAuth();
  };

  async function afterSignIn() {
    const staff = session.staff || {};
    $('userName').textContent = staff.displayName || staff.email || 'مستخدم';
    $('userAvatar').textContent = String(staff.displayName || staff.email || '؟').trim().charAt(0);
    $('userBranch').textContent = 'جارٍ قراءة الفرع…';
    await loadContext();
    // The overview screen left the till; a warehouse account lands on the stock it works.
    if (isWarehouseAccount()) setView('stock');
    await applyPermissions();
    // Land on a screen this account may open. The till used to open on the selling screen for everybody, so a stock
    // keeper or an accountant could ring a sale the matrix never gave them.
    const open = [...document.querySelectorAll('[data-view]')].filter((button) => !button.classList.contains('hidden')).map((button) => button.dataset.view);
    if (!open.length) {
      // A matrix with nothing in it opens nothing. Saying so beats leaving the selling screen on the glass for an
      // account the office never gave a key.
      $('sellView').classList.add('hidden');
      P.message('الحساب ده مالوش صلاحيات على الجهاز ده — الإدارة تمنحه الصلاحية.', 'error');
    } else if (!open.includes(view)) setView(open[0]);
    hideAuth();
    await refreshSummaryQuiet();
    // setView, not loadView: it paints the screen's own heading and the greeting too. Calling loadView alone left the
    // static heading in the page - which is how a till at five in the morning still greeted the evening.
    setView(view);
  }

  async function loadContext(force) {
    if (context && !force) return context;
    try {
      context = await api('/v1/cloud/context');
      cache.context = context;
      $('userBranch').textContent = context.branch?.name || 'فرع غير محدد';
      const role = context.staff?.role || '';
      // Every role the program can be signed in as, in Arabic: 'branch' was in this map but the role is
      // branch_manager, so a branch manager read his own role in English. The rest were missing entirely.
      const roleLabel = { super_admin: 'سوبر أدمن', admin: 'مدير نظام', branch_manager: 'مدير فرع', branch: 'موظف فرع', stock_keeper: 'مسؤول مخزون', accountant: 'محاسب', cashier: 'كاشير', online_manager: 'مسؤول أونلاين', server_operator: 'مسؤول السيرفر المحلي' }[role] || role;
      $('userName').textContent = `${context.staff?.name || session?.staff?.displayName || ''}`;
      $('userBranch').textContent = `${context.branch?.name || '—'} · ${roleLabel}`;
      // The trial switch, on the screen and not only in the console: a till left open to every account is exactly the
      // thing nobody remembers to close.
      $('trialModeBar')?.classList.toggle('hidden', session?.staff?.allowAnyAccount !== true);
      try { const tpl = await api('/v1/receipt/template'); RETURN_WINDOW = tpl && tpl.returnWindowDays != null ? Number(tpl.returnWindowDays) : null; } catch { /* the paper prints without the line rather than with a number of its own */ }
    } catch (error) {
      $('userBranch').textContent = 'تعذر قراءة بيانات الفرع';
      if (error.code === 'CLOUD_OFFLINE' || error.status === 503) P.message('شاشات الحساب تحتاج إنترنت — نقطة البيع شغالة عادي.', 'error');
    }
    return context;
  }

  const ownLocation = () => context?.location || null;
  // A stock keeper is the warehouse account even when his profile still names a branch: his work is receiving,
  // fulfilling the store's orders and moving stock, and the counter is not his. His place decides the rest.
  const isWarehouseAccount = () => ['main_warehouse', 'warehouse'].includes(ownLocation()?.kind) || String(session?.staff?.role || '') === 'stock_keeper';
  // What the warehouse actually does. No till, no invoices, no returns: it does not sell retail.
  // Every screen the website gives the warehouse account, in the website's order: overview, the catalogue (with the
  // label printer under it), stock, transfers, goods in, purchasing, the online orders, and attendance. The counter's
  // two screens (sell, the print log) are the only ones that exist here alone.
  // The counter's screens are the till's alone: a stock keeper does not sell retail, and holding a sales key does not
  // turn him into a cashier. Everything else follows the company's matrix, the same as on the website - there is no
  // second list of screens here to fall out of step with it.
  const counterViews = new Set(['sell', 'sales', 'returns']);

  // The company's matrix is the only authority over which screen opens. There used to be a second opinion here - a
  // static table of role names, copied from the web console - and wherever it disagreed with the matrix a person held
  // a key they could not use. A screen now hangs on its own permission key and nothing else.
  // A company-wide account has no branch of its own, so there is no branch to narrow it to: the context says so
  // (companyWide) and that is the fact, not the role name. Filtering it by name was the same defect as the empty
  // mirror — it showed one branch and called it everything.
  const isCompanyWide = () => context?.companyWide === true;

  // Lists page instead of rendering every row: a branch with a year of invoices must not hang.
  // One pager for every table in the program: a page size the cashier picks, numbered pages, and a count. The old
  // one was prev/next at a fixed 25, which told nobody how many rows there were or how to jump.
  const PAGE_SIZES = [25, 50, 100];
  const paging = {};
  const pageState = (listId) => (paging[listId] = paging[listId] || { page: 1, size: PAGE_SIZES[0] });
  function pageWindow(page, pages) {
    const window = 2, out = new Set([1, pages]);
    for (let i = page - window; i <= page + window; i += 1) if (i >= 1 && i <= pages) out.add(i);
    const list = [...out].sort((a, b) => a - b);
    const withGaps = [];
    list.forEach((n, i) => { if (i && n - list[i - 1] > 1) withGaps.push('…'); withGaps.push(n); });
    return withGaps;
  }
  /** Paints the pager under a table and wires it. `go` re-renders the list with the new page or size. */
  function paintPager(listId, total, go) {
    const state = pageState(listId);
    const pages = Math.max(1, Math.ceil(total / state.size));
    const page = Math.min(Math.max(1, state.page), pages);
    state.page = page;
    const host = pagerHost(listId);
    const numbers = pageWindow(page, pages).map((n) => (n === '…'
      ? '<span class="pager-gap">…</span>'
      : `<button class="btn small${n === page ? ' primary' : ''}" data-page="${n}">${n}</button>`)).join('');
    host.innerHTML = `<div class="pager-info">${total.toLocaleString('en-US')} نتيجة · صفحة ${page} من ${pages}</div>
      <div class="pager-pages">
        <button class="btn small" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>السابق</button>
        ${numbers}
        <button class="btn small" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>التالي</button>
      </div>
      <label class="pager-size">صفوف في الصفحة
        <select>${PAGE_SIZES.map((size) => `<option value="${size}"${size === state.size ? ' selected' : ''}>${size}</option>`).join('')}</select>
      </label>`;
    host.querySelectorAll('[data-page]').forEach((button) => {
      button.onclick = () => {
        const next = Number(button.dataset.page);
        if (!Number.isFinite(next) || next < 1 || next > pages || next === page) return;
        state.page = next;
        go();
      };
    });
    const select = host.querySelector('select');
    if (select) select.onchange = () => { state.size = Number(select.value) || PAGE_SIZES[0]; state.page = 1; go(); };
    return { page, pages, size: state.size };
  }
  function pagerHost(listId) {
    const table = $(listId)?.closest('.card');
    let host = document.getElementById(`${listId}Pager`);
    if (!host) {
      host = document.createElement('div');
      host.id = `${listId}Pager`;
      host.className = 'pager';
      (table || $(listId).parentElement).appendChild(host);
    }
    return host;
  }
  // The website sorts from the column header; the till only filtered. Same rows, same columns.
  const sortState = {};
  const SORT_ACCESSORS = {
    stockList: [(r) => r.locations?.name || '', (r) => r.variants?.sku || '', (r) => r.variants?.models?.name || '', (r) => `${r.variants?.size || ''} ${r.variants?.color_name || ''}`, (r) => Number(r.on_hand || 0), (r) => Number(r.reserved || 0), (r) => P.availableUnits(r)],
    salesList: [(r) => r.invoice_no || '', (r) => r.customers?.name || '', (r) => (r.sale_lines || []).reduce((n, l) => n + Number(l.quantity || 0), 0), (r) => Number(r.total_minor || 0), (r) => Number(r.paid_minor || 0), (r) => r.status || '', (r) => Date.parse(r.occurred_at) || 0],
    returnsList: [(r) => r.document_no || '', (r) => r.reason || '', (r) => Number(r.refund_minor || 0), (r) => Date.parse(r.created_at) || 0],
    attendanceList: [(r) => r.profiles?.full_name || '', (r) => r.branches?.name || '', (r) => r.event_type || '', (r) => Number(r.points || 0), (r) => r.clock_source || '', (r) => r.reason || '', (r) => Date.parse(r.occurred_at) || 0],
    shiftsList: [(r) => r.profiles?.full_name || '', (r) => r.branches?.name || '', (r) => Date.parse(r.opened_at) || 0, (r) => Date.parse(r.closed_at) || 0, (r) => Number(r.opening_cash_minor || 0), (r) => Number(r.expected_cash_minor || 0), (r) => Number(r.actual_cash_minor || 0), (r) => Number(r.variance_minor || 0)],
    transfersList: [(r) => r.document_no || '', (r) => r.from?.name || '', (r) => r.to?.name || '', (r) => r.status || '', (r) => (r.transfer_lines || []).reduce((n, l) => n + Number(l.quantity_sent || 0), 0), (r) => Date.parse(r.created_at) || 0],
  };
  function sortRows(listId, rows) {
    const state = sortState[listId];
    const get = state && SORT_ACCESSORS[listId]?.[state.index];
    if (!get) return rows;
    const direction = state.dir === 'desc' ? -1 : 1;
    return [...rows].sort((a, b) => {
      const left = get(a), right = get(b);
      if (typeof left === 'number' && typeof right === 'number') return (left - right) * direction;
      return String(left ?? '').localeCompare(String(right ?? ''), 'ar') * direction;
    });
  }
  function bindSort(listId, reload) {
    const table = $(listId)?.closest('table');
    if (!table) return;
    table.querySelectorAll('thead th').forEach((th, index) => {
      if (!SORT_ACCESSORS[listId]?.[index]) return;
      th.style.cursor = 'pointer';
      th.title = 'اضغط للترتيب';
      const state = sortState[listId];
      const mark = state && state.index === index ? (state.dir === 'asc' ? ' ▲' : ' ▼') : '';
      th.textContent = th.textContent.replace(/ [▲▼]$/, '') + mark;
      th.onclick = () => {
        const current = sortState[listId];
        sortState[listId] = { index, dir: current && current.index === index && current.dir === 'asc' ? 'desc' : 'asc' };
        reload();
      };
    });
  }

  function renderPaged(listId, rows, rowFn, emptyHtml, reload) {
    const state = pageState(listId);
    const pages = Math.max(1, Math.ceil(rows.length / state.size));
    if (state.page > pages) state.page = pages;
    const page = state.page;
    const slice = rows.slice((page - 1) * state.size, page * state.size);
    $(listId).innerHTML = slice.length ? slice.map(rowFn).join('') : emptyHtml;
    paintPager(listId, rows.length, reload);
    return slice;
  }

  // Filters shared by the list screens: a date range, a text box and an optional status.
  /** The date boxes take dd/mm/yyyy the way the office writes a date. Anything else is not a date and is ignored
   *  rather than silently filtering the list down to nothing. */
  function dayOf(text) {
    const value = String(text || '').trim();
    if (!value) return null;
    let day, month, year;
    let m = value.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/);
    if (m) { day = +m[1]; month = +m[2]; year = +m[3]; }
    else {
      m = value.match(/^(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})$/);
      if (!m) return null;
      year = +m[1]; month = +m[2]; day = +m[3];
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const at = new Date(year, month - 1, day);
    if (at.getFullYear() !== year || at.getMonth() !== month - 1 || at.getDate() !== day) return null;
    return at;
  }
  function rangeOf(prefix) {
    const fromAt = dayOf($(`${prefix}From`)?.value), toAt = dayOf($(`${prefix}To`)?.value);
    return { from: fromAt ? fromAt.getTime() : null, to: toAt ? toAt.getTime() + 86399000 : null };
  }
  function within(iso, range) {
    if (!range.from && !range.to) return true;
    if (!iso) return false;
    const at = new Date(iso).getTime();
    if (range.from && at < range.from) return false;
    if (range.to && at > range.to) return false;
    return true;
  }
  function matches(text, ...values) {
    if (!text) return true;
    return values.filter(Boolean).join(' ').toLowerCase().includes(text);
  }
  function bindFilters(prefix, reload) {
    [`${prefix}Search`, `${prefix}Status`, `${prefix}Source`, `${prefix}Branch`, `${prefix}From`, `${prefix}To`].forEach((id) => {
      const el = $(id);
      if (el) el.oninput = el.onchange = () => reload();
    });
    document.querySelectorAll(`[data-clear="${prefix}"]`).forEach((button) => {
      button.onclick = () => {
        [`${prefix}Search`, `${prefix}Status`, `${prefix}Source`, `${prefix}Branch`, `${prefix}From`, `${prefix}To`].forEach((id) => { const el = $(id); if (el) el.value = ''; });
        reload();
      };
    });
  }

  // What this account may do comes from the company's own role matrix (read at sign-in), never from a
  // fixed list of role names. A screen or an action the account has no permission for is not offered.
  let permissionCache = null;
  const permissionSet = () => new Set(((session && session.staff && session.staff.permissions) || []).map(String));
  async function permissionKeys() {
    const fromSession = permissionSet();
    if (fromSession.size) { permissionCache = fromSession; return fromSession; }
    if (permissionCache && permissionCache.size) return permissionCache;
    try { const fresh = await api('/v1/auth/session'); permissionCache = new Set(((fresh.staff && fresh.staff.permissions) || []).map(String)); }
    catch { permissionCache = new Set(); }
    return permissionCache;
  }
  function allowedWith(keys, prefix) {
    // An empty matrix is not permission for everything: it is an account with no keys, or a session that never
    // read them. The offline credential carries the matrix now, so a real account always arrives with its keys.
    if (!keys.size) return false;
    if (!prefix) return true;
    for (const key of keys) if (key === prefix || key.startsWith(`${prefix}.`)) return true;
    return false;
  }
  const can = (prefix) => allowedWith(permissionCache || permissionSet(), prefix);
  // Which permission each screen hangs on. There is no role list here: the company's own matrix decides, the same
  // way it decides on the website. A screen nobody's role holds stays hidden; a screen the role does hold opens.
  // purchasing hangs on the stock keys (a delivery and a count are stock work) and requests on nothing: every account
  // may ask for a permission, that is what the screen is for.
  // The till's own screens, each on the permission the company's matrix gives it. Purchasing, the online orders and
  // the branch list are not here: they belong to the office's screens, and he asked for a till that is only the till.
  // attendance hangs on nothing: this screen records the signed-in person's own clock-in and clock-out, and the
  // service's /v1/attendance asks for a session, not a key. It was gated on an «attendance» key that no role has -
  // the matrix only carries the office's management keys (attendance.manage, .view_all, .leave_decide ...), so a
  // branch account was locked out of its own attendance from every screen. Managing other people's attendance
  // stays in the office, behind those keys.
  // The customers screen hangs on the customers key (a branch holds customers.create), the reports on the sales keys
  // (its numbers are its own trading), and the team screen on nothing: a person may see the branch he works in and the
  // people he works with, and the office keeps the keys that change them.
  const VIEW_PERMISSIONS = { sell: 'sales', stock: 'stock', transfers: 'stock', purchasing: 'stock', sales: 'sales', returns: 'sales', attendance: null, customers: 'customers', reports: 'sales', branches: null };
  /** A warehouse account is not a cashier with things hidden: it works in the warehouse. The counter screens
   *  (sell, shifts) are not its job, and its stock screen is already its own location's stock, so it lands on
   *  stock instead of on a selling screen it cannot use. */
  function viewAllowed(name, keys) {
    if (!name) return true;
    if (isWarehouseAccount() && counterViews.has(name)) return false;
    // A matrix that was never read is not permission for every screen: the role's own list is the bound, and a screen
    // nobody's role names stays closed until a key says otherwise.
    return allowedWith(keys, VIEW_PERMISSIONS[name]);
  }
  let permissionRun = 0;
  async function applyPermissions() {
    const run = ++permissionRun;
    const keys = await permissionKeys();
    if (run !== permissionRun) return; // a newer call already painted; never let an older one win
    document.querySelectorAll('[data-view]').forEach((button) => {
      const allowed = viewAllowed(button.dataset.view, keys);
      button.classList.toggle('hidden', !allowed);
      button.disabled = !allowed;
    });
    const warehouse = isWarehouseAccount();
    // One flag, set once, read by every screen: the warehouse account sees no money anywhere - no price, no total, no
    // revenue - and what it does see is its own warehouse's stock. A single switch is the only way that stays true as
    // screens are added.
    window.__warehouseAccount = warehouse;
    $('shiftBtn').classList.toggle('hidden', warehouse);
    $('cashBtn').classList.toggle('hidden', warehouse);
    $('returnSave').closest('.card')?.classList.toggle('hidden', warehouse);
  }

  // --- modules ---------------------------------------------------------------------------
  document.querySelectorAll('[data-view]').forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.view));
  });

  function setView(next) {
    // The shifts screen is part of the attendance screen now; anything still asking for it lands there.
    if (next === 'shifts') next = 'attendance';
    if (isWarehouseAccount() && counterViews.has(next)) next = 'stock';
    view = next;
    void applyPermissions();
    document.querySelectorAll('[data-view]').forEach((button) => button.classList.toggle('active', button.dataset.view === next));
    const sections = ['sellView', 'stockView', 'transfersView', 'purchasingView', 'salesView', 'returnsView', 'attendanceView', 'requestsView', 'customersView', 'reportsView', 'branchesView'];
    sections.forEach((id) => $(id).classList.toggle('hidden', id !== `${next}View`));
    $('cartAside').classList.toggle('hidden', next !== 'sell');
    // The day's numbers belong to the till. On the office screens they are a second header that says nothing about
    // the screen under it, and on a phone they cost two rows before the list starts.
    $('summary')?.classList.toggle('hidden', next !== 'sell');
    $('workspace').classList.toggle('wide', next !== 'sell');
    const meta = MODULES[next] || MODULES.sell;
    $('pageEyebrow').textContent = meta.eyebrow;
    $('pageTitle').textContent = next === 'sell' ? greeting() : meta.title;
    $('pageHint').textContent = meta.hint;
    void loadView(next);
  }

  // --- tabs -----------------------------------------------------------------------------
  // Three screens that used to be nav entries are tabs now: the catalogue and the label printer inside المخزون, the
  // print log inside الفواتير. Each tab answers to the same permission its screen used to answer to.
  let stockTab = 'balances', salesTab = 'invoices', catalogueLoaded = false;
  const STOCK_TABS = { balances: ['stockBalancesPanel', 'stock'], catalogue: ['stockCataloguePanel', 'catalog'], labels: ['stockLabelsPanel', 'catalog'] };
  const SALES_TABS = { invoices: ['salesListPanel', 'sales'], prints: ['salesPrintsPanel', 'sales'] };

  async function openStockTab(name) {
    const keys = await permissionKeys();
    if (!STOCK_TABS[name] || !allowedWith(keys, STOCK_TABS[name][1])) name = 'balances';
    stockTab = name;
    Object.entries(STOCK_TABS).forEach(([key, [id]]) => $(id)?.classList.toggle('hidden', key !== name));
    document.querySelectorAll('[data-stock-tab]').forEach((button) => {
      const tab = STOCK_TABS[button.dataset.stockTab];
      button.classList.toggle('hidden', Boolean(tab) && !allowedWith(keys, tab[1]));
      button.classList.toggle('primary', button.dataset.stockTab === name);
    });
    if (name === 'catalogue') { await window.PARITY.load('models'); catalogueLoaded = true; }
    else if (name === 'labels') await loadLabels();
  }
  async function openSalesTab(name) {
    const keys = await permissionKeys();
    if (!SALES_TABS[name] || !allowedWith(keys, SALES_TABS[name][1])) name = 'invoices';
    salesTab = name;
    Object.entries(SALES_TABS).forEach(([key, [id]]) => $(id)?.classList.toggle('hidden', key !== name));
    document.querySelectorAll('[data-sales-tab]').forEach((button) => button.classList.toggle('primary', button.dataset.salesTab === name));
    if (name === 'prints') await loadPrints();
  }
  document.querySelectorAll('[data-stock-tab]').forEach((button) => button.addEventListener('click', () => { void openStockTab(button.dataset.stockTab); }));
  document.querySelectorAll('[data-sales-tab]').forEach((button) => button.addEventListener('click', () => { void openSalesTab(button.dataset.salesTab); }));

  /** How many returns came back today, next to the day's sales the local summary already shows. It is the one number
   *  the summary did not have, and a cashier reads it off the same row. */
  async function loadToday() {
    const tile = $('todayReturns');
    if (!tile) return;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const branchId = context?.branch?.id || null;
    try {
      const meta = await fetchMirror('returns');
      const count = (meta.rows || []).filter((row) => {
        const at = new Date(row.created_at);
        return !Number.isNaN(at.getTime()) && at >= today && (!branchId || !row.branch_id || row.branch_id === branchId);
      }).length;
      tile.textContent = count.toLocaleString('en-US');
    } catch { tile.textContent = '—'; }
  }

  async function loadView(name) {
    if (!session) return;
    // A warehouse account that reaches for the counter lands on the first screen it can actually work, instead of a
    // screen that stays empty under it.
    if (isWarehouseAccount() && counterViews.has(name)) {
      const first = [...document.querySelectorAll('.mod[data-view]')].find((button) => !button.classList.contains('hidden') && !button.disabled);
      setView(first ? first.dataset.view : 'stock');
      return;
    }
    // A screen the account holds no key for is not painted at all. Without this the selling screen came back on the
    // glass after sign-in even though the nav was empty, because showing a section and hiding it were two places.
    if (!viewAllowed(name, await permissionKeys())) {
      // The screen furniture too: the invoice panel, the day's totals and the sync banner belong to a till this
      // account may not work, and leaving them on the glass is a till that looks open.
      ['sellView', 'stockView', 'transfersView', 'purchasingView', 'salesView', 'returnsView', 'attendanceView', 'requestsView', 'customersView', 'reportsView', 'branchesView', 'cartAside', 'summary', 'syncIssues', 'lastSaleBar', 'lastReturnBar']
        .forEach((id) => $(id) && $(id).classList.add('hidden'));
      // And the greeting, which invites a sale this account cannot make. Two different states, two different
      // sentences: a machine that never saw this person online cannot work offline at all, and that is not the same
      // as an account the office gave no keys.
      let cached = true;
      try { const info = await api('/v1/auth/session'); cached = info.credentialCached !== false; } catch { cached = true; }
      const title = cached ? 'الحساب ده مالوش صلاحيات على الجهاز ده' : 'الجهاز ده محتاج دخول واحد والإنترنت شغال';
      const hint = cached ? 'الإدارة تمنح الصلاحية من لوحة الإدارة، وبعدها الشاشات تفتح.' : 'بعد أول دخول والنت متصل، البرنامج يشتغل من غير نت. كلّم الإدارة لو محتاج صلاحية.';
      if ($('pageTitle')) $('pageTitle').textContent = title;
      if ($('pageHint')) $('pageHint').textContent = hint;
      P.message(`${title} — ${hint}`, 'error');
      return;
    }
    try {
      if (name === 'sell') await loadToday();
      else if (name === 'purchasing') await window.PARITY.load('purchasing');
      else if (name === 'stock') { await loadStock(); await openStockTab(stockTab); }
      else if (name === 'transfers') await loadTransfers();
      else if (name === 'sales') { await loadSales(); await openSalesTab(salesTab); }
      // The invoice picker above the return form is filled from the till's own sales. Nothing filled it on a fresh
      // session, so «ابحث عن الفاتورة» found the invoice and then had no option to select: the return screen opened
      // with an empty picker and no line inputs. Both are loaded together now.
      else if (name === 'returns') { await loadReturns(); await window.POS?.loadReturnOptions?.(); }
      // One screen for the people and their drawer: the attendance events, then the shifts they opened and closed.
      else if (name === 'attendance') { await loadAttendance(); await loadShifts(); }
      else if (name === 'requests') await loadRequests();
      else if (name === 'customers') await loadCustomers();
      else if (name === 'reports') await loadReports();
      else if (name === 'branches') await loadBranches();
    } catch (error) {
      renderError(name, error);
    }
  }

  const offlineSentence = (error) => (error && (error.status === 503 || error.code === 'CLOUD_OFFLINE' || error.code === 'CLOUD_UNREACHABLE') ? 'الشاشة دي تحتاج إنترنت — البيانات المحفوظة على الجهاز ظاهرة.' : `تعذر تحميل البيانات: ${(error && error.message) || ''}`);
  function renderError(name, error) {
    const target = { stock: 'stockList', transfers: 'transfersList', sales: 'salesList', returns: 'returnsList', attendance: 'attendanceList', shifts: 'shiftsList', reports: 'reportsList', orders: 'ordersList', requests: 'requestsList', customers: 'customersList', branches: 'branchesList' }[name];
    // A screen with no table of its own still has to answer. It used to leave a silent empty list, so the same
    // unreachable cloud looked like "nothing here" on one screen and "needs internet" on the next.
    if (!target) { P.message(offlineSentence(error), 'error'); return; }
    const offline = error.status === 503 || error.code === 'CLOUD_OFFLINE' || error.code === 'CLOUD_UNREACHABLE';
    // The reason leads when there is one: "this screen needs internet" alone tells a cashier nothing about whether
    // the device holds the rows or not. The server's own sentence says which of the two it is.
    const headline = offline ? (error.message || 'الشاشة دي تحتاج إنترنت') : 'تعذر تحميل البيانات';
    $(target).innerHTML = `<tr><td colspan="9"><div class="empty"><b>${esc(headline)}</b><br><button class="btn small" style="margin-top:9px" onclick="window.OFFICE.reload('${name}')">إعادة المحاولة</button></div></td></tr>`;
  }

  // --- stock -----------------------------------------------------------------------------
  // Two different states, two different sentences. A search that matches nothing is not an empty warehouse, and
  // telling a person to record an intake to explain a filter is how a balance gets corrupted.
  function stockEmptyRow() {
    const searched = ($('stockSearch')?.value || '').trim();
    const size = ($('stockSize')?.value || '').trim();
    if (searched || size) {
      const what = [searched, size].filter(Boolean).join(' · ');
      return `<tr><td colspan="7"><div class="empty"><b>مفيش صنف مطابق للبحث ده</b>«${esc(what)}» مش لاقي حاجة في مخزنك.<br><button class="btn small" style="margin-top:9px" id="stockClearFilters">إلغاء البحث</button></div></td></tr>`;
    }
    return '<tr><td colspan="7"><div class="empty"><b>مفيش أرصدة لسه</b>الأرصدة بتظهر هنا بعد أول استلام أو جرد يتسجل على المخزن.</div></td></tr>';
  }

  async function loadStock(force) {
    const meta = await fetchMirror('stock', { refresh: force });
    // This screen is only the signed-in account's own location, whether it is a branch or warehouse.
    const ownId = ownLocation()?.id;
    const rows = ownId ? (meta.rows || []).filter((row) => !row.location_id || row.location_id === ownId) : (meta.rows || []);
    cache.stock = rows;
    freshnessLine(meta, 'stockMeta');
    syncNote('stockSyncNote', meta);
    const text = ($('stockSearch').value || '').trim().toLowerCase();
    const size = ($('stockSize')?.value || '').trim().toLowerCase();
    const filtered = rows.filter((row) => {
      const variant = row.variants || {};
      if (!matches(text, variant.sku, variant.barcode, variant.models?.name, variant.models?.code, variant.size, variant.color_name)) return false;
      if (size && String(variant.size || '').toLowerCase() !== size) return false;
      return true;
    });
    const locationName = rows[0]?.locations?.name || ownLocation()?.name || 'مخزن الفرع';
    $('stockMeta').textContent = `${locationName} · ${rows.length} صنف · آخر تحديث ${ago(meta.ageMs)}${meta.offline ? ' · بدون إنترنت' : ''}`;
    bindSort('stockList', () => loadStock().catch(() => {}));
    const slice = renderPaged('stockList', sortRows('stockList', filtered), (row) => {
      const variant = row.variants || {};
      const available = P.availableUnits(row);
      // Numbers right, text left, and a long name kept on one line with the whole of it on hover: a row that grows
      // to five lines because one product has a long name is a row a person cannot scan.
      const model = variant.models?.name || '—';
      return `<tr class="${Number(row.on_hand || 0) <= 0 ? 'row-alert' : ''}">
        <td class="clamp" title="${esc(row.locations?.name || locationName)}">${esc(row.locations?.name || locationName)}</td>
        <td><span class="code">${esc(variant.sku || '—')}</span></td>
        <td class="clamp" title="${esc(model)}">${esc(model)}</td>
        <td>${esc(variant.size || '—')} / ${esc(variant.color_name || '—')}</td>
        <td class="num">${Number(row.on_hand || 0) < 0 ? `<span class="state red">${Number(row.on_hand)} · رصيد سالب</span>` : Number(row.on_hand || 0)}</td>
        <td class="num">${Number(row.reserved || 0)}</td>
        <td class="num">${available <= 0 ? '<span class="state red">نفد</span>' : available <= 3 ? `<span class="state amber">${available}</span>` : `<span class="state green">${available}</span>`}</td>
      </tr>`;
    }, stockEmptyRow(), () => loadStock(false).catch(() => {}));
    const clearFilters = $('stockClearFilters');
    if (clearFilters) clearFilters.onclick = () => { $('stockSearch').value = ''; if ($('stockSize')) $('stockSize').value = ''; loadStock(false).catch(() => {}); };
    bindFilters('stock', () => loadStock(false).catch(() => {}));
  }

  // --- transfers -------------------------------------------------------------------------
  async function loadTransfers() {
    const meta = await fetchMirror('transfers');
    const rows = meta.rows || [];
    cache.transfers = rows;
    freshnessLine(meta, 'transfersMeta');
    let queued = [];
    try { queued = (await api('/v1/cloud/queue')).items || []; } catch { queued = []; }
    const mine = ownLocation()?.id;

    const rowHtml = (row, index) => {
      const lines = row.transfer_lines || [];
      const pieces = lines.reduce((sum, line) => sum + Number(line.quantity_sent || 0), 0);
      const received = lines.reduce((sum, line) => sum + Number(line.quantity_received || 0), 0);
      const canReceive = can('stock') && row.to?.id === mine && ['in_transit', 'partially_received'].includes(row.status);
      const canRefuse = can('stock') && ['draft', 'approved', 'preparing'].includes(row.status) && (row.to?.id === mine || row.from?.id === mine);
      // The sending branch approves the request and then dispatches it; the till used to only receive.
      const canApprove = can('stock') && row.from?.id === mine && row.status === 'draft';
      const canDispatch = can('stock') && row.from?.id === mine && ['approved', 'preparing'].includes(row.status);
      // A shipment that never arrives has to come back: the outstanding quantity returns to the shelf it left (0260).
      const canReturn = can('stock') && ['in_transit', 'partially_received'].includes(row.status) && (row.to?.id === mine || row.from?.id === mine);
      return `<tr>
        <td><b class="code">${esc(row.document_no)}</b></td>
        <td>${esc(row.from?.name || '—')}</td>
        <td>${esc(row.to?.name || '—')}</td>
        <td>${stateHtml(row.status)}</td>
        <td>${pieces} / ${received}</td>
        <td>${date(row.created_at)}</td>
        <td class="row-actions">
          ${canApprove ? `<button class="btn small primary" data-approve="${index}">اعتماد</button>` : ''}
          ${canDispatch ? `<button class="btn small primary" data-dispatch="${index}">إرسال</button>` : ''}
          ${canReceive ? `<button class="btn small primary" data-receive="${index}">فحص واستلام</button>` : ''}
          ${canRefuse ? `<button class="btn small danger" data-refuse="${index}">رفض</button>` : ''}
          ${canReturn ? `<button class="btn small danger" data-return-to-sender="${index}">إرجاع للمرسل</button>` : ''}
          <button class="btn small" data-view-transfer="${index}">تفاصيل</button>
        </td>
      </tr>`;
    };

    const queuedHtml = (item) => {
      const payload = (() => { try { return JSON.parse(item.payload); } catch { return {}; } })();
      const rejected = item.status === 'rejected';
      const from = (context?.locations || []).find((location) => location.id === payload.fromLocationId)?.name || 'فرع';
      // A queued action is not a queued request: approve, dispatch, receive and refuse wait out the outage
      // too, and showing them as "a request for 0 items" hid what the cashier had already done.
      const QUEUED_ACTIONS = {
        'transfer.approve': 'اعتماد تحويل', 'transfer.dispatch': 'إرسال تحويل',
        'transfer.receive': 'استلام تحويل', 'transfer.refuse': 'رفض تحويل', 'transfer.return': 'إرجاع تحويل للمرسل',
      };
      const action = QUEUED_ACTIONS[item.kind];
      const subject = action
        ? `${action} ${String(payload.transferId || '').slice(0, 8)}`
        : `طلب من ${from} · ${(payload.lines || []).length} صنف`;
      return `<tr>
        <td><b class="code">—</b></td>
        <td colspan="2">${esc(subject)}</td>
        <td><span class="state ${rejected ? 'red' : 'amber'}">${rejected ? 'مرفوض من الخادم' : 'قيد الإرسال'}</span></td>
        <td colspan="1">${rejected ? esc(item.last_error || '') : 'هيتسجل أول ما النت يرجع'}</td>
        <td>${date(item.created_at)}</td>
        <td></td>
      </tr>`;
    };

    const text = ($('transfersSearch').value || '').trim().toLowerCase();
    const status = $('transfersStatus').value;
    const range = rangeOf('transfers');
    const filteredRows = rows.filter((row) => {
      if (status && row.status !== status) return false;
      if (!within(row.created_at, range)) return false;
      return matches(text, row.document_no, row.from?.name, row.to?.name);
    });
    bindSort('transfersList', () => loadTransfers().catch(() => {}));
    const sortedRows = sortRows('transfersList', filteredRows);
    const combined = [
      ...queued.filter((item) => !status && !text && !range.from && !range.to).map((item) => ({ queued: item })),
      ...sortedRows.map((row) => ({ row, index: rows.indexOf(row) })),
    ];
    const state = pageState('transfersList');
    const totalPages = Math.max(1, Math.ceil(combined.length / state.size));
    if (state.page > totalPages) state.page = totalPages;
    const slice = combined.slice((state.page - 1) * state.size, state.page * state.size);
    // The buttons below read their row out of the page that was drawn, so the number in the markup has to be the
    // position on that page. It used to be the position in the whole list, and the moment a filter or a second page
    // moved a row, "اعتماد" approved a different transfer - stock moving between branches on the wrong document.
    const visible = slice.filter((entry) => entry.row).map((entry) => entry.row);
    $('transfersList').innerHTML = slice.length
      ? slice.map((entry) => (entry.queued ? queuedHtml(entry.queued) : rowHtml(entry.row, visible.indexOf(entry.row)))).join('')
      : '<tr><td colspan="7"><div class="empty"><b>لا توجد تحويلات</b>اطلب صنفًا من شاشة المخازن أو من زر «طلب تحويل جديد».</div></td></tr>';
    paintPager('transfersList', combined.length, () => loadTransfers().catch(() => {}));
    $('transfersList').querySelectorAll('[data-view-transfer]').forEach((button) => { button.onclick = () => showTransfer(visible[Number(button.dataset.viewTransfer)]); });
    $('transfersList').querySelectorAll('[data-receive]').forEach((button) => { button.onclick = () => openReceiveDialog(visible[Number(button.dataset.receive)]); });
    $('transfersList').querySelectorAll('[data-return-to-sender]').forEach((button) => {
      button.onclick = async () => {
        const row = visible[Number(button.dataset.returnToSender)];
        const reason = prompt(`إرجاع ${row.document_no} للمرسل: الكمية اللي ما وصلتش ترجع لمخزون الفرع المرسل. اكتب السبب (اختياري):`, '');
        if (reason === null) return;
        try {
          const result = await api(`/v1/cloud/transfers/${row.id}/return`, { method: 'POST', body: JSON.stringify({ reason }) });
          if (result?.queued) { P.message('الإرجاع محفوظ على الجهاز وهيتنفذ أول ما النت يرجع.'); await loadTransfers(); return; }
          // The row is read again: the quantity only went back if the transfer itself is now cancelled.
          const rows = await loadTransfers();
          afterWrite(rows, row.id, (after) => after.status === 'cancelled', 'تم إرجاع الكمية لمخزون المرسل وإلغاء التحويل.',
            'الإرجاع اتبعت', (after) => `حالة التحويل لسه «${stateOf(after.status)[0]}»`);
        } catch (error) { P.message(error.message, 'error'); }
      };
    });
    bindFilters('transfers', () => loadTransfers().catch(() => {}));
    $('transfersList').querySelectorAll('[data-approve]').forEach((button) => {
      button.onclick = async () => {
        const row = visible[Number(button.dataset.approve)];
        if (!confirm(`اعتماد التحويل ${row.document_no}؟`)) return;
        try {
          const result = await api(`/v1/cloud/transfers/${row.id}/approve`, { method: 'POST', body: '{}' });
          if (result?.queued) { P.message('الاعتماد محفوظ على الجهاز وهيتنفذ أول ما النت يرجع.'); await loadTransfers(); return; }
          const rows = await loadTransfers();
          afterWrite(rows, row.id, (after) => after.status === 'approved', 'تم اعتماد التحويل.',
            'الاعتماد اتبعت', (after) => `حالة التحويل لسه «${stateOf(after.status)[0]}»`);
        } catch (error) { P.message(error.message, 'error'); }
      };
    });
    $('transfersList').querySelectorAll('[data-dispatch]').forEach((button) => {
      button.onclick = async () => {
        const row = visible[Number(button.dataset.dispatch)];
        if (!confirm(`إرسال التحويل ${row.document_no} وتسجيله كطلع للتسليم؟`)) return;
        try {
          const result = await api(`/v1/cloud/transfers/${row.id}/dispatch`, { method: 'POST', body: '{}' });
          if (result?.queued) { P.message('الإرسال محفوظ على الجهاز وهيتنفذ أول ما النت يرجع.'); await loadTransfers(); return; }
          const rows = await loadTransfers();
          const moved = afterWrite(rows, row.id, (after) => after.status === 'in_transit', 'تم إرسال التحويل.',
            'الإرسال اتبعت', (after) => `حالة التحويل لسه «${stateOf(after.status)[0]}»`);
          // The sheet opens on the row as it came back, not on a copy this screen wrote for itself.
          if (moved) showTransfer(moved);
        } catch (error) { P.message(error.message, 'error'); }
      };
    });
    $('transfersList').querySelectorAll('[data-refuse]').forEach((button) => {
      button.onclick = async () => {
        const row = visible[Number(button.dataset.refuse)];
        if (!confirm(`إلغاء التحويل ${row.document_no}؟`)) return;
        try {
          const result = await api(`/v1/cloud/transfers/${row.id}/refuse`, { method: 'POST', body: JSON.stringify({ reason: 'ملغي من برنامج الفرع' }) });
          if (result?.queued) { P.message('الرفض محفوظ على الجهاز وهيتنفذ أول ما النت يرجع.'); await loadTransfers(); return; }
          const rows = await loadTransfers();
          afterWrite(rows, row.id, (after) => after.status === 'cancelled', 'تم إلغاء التحويل.',
            'الرفض اتبعت', (after) => `حالة التحويل لسه «${stateOf(after.status)[0]}»`);
        }
        catch (error) { P.message(error.message, 'error'); }
      };
    });
    return rows;
  }

  function showTransfer(row) {
    const lines = (row.transfer_lines || []).map((line) => `<tr><td>${esc(line.variants?.models?.name || '—')}</td><td><span class="code">${esc(line.variants?.sku || '')}</span></td><td>${esc(line.variants?.size || '')}</td><td>${esc(line.variants?.color_name || '')}</td><td>${Number(line.quantity_sent || 0)}</td><td>${Number(line.quantity_received || 0)}</td></tr>`).join('');
    $('transferTitle').textContent = `التحويل ${row.document_no}`;
    const permitButton = `<div class="row-actions" style="margin-top:12px"><button class="btn primary" id="printPermitBtn">طباعة إذن A4</button><button class="btn" id="printPermitRollBtn">طباعة حرارية</button></div>`;
    $('transferBody').innerHTML = `
      <div class="notice">${stateHtml(row.status)} · من ${esc(row.from?.name || '—')} إلى ${esc(row.to?.name || '—')} · ${date(row.created_at)}</div>
      <div class="table-wrap" style="max-height:none"><table class="grid"><thead><tr><th>الصنف</th><th>الكود</th><th>المقاس</th><th>اللون</th><th>مُرسل</th><th>مُستلم</th></tr></thead><tbody>${lines || '<tr><td colspan="6">لا أسطر</td></tr>'}</tbody></table></div>
      <div id="transferTimeline" class="notice" style="margin-top:12px">جارٍ تحميل مراحل التحويل…</div>${permitButton}`;
    void (async () => {
      const host = document.getElementById('transferTimeline');
      try {
        const data = await api(`/v1/cloud/transfers/${row.id}/timeline`);
        const stages = data.stages || [];
        host.innerHTML = stages.length
          ? `<b style="display:block;margin-bottom:6px">مراحل التحويل</b>${stages.map((stage, index) => `<div style="display:flex;gap:8px;padding:3px 0"><span class="state ${index === stages.length - 1 ? 'green' : ''}">${index + 1}</span><span>${esc(stage.label)}${stage.who ? ' — ' + esc(stage.who) : ''}${stage.note ? ' · ' + esc(stage.note) : ''} <small style="color:#6a7c70">${stage.at ? date(stage.at) : ''}</small></span></div>`).join('')}`
          : `<b>مراحل التحويل</b>${data.offline ? ' — التتبع التفصيلي يحتاج إنترنت، والحالة الحالية: ' + esc(row.status) : ' — لا مراحل مسجلة بعد.'}`;
      } catch (error) { host.textContent = 'تعذر تحميل مراحل التحويل: ' + error.message; }
    })();
    $('transferSubmit').classList.add('hidden');
    $('printPermitBtn').onclick = async () => {
      const result = await window.branchConfig.printDocument(window.PERMIT.html(row, context?.company?.name), 'a4');
      if (!result?.ok) { P.message('تعذر إرسال إذن التحويل للطابعة.', 'error'); return; }
      await recordPrint('permit', row.document_no, 'إذن تحويل', { transferId: row.id }, 'a4');
      P.message(`تم إرسال إذن التحويل ${row.document_no} للطابعة.`);
    };
    // The permit on the roll: a branch whose only printer is the till's still has to hand the driver a paper.
    $('printPermitRollBtn').onclick = async () => {
      let status = null;
      try { status = await api('/v1/print/status'); } catch { status = null; }
      if (!status?.configured) { P.message('مفيش طابعة حرارية متظبطة على الجهاز ده — اطبع A4، أو ظبّط الطابعة من الإعدادات.', 'error'); return; }
      try {
        const bitmap = await window.RECEIPT.renderPermit(row, false, status.width || 576);
        await api('/v1/print/bitmap', { method: 'POST', body: JSON.stringify({ invoiceNo: row.document_no, reprint: false, bitmap }) });
        await recordPrint('permit', row.document_no, 'إذن تحويل', { transferId: row.id }, 'escpos', false);
        P.message(`تم إرسال إذن التحويل ${row.document_no} للطابعة الحرارية.`);
      } catch (error) { P.message('تعذرت الطباعة على الطابعة: ' + error.message, 'error'); }
    };
    P.openDialog('transferDialog');
  }

  function openReceiveDialog(row) {
    const lines = row.transfer_lines || [];
    $('transferTitle').textContent = `استلام التحويل ${row.document_no}`;
    $('transferBody').innerHTML = `<div class="notice">طابق كل سطر مع إذن التحويل الورقي واكتب الكمية اللي وصلت فعلًا.</div>` +
      lines.map((line, index) => {
        const remaining = Number(line.quantity_sent || 0) - Number(line.quantity_received || 0);
        return `<label class="field"><span>${esc(line.variants?.models?.name || '')} · ${esc(line.variants?.sku || '')} · ${esc(line.variants?.size || '')} · مُرسل ${Number(line.quantity_sent || 0)} · متبقي ${remaining}</span><input type="number" min="0" max="${remaining}" value="${remaining}" data-receive-line="${index}"/></label>`;
      }).join('');
    $('transferSubmit').classList.remove('hidden');
    $('transferSubmit').textContent = 'تسجيل الاستلام';
    $('transferSubmit').onclick = async () => {
      const payload = lines.map((line, index) => ({ variantId: line.variant_id, quantity: Number(document.querySelector(`[data-receive-line="${index}"]`).value || 0) }));
      try {
        const result = await api(`/v1/cloud/transfers/${row.id}/receive`, { method: 'POST', body: JSON.stringify({ lines: payload }) });
        P.closeDialog('transferDialog');
        // Offline the action is only queued: saying the stock arrived would be a lie the shop acts on.
        if (result?.queued) { P.message('الاستلام محفوظ على الجهاز وهيتسجل أول ما النت يرجع.'); await loadTransfers(); return; }
        // The database answered with the status it wrote; the row is read again and has to hold that same status.
        const rows = await loadTransfers();
        afterWrite(rows, row.id, (after) => after.status === result.status,
          result.status === 'completed' ? 'تم استلام التحويل بالكامل وأُضيف لمخزون الفرع.' : 'تم تسجيل الاستلام الجزئي.',
          'الاستلام اتسجل', (after) => `حالة التحويل لسه «${stateOf(after.status)[0]}»`);
      } catch (error) { P.message(error.message, 'error'); }
    };
    P.openDialog('transferDialog');
  }

  // branch_availability returns the exact location id and kind with every row, precisely so the request
  // does not depend on reading another branch's locations - which this account cannot. Matching on
  // branch_id against our own locations list dropped every option and told the cashier no branch had it.
  function sourceOptions(availability, variantId) {
    const own = ownLocation()?.id;
    return (availability || [])
      .filter((row) => row.variant_id === variantId && Number(row.available) > 0 && row.location_id && row.location_id !== own && (row.location_kind || 'branch') === 'branch')
      .map((row) => ({ value: row.location_id, label: `${row.branch_name} — متاح ${row.available}` }));
  }

  async function openTransferDialog(variant) {
    if (!variant?.id) { P.message('اختار صنفًا الأول من شاشة المخازن.', 'error'); return; }
    $('transferTitle').textContent = 'طلب تحويل من فرع';
    $('transferBody').innerHTML = `<div class="notice">جارٍ قراءة أرصدة الفروع…</div>`;
    $('transferSubmit').classList.remove('hidden');
    $('transferSubmit').textContent = 'إرسال الطلب';
    P.openDialog('transferDialog');
    let options = [];
    try {
      const availability = await api(`/v1/cloud/availability?variant_id=${encodeURIComponent(variant.id)}`);
      options = sourceOptions(availability, variant.id);
    } catch (error) {
      $('transferBody').innerHTML = `<div class="notice error">${esc(error.message || 'تعذر قراءة أرصدة الفروع.')}</div>`;
      return;
    }
    $('transferBody').innerHTML = `
      <div class="notice">${esc(variant.models?.name || '')} · ${esc(variant.sku || '')} · ${esc(variant.size || '')} · ${esc(variant.color_name || '')}</div>
      ${options.length ? `<label class="field"><span>من فرع</span><select id="transferFrom">${options.map((option) => `<option value="${option.value}">${esc(option.label)}</option>`).join('')}</select></label>
      <label class="field"><span>الكمية</span><input id="transferQty" type="number" min="1" value="1"/></label>
      <div class="notice">الطلب يوصل لمخزن فرعك بعد موافقة الفرع المرسل.</div>`
      : `<div class="notice error">مفيش فرع تاني عنده رصيد من الصنف ده دلوقتي.</div>
         <div class="notice">اطلبه من المخزن الرئيسي، وهو اللي يشوف رصيده ويوافق.</div>
         <button class="btn primary" id="askWarehouseBtn">اطلب من المخزن الرئيسي</button>`}`;
    if (!options.length) {
      $('transferSubmit').classList.add('hidden');
      $('askWarehouseBtn').onclick = () => openWarehouseRequest(variant);
    }
    $('transferSubmit').onclick = async () => {
      if (!options.length) { P.closeDialog('transferDialog'); return; }
      const fromLocationId = $('transferFrom').value;
      const quantity = Number($('transferQty').value || 0);
      if (!(quantity > 0)) { P.message('اكتب كمية صحيحة.', 'error'); return; }
      try {
        await api('/v1/cloud/transfers', { method: 'POST', body: JSON.stringify({ fromLocationId, lines: [{ variantId: variant.id, quantity }] }) });
        P.closeDialog('transferDialog');
        P.message('تم إرسال طلب التحويل.');
        await loadTransfers();
        setView('transfers');
      } catch (error) { P.message(error.message, 'error'); }
    };
  }

  /** A blind request to the central warehouse: no numbers shown, because a branch does not see the warehouse's stock. */
  async function openWarehouseRequest(variant) {
    if (!variant?.id) { P.message('اختار صنفًا الأول من شاشة المخازن.', 'error'); return; }
    $('transferTitle').textContent = 'طلب من المخزن الرئيسي';
    $('transferBody').innerHTML = `
      <div class="notice">${esc(variant.models?.name || '')} · ${esc(variant.sku || '')} · ${esc(variant.size || '')} · ${esc(variant.color_name || '')}</div>
      <div class="notice">الطلب بيروح للمخزن الرئيسي من غير أرقام — المخزن هو اللي يشوف رصيده ويوافق.</div>
      <label class="field"><span>الكمية المطلوبة</span><input id="transferQty" type="number" min="1" value="1"/></label>`;
    $('transferSubmit').classList.remove('hidden');
    $('transferSubmit').textContent = 'إرسال الطلب للمخزن';
    $('transferSubmit').onclick = async () => {
      const quantity = Number($('transferQty').value || 0);
      if (!(quantity > 0)) { P.message('اكتب كمية صحيحة.', 'error'); return; }
      try {
        // The database picks the warehouse itself and returns no stock numbers, so the branch stays blind.
        const result = await api('/v1/cloud/warehouse-request', { method: 'POST', body: JSON.stringify({ variantId: variant.id, quantity }) });
        P.closeDialog('transferDialog');
        P.message(result.queued ? 'الطلب محفوظ على الجهاز وهيتسجل أول ما النت يرجع.' : 'تم إرسال الطلب للمخزن.');
        await loadTransfers();
        setView('transfers');
      } catch (error) { P.message(error.message, 'error'); }
    };
    P.openDialog('transferDialog');
  }

  // --- sales -----------------------------------------------------------------------------
  async function loadSales(force) {
    const branchAccount = session?.staff?.role === 'branch';
    const branchName = context?.branch?.name;
    const title = branchAccount ? (branchName ? `الفواتير والمبيعات · ${branchName}` : 'فواتير الفرع ومبيعاته') : MODULES.sales.title;
    $('salesTitle').textContent = title;
    if (view === 'sales') $('pageTitle').textContent = title;
    const branchSelector = $('salesBranch');
    branchSelector.classList.toggle('hidden', branchAccount);
    branchSelector.disabled = branchAccount;
    if (branchAccount) branchSelector.replaceChildren();
    const meta = await fetchMirror('sales', { refresh: force });
    const rows = meta.rows || [];
    // The cloud flags some invoices when they reach it (an offline oversell, say). This till knows which of its
    // own invoices were flagged; the cashier must see that on the row, not learn it from the manager tomorrow.
    const flags = new Map();
    const localByInvoice = new Map();
    try {
      const local = await request('/v1/sales?limit=100');
      (Array.isArray(local) ? local : []).forEach((row) => {
        if (Number(row.flagged)) flags.set(row.invoice_no, row.flag_reason || '');
        localByInvoice.set(row.invoice_no, { id: row.id, status: row.status });
      });
    } catch { /* the mirror is still usable without the flags */ }
    cache.sales = rows;
    $('salesMeta').textContent = `${rows.length} فاتورة · آخر تحديث ${ago(meta.ageMs)}${meta.offline ? ' · بدون إنترنت' : ''}`;
    // The list is a copy the device keeps, not a live query: say so once, in place, and say when it was last synced.
    const syncNote = $('salesSyncNote');
    if (syncNote) {
      const stale = Boolean(meta.offline) || Number(meta.ageMs || 0) > 10 * 60 * 1000;
      syncNote.textContent = `${meta.offline ? 'الجهاز مش متصل دلوقتي — القايمة دي نسخة محفوظة' : 'القايمة دي نسخة محفوظة على الجهاز'} · آخر مزامنة ${ago(meta.ageMs)}${stale ? ' · ممكن تكون قديمة، اضغط تحديث' : ''}`;
      syncNote.style.display = '';
      syncNote.classList.toggle('warn', stale);
    }
    const text = ($('salesSearch').value || '').trim().toLowerCase();
    const status = $('salesStatus').value;
    const branchPick = branchAccount ? '' : branchSelector.value;
    if (!branchAccount) {
      const names = [...new Set(rows.map((row) => row.branches?.name).filter(Boolean))];
      const current = $('salesBranch').value;
      $('salesBranch').innerHTML = '<option value="">كل الفروع</option>' + names.map((name) => `<option value="${esc(name)}"${name === current ? ' selected' : ''}>${esc(name)}</option>`).join('');
    }
    const range = rangeOf('sales');
    const filtered = rows.filter((row) => {
      if (branchPick && (row.branches?.name || '') !== branchPick) return false;
      if (status && row.status !== status) return false;
      if (!within(row.occurred_at, range)) return false;
      return matches(text, row.invoice_no, row.customers?.name);
    });
    bindSort('salesList', () => loadSales().catch(() => {}));
    P.refreshSales = () => loadSales(false).catch(() => {});
    const slice = renderPaged('salesList', sortRows('salesList', filtered), (row, index) => {
      const pieces = (row.sale_lines || []).reduce((sum, line) => sum + Number(line.quantity || 0), 0);
      return `<tr>
      <td><b class="code">${esc(row.invoice_no)}</b>${row.sync_status === 'pending' ? ' <small class="tag">لم تتزامن</small>' : ''}${row.over_quota ? ' <small class="tag">فوق الحصة</small>' : ''}${flags.has(row.invoice_no) ? ` <small class="tag" style="background:#fdecec;color:#a11;border-color:#f3c2c2" title="${esc(flags.get(row.invoice_no))}">اتعلّمت عند المزامنة</small>` : ''}</td>
      <td>${esc(row.branches?.name || context?.branch?.name || '—')}</td>
      <td>${esc(row.customers?.name || 'عميل نقدي')}</td>
      <td>${pieces}</td>
      <td>${window.__warehouseAccount ? '—' : money(row.total_minor)}</td>
      <td>${money(row.paid_minor)}</td>
      <td>${stateHtml(row.status)}</td>
      <td>${date(row.occurred_at)}</td>
      <td class="row-actions"><button class="btn small" data-sale="${index}">عرض وطباعة</button>${!isWarehouseAccount() && localByInvoice.get(row.invoice_no)?.status === 'posted' ? `<button class="btn small" data-void="${index}">إلغاء</button>` : ''}</td>
    </tr>`;
    }, '<tr><td colspan="9"><div class="empty"><b>لا توجد فواتير</b>ستظهر الفواتير هنا بعد مزامنة نقاط البيع.</div></td></tr>', () => loadSales(false).catch(() => {}));
    $('salesList').querySelectorAll('[data-sale]').forEach((button) => { button.onclick = () => { const row = slice[Number(button.dataset.sale)]; return showSale(row.id, row.invoice_no); }; });
    // Cancelling is a correction with a name on it: the dialog says which invoice and how much, and nothing
    // moves until the person types why.
    $('salesList').querySelectorAll('[data-void]').forEach((button) => {
      button.onclick = () => {
        const row = slice[Number(button.dataset.void)];
        const local = localByInvoice.get(row.invoice_no);
        if (!local) return;
        openVoid(local.id, row.invoice_no, Number(row.total_minor || 0));
      };
    });
    bindFilters('sales', () => loadSales(false).catch(() => {}));
  }

  /**
   * The till's own copy of one invoice, in the shape the sales screen draws. Offline the mirror read fails, but the
   * sale is on this machine: the screen must show it rather than tell the cashier its own invoice does not exist.
   */
  async function localSale(invoiceNo) {
    if (!invoiceNo) return null;
    try {
      const rows = await request('/v1/sales?limit=100');
      const row = (rows || []).find((item) => item.invoice_no === invoiceNo);
      if (!row) return null;
      const receipt = await request(`/v1/sales/${row.id}/receipt`);
      const lines = (receipt.lines || []).map((line) => ({
        quantity: line.quantity, unit_price_minor: line.unit_price_minor, discount_minor: line.discount_minor,
        variants: { sku: line.sku, size: line.size, color_name: line.color, models: { name: line.name } },
      }));
      return {
        id: receipt.id, invoice_no: receipt.invoice_no, occurred_at: receipt.occurred_at, status: receipt.status,
        total_minor: receipt.total_minor, paid_minor: receipt.paid_minor, discount_minor: receipt.discount_minor || 0,
        customers: receipt.customer ? { name: receipt.customer.name, phone_last4: receipt.customer.phone_last4 } : null,
        branches: { name: receipt.branch?.name || context?.branch?.name }, sale_lines: lines,
        sale_payments: receipt.payments || [],
      };
    } catch { return null; }
  }

  /** The sale a reprint needs: the mirror or the cloud, and the till's own row when neither can be read offline. */
  async function saleForReprint(saleId, invoiceNo) {
    try { return await api(`/v1/sales/reprint/${saleId}`); }
    catch (error) {
      const local = await localSale(invoiceNo);
      if (!local) throw error;
      return local;
    }
  }

  async function showSale(id, invoiceNo) {
    let sale;
    try { sale = await api(`/v1/cloud/sales/${id}`); }
    catch (error) {
      // Only a sale neither side has is missing: try the till's own row before saying so.
      const fallback = await localSale(invoiceNo);
      if (!fallback) { P.message(error.message, 'error'); return; }
      sale = fallback;
    }
    const lines = (sale.sale_lines || []).map((line) => `<tr><td>${esc(line.variants?.models?.name || '—')}</td><td><span class="code">${esc(line.variants?.sku || '')}</span></td><td>${esc(line.variants?.size || '')}</td><td>${esc(line.variants?.color_name || '')}</td><td>${Number(line.quantity || 0)}</td><td>${money(line.unit_price_minor)}</td><td>${money(Number(line.quantity || 0) * Number(line.unit_price_minor || 0))}</td></tr>`).join('');
    $('saleTitle').textContent = `الفاتورة ${sale.invoice_no}`;
    $('saleBody').innerHTML = `
      <div class="notice">${date(sale.occurred_at)} · ${esc(sale.branches?.name || context?.branch?.name || '')} · ${esc(sale.customers?.name || 'عميل نقدي')} ${stateHtml(sale.status)}</div>
      <div class="table-wrap" style="max-height:46vh"><table class="grid"><thead><tr><th>الصنف</th><th>الكود</th><th>المقاس</th><th>اللون</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>${lines || '<tr><td colspan="7">لا أصناف</td></tr>'}</tbody></table></div>
      <div class="total-line" style="margin-top:12px"><span>الإجمالي</span><b>${money(sale.total_minor)}</b></div>`;
    const invoice = toInvoice(sale);
    $('salePrintA4').onclick = async () => {
      const result = await window.branchConfig.printDocument(window.INVOICE.html(invoice, context?.company?.name), 'a4');
      if (!result?.ok) { P.message('تعذر إرسال الفاتورة للطابعة.', 'error'); return; }
      await recordPrint('invoice', sale.invoice_no, 'فاتورة', { saleId: sale.id }, 'a4');
      P.message(`تم إرسال الفاتورة ${sale.invoice_no} للطابعة.`);
    };
    $('salePrintReceipt').onclick = async () => { await printReceipt(sale, invoice); };
    // The same correction, reachable from the invoice itself.
    $('saleVoid').style.display = 'none';
    if (!isWarehouseAccount()) try {
      const mine = (await request('/v1/sales?limit=100')).find((row) => row.invoice_no === sale.invoice_no);
      if (mine && mine.status === 'posted') {
        $('saleVoid').style.display = '';
        $('saleVoid').onclick = () => { P.closeDialog('saleDialog'); window.openVoid(mine.id, sale.invoice_no, Number(sale.total_minor || 0)); };
      }
    } catch { /* no local row to void: the button stays hidden */ }
    P.openDialog('saleDialog');
  }

  function toInvoice(sale) {
    const lines = (sale.sale_lines || []).map((line) => ({
      name: line.variants?.models?.name, sku: line.variants?.sku, size: line.variants?.size, color: line.variants?.color_name,
      quantity: line.quantity, unitPriceMinor: line.unit_price_minor, discountMinor: line.discount_minor,
      // The price the piece is sold at, and the price it was before the offer as it stood that day (null = not on
      // offer), so the paper can show both without deriving either.
      listPriceMinor: line.list_price_minor, compareAtMinor: line.compare_at_minor,
    }));
    const subtotal = lines.reduce((sum, line) => sum + Number(line.unitPriceMinor || 0) * Number(line.quantity || 0), 0);
    return {
      invoiceNo: sale.invoice_no, at: sale.occurred_at, branch: sale.branches?.name || context?.branch?.name,
      // Who took the money. The cloud fills it from the session behind the sale, and the paper has to say it: a
      // receipt without a cashier name is a receipt nobody can be asked about.
      cashier: sale.cashier_name || sale.cashierName || null,
      customer: sale.customers?.name, phoneLast4: sale.customers?.phone_last4,
      subtotalMinor: subtotal, discountMinor: Number(sale.discount_minor || 0), totalMinor: Number(sale.total_minor || 0),
      paidMinor: Number(sale.paid_minor || 0), lines,
      returnWindowDays: RETURN_WINDOW,
    };
  }

  /** The till's own record of the sale: the only place the branch's address, its phone and the cashier's name are kept
   *  for a sale this machine rang. A sale that only ever lived in the cloud has none, and the paper falls back. */
  async function localReceipt(saleId, invoiceNo) {
    try { return await request(`/v1/sales/${saleId}/receipt`); }
    catch { return localSale(invoiceNo); }
  }
  /** Whether a receipt for this invoice has already come out of this till: the copy mark belongs on the second paper,
   *  not on the first one printed for a sale whose printer was off at the counter. */
  async function receiptPrintedBefore(invoiceNo) {
    try { const rows = await api('/v1/prints/recent?kind=receipt&limit=200'); return (rows || []).some((row) => row.ref === invoiceNo); }
    catch { return false; }
  }

  async function printReceipt(sale, invoice) {
    let status = null;
    try { status = await api('/v1/print/status'); } catch { status = null; }
    if (status?.configured) {
      try {
        // The paper has to be the paper the counter prints: the branch's address and phone and the cashier's name come
        // from the till's own record, so a receipt reprinted from the invoices screen is the same receipt and not a
        // shorter one. The copy mark follows the print log, not the button that was pressed.
        const full = await localReceipt(sale.id, sale.invoice_no);
        const printedBefore = await receiptPrintedBefore(sale.invoice_no);
        const model = full
          ? {
            invoice_no: full.invoice_no, occurred_at: full.occurred_at, total_minor: full.total_minor,
            customer: full.customer ? { name: full.customer.name } : null,
            branch: full.branch || { name: invoice.branch || '' },
            lines: (full.lines || []).map((line) => ({ name: line.name, sku: line.sku, size: line.size, color: line.color, quantity: line.quantity,
              unit_price_minor: line.unit_price_minor, discount_minor: line.discount_minor, list_price_minor: line.list_price_minor,
              compare_at_minor: line.compare_at_minor })),
            payments: (full.payments && full.payments.length) ? full.payments : (sale.sale_payments?.length ? sale.sale_payments : [{ method: 'cash', amount_minor: sale.paid_minor }]),
          }
          : {
            invoice_no: sale.invoice_no, occurred_at: sale.occurred_at, total_minor: sale.total_minor,
            customer: sale.customers ? { name: sale.customers.name } : null,
            branch: { name: invoice.branch || '' },
            lines: invoice.lines.map((line) => ({ name: line.name, sku: line.sku, size: line.size, color: line.color, quantity: line.quantity,
              unit_price_minor: line.unitPriceMinor, discount_minor: line.discountMinor, list_price_minor: line.listPriceMinor,
              compare_at_minor: line.compareAtMinor })),
            payments: sale.sale_payments?.length ? sale.sale_payments : [{ method: 'cash', amount_minor: sale.paid_minor }],
          };
        const bitmap = await window.RECEIPT.render(model, printedBefore, status.width || 576);
        await api('/v1/print/bitmap', { method: 'POST', body: JSON.stringify({ invoiceNo: sale.invoice_no, reprint: printedBefore, bitmap }) });
        await recordPrint('receipt', sale.invoice_no, 'إيصال', { saleId: sale.id }, 'escpos', printedBefore);
        P.message(printedBefore ? 'تم إرسال نسخة من الإيصال للطابعة.' : 'تم إرسال الإيصال للطابعة.');
        return true;
      } catch (error) { P.message('تعذرت الطباعة على الطابعة: ' + error.message, 'error'); return false; }
    }
    const result = await window.branchConfig.printDocument(window.INVOICE.receiptHtml(invoice, context?.company?.name), 'receipt');
    if (!result?.ok) { P.message('تعذر إرسال الإيصال للطابعة.', 'error'); return false; }
    await recordPrint('receipt', sale.invoice_no, 'إيصال', { saleId: sale.id }, 'receipt', true);
    return true;
  }

  // --- returns ---------------------------------------------------------------------------
  async function loadReturns(force) {
    const meta = await fetchMirror('returns', { refresh: force });
    const rows = meta.rows || [];
    freshnessLine(meta, 'returnsMeta');
    syncNote('returnsSyncNote', meta);
    const text = ($('returnsSearch').value || '').trim().toLowerCase();
    const range = rangeOf('returns');
    const filtered = rows.filter((row) => within(row.created_at, range) && matches(text, row.document_no, row.reason));
    bindSort('returnsList', () => loadReturns().catch(() => {}));
    renderPaged('returnsList', sortRows('returnsList', filtered), (row) => {
      const lines = row.return_lines || [];
      const refund = lines.reduce((sum, line) => sum + Number(line.refund_minor || 0), 0);
      const pieces = lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
      return `<tr>
        <td><b class="code">${esc(row.document_no)}</b></td>
        <td>${esc(row.branches?.name || context?.branch?.name || '—')}</td>
        <td>${esc(row.sales?.invoice_no || '—')}</td>
        <td>${esc(row.reason || '—')}</td>
        <td>${pieces}</td>
        <td class="row-actions"><button class="btn small" data-return-print="${esc(row.id)}">طباعة الإشعار</button></td>
      </tr>`;
    }, '<tr><td colspan="6"><div class="empty"><b>لا توجد مرتجعات</b>سجّل مرتجع من الفاتورة فوق.</div></td></tr>', () => loadReturns(false).catch(() => {}));
    $('returnsList').querySelectorAll('[data-return-print]').forEach((button) => {
      button.onclick = async () => {
        const row = (cache.returns || []).find((item) => item.id === button.dataset.returnPrint);
        if (!row) return;
        const result = await window.branchConfig.printDocument(window.PRINTS.returnSlip(row, context?.company?.name), 'a4');
        if (!result?.ok) return P.message('تعذر إرسال إشعار المرتجع للطابعة.', 'error');
        await recordPrint('return', row.document_no, 'إشعار مرتجع', { returnId: row.id }, 'a4');
        P.message(`تم إرسال إشعار المرتجع ${row.document_no} للطابعة.`);
      };
    });
    bindFilters('returns', () => loadReturns(false).catch(() => {}));
  }

  // --- attendance ------------------------------------------------------------------------
  async function loadAttendance(force) {
    const meta = await fetchMirror('attendance', { refresh: force });
    const rows = meta.rows || [];
    cache.attendance = rows;
    // The branch's staff list, so people who never clocked in still get a card - as on the website.
    let roster = [];
    try { roster = (await fetchMirror('employees')).rows || []; } catch { roster = []; }
    let rota = [];
    try { rota = (await fetchMirror('schedule')).rows || []; } catch { rota = []; }
    let monthPoints = [];
    try { monthPoints = (await fetchMirror('points')).rows || []; } catch { monthPoints = []; }
    const shiftOf = (employeeId) => {
      const row = rota.find((item) => item.employee_id === employeeId && !item.off_day && item.attendance_schedules);
      const shift = row?.attendance_schedules;
      return shift ? `${String(shift.start_time || '').slice(0, 5)} – ${String(shift.end_time || '').slice(0, 5)}` : '';
    };
    const pointsOf = (employeeId) => monthPoints.find((row) => (row.employee_id || row.id) === employeeId) || null;
    freshnessLine(meta, 'attendanceMeta');
    const today = new Date().toISOString().slice(0, 10);
    const mine = rows.filter((row) => row.employee_id === session?.staff?.userId);
    const points = mine.reduce((sum, row) => sum + Number(row.points || 0), 0);
    $('attendanceMeta').textContent = `أحداث الحضور واحتساب النقاط وفق قواعد الجدول · نقاطك ${points}`;
    // One card per employee, the way the website shows the branch: today's state, the day's points as
    // chips and the last movement. The log table under it stays as the till's own record.
    const people = new Map();
    const ownBranch = context?.branch?.name || '';
    for (const row of rows) {
      // This screen is the branch's own staff: a row that names another branch is not ours, whatever
      // the signed-in account is allowed to read. A company-wide account has no "own" branch to keep out.
      if (!isCompanyWide() && ownBranch && row.branches?.name && row.branches.name !== ownBranch) continue;
      const id = row.employee_id || row.profiles?.full_name || 'unknown';
      const person = people.get(id) || { id, name: row.profiles?.full_name || 'موظف', clockedIn: null, clockedOut: null, points: 0, counts: {}, last: '' };
      const day = String(row.occurred_at || '').slice(0, 10);
      if (day === today) {
        if (row.event_type === 'clock_in') person.clockedIn = row.occurred_at;
        if (row.event_type === 'clock_out') person.clockedOut = row.occurred_at;
        person.points += Number(row.points || 0);
        person.counts[row.event_type] = (person.counts[row.event_type] || 0) + 1;
      }
      if (!person.last || String(row.occurred_at || '') > person.last) person.last = row.occurred_at;
      people.set(id, person);
    }
    for (const employee of roster) {
      if (!employee?.id || people.has(employee.id)) continue;
      if (employee.active === false) continue;
      people.set(employee.id, { id: employee.id, name: employee.full_name || 'موظف', clockedIn: null, clockedOut: null, points: 0, counts: {}, last: '' });
    }
    const stateOf = (person) => person.clockedOut ? 'out' : person.clockedIn ? 'in' : 'none';
    const labelOf = (state) => state === 'in' ? 'داخل الوردية' : state === 'out' ? 'انصرف' : 'لم يسجل';
    const list = [...people.values()].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    const counts = { in: 0, out: 0, none: 0 };
    for (const person of list) counts[stateOf(person)] += 1;
    // One numeral system across the three tiles: one of them was being formatted with Arabic-Indic digits, so a ٢
    // sat between two 0s. Same rule as the summary at the top - plain digits everywhere.
    $('attIn').textContent = String(Number(counts.in || 0));
    $('attOut').textContent = String(Number(counts.out || 0));
    $('attMissing').textContent = String(Number(counts.none || 0));
    const me = people.get(session?.staff?.userId);
    const myState = me ? stateOf(me) : 'none';
    const myPoints = mine.filter((row) => String(row.occurred_at || '').slice(0, 10) === today).reduce((sum, row) => sum + Number(row.points || 0), 0);
    $('attLast').innerHTML = `آخر تسجيل: <b>${labelOf(myState)}</b> · نقاطك اليوم ${myPoints}`;
    $('attendanceGrid').innerHTML = list.length
      ? list.map((person) => {
        const state = stateOf(person);
        const month = pointsOf(person.id) || {};
        const shiftWindow = shiftOf(person.id);
        const chips = [
          ['green', 'في الموعد', Number(month.green_count || 0)],
          ['blue', 'تبكير', Number(month.blue_count || 0)],
          ['red', 'تأخير', Number(month.red_count || 0)],
          ['grey', 'غياب', Number(month.absence_count || 0)],
        ].map(([tone, title, value]) => `<span class="att-chip ${tone}" title="${title}">${value}</span>`).join('');
        return `<div class="att-card ${state === 'in' ? 'is-in' : ''}"><div class="att-card-head"><b>${esc(person.name)}</b><span class="state ${state === 'in' ? 'green' : state === 'out' ? 'grey' : 'amber'}">${labelOf(state)}</span></div>
          <div class="att-card-meta"><span>الشيفت: ${shiftWindow ? esc(shiftWindow) : '—'}</span><span>النقاط: <b>${Number(month.points || 0)}</b></span></div>
          <div class="att-chips">${chips}</div></div>`;
      }).join('')
      : '<div class="request-hint">لا توجد حركات حضور بعد. سجّل حضورك من «إجراء جديد».</div>';
    const text = ($('attendanceSearch').value || '').trim().toLowerCase();
    const source = $('attendanceSource').value;
    const range = rangeOf('attendance');
    const filtered = rows.filter((row) => {
      if (source && row.event_type !== source) return false;
      if (!within(row.occurred_at, range)) return false;
      return matches(text, row.profiles?.full_name);
    });
    bindSort('attendanceList', () => loadAttendance().catch(() => {}));
    renderPaged('attendanceList', sortRows('attendanceList', filtered), (row) => `<tr>
      <td>${esc(row.profiles?.full_name || '—')}</td>
      <td>${esc(row.branches?.name || context?.branch?.name || '—')}</td>
      <td>${stateHtml(row.event_type)}</td>
      <td>${Number(row.points || 0)}</td>
      <td>${esc(row.clock_source || '—')}</td>
      <td>${esc(row.reason || '—')}</td>
      <td>${date(row.occurred_at)}</td>
    </tr>`, '<tr><td colspan="7"><div class="empty"><b>لا توجد أحداث حضور</b>اضغط «إجراء جديد» لبدء اليوم.</div></td></tr>', () => loadAttendance(false).catch(() => {}));
    bindFilters('attendance', () => loadAttendance(false).catch(() => {}));
    return rows;
  }
  async function clock(eventType) {
    try {
      const result = await api('/v1/attendance', { method: 'POST', body: JSON.stringify({ eventType }) });
      // The event is written to this device first, and this list is the branch's copy of the server's table: it shows
      // the row only after the event has been pushed. So the proof is read from the device too - the row in the list,
      // or the event waiting in the outbox - and a «تم» is never said over neither.
      const rows = await loadAttendance();
      const mine = (rows || []).filter((row) => row.employee_id === session?.staff?.userId)
        .sort((a, b) => String(b.occurred_at || '').localeCompare(String(a.occurred_at || '')));
      const landedInList = mine.length > 0 && mine[0].event_type === eventType;
      let waiting = false;
      if (!landedInList && result?.id) {
        const outbox = await api('/v1/sync/outbox').catch(() => []);
        waiting = (outbox || []).some((item) => {
          try { return JSON.parse(item.payload || '{}').eventId === result.id; } catch { return false; }
        });
      }
      const word = eventType === 'clock_in' ? 'الحضور' : 'الانصراف';
      if (landedInList) P.message(`تم تسجيل ${word}.`);
      else if (waiting) P.message(`${word} اتسجل على الجهاز وهيوصل القايمة أول ما يتزامن مع السيرفر.`);
      else P.message(`${word} اتبعت، لكن مش لاقيه في القايمة ولا في المستني — اضغط تحديث.`, 'error');
      await refreshSummaryQuiet();
    } catch (error) { P.message(error.message, 'error'); }
  }
  $('attendanceReload').onclick = () => loadAttendance(true).catch(() => {});
  // «إجراء جديد» is the one action on this screen, as on the website: clock in if the signed-in person
  // has no clock-in today, otherwise clock out.
  $('attendanceAction').onclick = () => {
    const today = new Date().toISOString().slice(0, 10);
    const mineToday = (cache.attendance || []).filter((row) => row.employee_id === session?.staff?.userId && String(row.occurred_at || '').slice(0, 10) === today);
    const open = mineToday.some((row) => row.event_type === 'clock_in') && !mineToday.some((row) => row.event_type === 'clock_out');
    clock(open ? 'clock_out' : 'clock_in');
  };

  // --- shifts ----------------------------------------------------------------------------
  async function loadShifts(force) {
    const meta = await fetchMirror('shifts', { refresh: force });
    const rows = meta.rows || [];
    freshnessLine(meta, 'shiftsMeta');
    const text = ($('shiftsSearch').value || '').trim().toLowerCase();
    const status = $('shiftsStatus').value;
    const range = rangeOf('shifts');
    const filtered = rows.filter((row) => {
      if (status === 'open' && row.closed_at) return false;
      if (status === 'closed' && !row.closed_at) return false;
      if (status === 'forced' && !row.force_closed) return false;
      if (!within(row.opened_at, range)) return false;
      return matches(text, row.profiles?.full_name);
    });
    bindSort('shiftsList', () => loadShifts().catch(() => {}));
    const pageRows = renderPaged('shiftsList', sortRows('shiftsList', filtered), (row, index) => `<tr>
      <td>${esc(row.profiles?.full_name || '—')}</td>
      <td>${esc(row.branches?.name || '—')}</td>
      <td>${date(row.opened_at)}</td>
      <td>${row.closed_at ? `${date(row.closed_at)}${row.force_closed ? ' <span class="state amber">إغلاق إداري</span>' : ''}` : '<span class="state green">مفتوحة</span>'}</td>
      <td>${money(row.opening_cash_minor)}</td>
      <td>${row.closed_at ? money(row.expected_cash_minor) : '—'}</td>
      <td>${row.closed_at ? money(row.actual_cash_minor) : '—'}</td>
      <td>${row.closed_at ? money(row.variance_minor) : '—'}</td>
      <td>${!row.closed_at ? '—' : row.reviewed_at ? `<span class="state green" title="${esc(row.review_note || '')}">تمت المراجعة</span>` : '<span class="state grey">لم تُراجع</span>'}</td>
      <td class="row-actions">${!can('shifts') ? '—' : !row.closed_at ? `<button class="btn small danger" data-force-close="${index}">إغلاق إداري</button>` : !row.reviewed_at ? `<button class="btn small" data-review="${index}">مراجعة</button>` : '—'}</td>
    </tr>`, '<tr><td colspan="10"><div class="empty"><b>لا توجد ورديات</b>تظهر الورديات بعد أول فتح وردية من نقطة البيع.</div></td></tr>', () => loadShifts(false).catch(() => {}));
    bindFilters('shifts', () => loadShifts(false).catch(() => {}));
    $('shiftsList').querySelectorAll('[data-review]').forEach((button) => {
      button.onclick = () => openShiftDialog('review', pageRows[Number(button.dataset.review)]);
    });
    $('shiftsList').querySelectorAll('[data-force-close]').forEach((button) => {
      button.onclick = () => openShiftDialog('force', pageRows[Number(button.dataset.forceClose)]);
    });
    return rows;
  }

  // Reviewing a closed shift or closing a forgotten one — the same two actions the site offers.
  function openShiftDialog(kind, row) {
    if (!row) return;
    const review = kind === 'review';
    const needsReason = !review || Number(row.variance_minor || 0) !== 0;
    const veil = document.createElement('div');
    veil.className = 'veil open';
    veil.innerHTML = `<div class="dialog"><div class="dialog-head"><h3>${review ? `مراجعة وردية ${esc(row.profiles?.full_name || '')}` : 'إغلاق إداري لوردية مفتوحة'}</h3><button data-x>×</button></div>
      <div class="form">
        <div class="notice">المتوقع ${money(row.expected_cash_minor)} · الفعلي ${money(row.actual_cash_minor)} · الفرق ${money(row.variance_minor)}</div>
        ${review ? '' : `<label class="field"><span>النقد الفعلي (ج.م)</span><input id="shiftCash" type="number" min="0" step="0.01" value="${(Number(row.actual_cash_minor || 0) / 100).toFixed(2)}"/></label>`}
        <label class="field"><span>${needsReason ? (review ? 'سبب الفرق / قرار المراجعة (مطلوب)' : 'سبب الإغلاق الإداري (مطلوب)') : 'ملاحظة (اختياري)'}</span><input id="shiftNote" placeholder="${review ? 'مثال: فرق ١٢ ج.م بسبب فكة ناقصة' : 'مثال: الكاشير نسي الإغلاق نهاية اليوم'}"/></label>
        <div id="shiftError" class="notice error" style="display:none"></div>
      </div>
      <div class="dialog-actions"><button class="btn" data-x>إلغاء</button><button class="btn primary" id="shiftSubmit">${review ? 'اعتماد المراجعة' : 'إغلاق إداري'}</button></div></div>`;
    document.body.appendChild(veil);
    const close = () => veil.remove();
    veil.querySelectorAll('[data-x]').forEach((button) => { button.onclick = close; });
    veil.querySelector('#shiftSubmit').onclick = async () => {
      const note = veil.querySelector('#shiftNote').value.trim();
      const error = veil.querySelector('#shiftError');
      if (needsReason && note.length < 5) { error.textContent = 'السبب مطلوب (5 أحرف على الأقل).'; error.style.display = 'block'; return; }
      try {
        if (review) await api(`/v1/cloud/shifts/${row.id}/review`, { method: 'POST', body: JSON.stringify({ note }) });
        else {
          const cash = Math.round(Number(veil.querySelector('#shiftCash').value || 0) * 100);
          await api(`/v1/cloud/shifts/${row.id}/force-close`, { method: 'POST', body: JSON.stringify({ actualCashMinor: cash, reason: note }) });
        }
        close();
        // The shift is read again: a review shows on the row as reviewed_at, a forced close as closed_at.
        const shifts = await loadShifts();
        afterWrite(shifts, row.id, (after) => (review ? Boolean(after.reviewed_at) : Boolean(after.closed_at)),
          review ? 'تم اعتماد مراجعة الوردية.' : 'تم إغلاق الوردية إداريًا.',
          review ? 'المراجعة اتبعتت' : 'الإغلاق الإداري اتبعت',
          (after) => (review ? 'الوردية لسه مش مسجلة كمراجعة' : 'الوردية لسه مفتوحة'));
      } catch (err) { error.textContent = err.message; error.style.display = 'block'; }
    };
  }

  // --- wiring ----------------------------------------------------------------------------
  $('stockSearch').addEventListener('input', () => { if (cache.stock) loadStock(false).catch(() => {}); });
  $('stockReload').onclick = () => loadStock(true).catch((error) => renderError('stock', error));
  $('transfersReload').onclick = () => loadTransfers().catch((error) => renderError('transfers', error));
  // Exports carry every column, including the line items the row keeps folded away.
  $('transfersCsv').onclick = () => {
    const text = ($('transfersSearch').value || '').trim().toLowerCase();
    const status = $('transfersStatus').value;
    const from = $('transfersFrom').value, to = $('transfersTo').value;
    const inRange = (iso) => (!from || iso.slice(0, 10) >= from) && (!to || iso.slice(0, 10) <= to);
    const rows = (cache.transfers || []).filter((row) => (!status || row.status === status) && inRange(row.created_at) && (!text || matches(text, row.document_no, row.from?.name, row.to?.name)));
    downloadCsv('biggest-transfers', ['المستند', 'من', 'إلى', 'الحالة', 'الأصناف', 'القطع', 'التاريخ'],
      rows.map((row) => {
        const lines = row.transfer_lines || [];
        const items = lines.map((line) => `${line.variants?.sku || ''} ${line.variants?.size || ''}/${line.variants?.color_name || ''} x${line.quantity_sent || 0}`).join(' | ');
        return [row.document_no, row.from?.name || '', row.to?.name || '', stateOf(row.status)[0], items, lines.reduce((n, line) => n + Number(line.quantity_sent || 0), 0), String(row.created_at || '').slice(0, 16).replace('T', ' ')];
      }));
  };
  $('attendanceCsv').onclick = () => {
    const text = ($('attendanceSearch').value || '').trim().toLowerCase();
    const source = $('attendanceSource').value;
    const from = $('attendanceFrom').value, to = $('attendanceTo').value;
    const inRange = (iso) => (!from || iso.slice(0, 10) >= from) && (!to || iso.slice(0, 10) <= to);
    const rows = (cache.attendance || []).filter((row) => (!source || row.event_type === source) && inRange(row.occurred_at) && (!text || matches(text, row.profiles?.full_name, row.branches?.name)));
    downloadCsv('biggest-attendance', ['الموظف', 'الفرع', 'الحدث', 'النقاط', 'مصدر التسجيل', 'السبب', 'التاريخ'],
      rows.map((row) => [row.profiles?.full_name || '', row.branches?.name || '', row.event_type === 'clock_in' ? 'حضور' : row.event_type === 'clock_out' ? 'انصراف' : row.event_type, Number(row.points || 0), row.clock_source || '', row.reason || '', String(row.occurred_at || '').slice(0, 16).replace('T', ' ')]));
  };

  // Requesting stock starts with a search, never with a list of every product: the cashier types a
  // SKU, a barcode, a model name or a branch name, and only then do products appear. Another branch's
  // balance shows up inside that request and nowhere else on the till.
  let requestRun = 0;
  let requestHits = [];
  let requestShown = 0;
  const REQUEST_PAGE = 12;
  // One availability read serves the whole screen: the database hands back every branch row at once,
  // and the till keeps it for five minutes instead of asking again for each product.
  let availabilityCache = { at: 0, rows: [], error: '' };
  async function availability(force) {
    if (!force && availabilityCache.at && Date.now() - availabilityCache.at < 5 * 60_000) return availabilityCache.rows;
    try {
      const rows = await api('/v1/cloud/availability');
      availabilityCache = { at: Date.now(), rows: Array.isArray(rows) ? rows : [], error: '' };
    } catch (error) {
      // Keep the moment so a failed read is retried on the next search, not every keystroke.
      availabilityCache = { at: Date.now(), rows: [], error: error.message || 'CLOUD_OFFLINE' };
    }
    return availabilityCache.rows;
  }
  const holdersOf = (variantId) => availabilityCache.rows
    .filter((row) => row.variant_id === variantId && Number(row.available) > 0 && (row.location_kind || 'branch') === 'branch' && row.location_id !== ownLocation()?.id)
    .sort((a, b) => Number(b.available) - Number(a.available));

  function requestCardsHtml() {
    const slice = requestHits.slice(requestShown, requestShown + REQUEST_PAGE);
    const cards = slice.map((row, offset) => {
      const index = requestShown + offset;
      const holders = holdersOf(row.variant_id);
      const best = holders[0];
      return `<div class="request-card">
        <div class="request-card-main"><b>${esc(row.name || '')}</b>
          <div class="request-chips"><span class="chip code">${esc(row.sku || '')}</span><span class="chip">${esc(row.size || '')}</span><span class="chip">${esc(row.color || '')}</span>${best ? `<span class="request-branch">${esc(best.branch_name || 'فرع')}</span>` : ''}</div>
        </div>
        <div class="request-card-side">
          ${best ? `<div class="request-available"><b>${Number(best.available)}</b><span>متاح</span></div>` : ''}
          <button class="btn small primary" data-request="${index}">اطلب من الفرع</button>
        </div>
      </div>`;
    }).join('');
    const more = requestShown + REQUEST_PAGE < requestHits.length
      ? `<button class="btn small" id="requestMore">عرض المزيد (${requestHits.length - requestShown - REQUEST_PAGE} كمان)</button>`
      : '';
    return `<div class="request-count">${requestHits.length} صنف متاح في فرع تاني</div>${cards}${more}`;
  }
  function paintRequestCards() {
    const host = $('requestResults');
    host.innerHTML = requestCardsHtml();
    host.querySelectorAll('[data-request]').forEach((button) => {
      button.onclick = () => {
        const row = requestHits[Number(button.dataset.request)];
        openTransferDialog({ id: row.variant_id, sku: row.sku, size: row.size, color_name: row.color, models: { name: row.name } });
      };
    });
    const more = $('requestMore');
    if (more) more.onclick = () => { requestShown += REQUEST_PAGE; paintRequestCards(); };
  }
  async function searchForRequest() {
    const host = $('requestResults');
    const term = ($('requestSearch').value || '').trim();
    const run = ++requestRun;
    if (!term) { requestHits = []; requestShown = 0; host.innerHTML = '<div class="request-hint">اكتب كود الصنف أو اسمه أو اسم الفرع لعرض المتاح.</div>'; return; }
    host.innerHTML = '<div class="request-hint">جارٍ البحث…</div>';
    try {
      // The balances come first so a search by branch name can be answered from the same read.
      let holders = await availability();
      if (!holders.length) holders = await availability(true);
      if (run !== requestRun) return;
      const found = await api(`/v1/catalog/search?q=${encodeURIComponent(term)}`);
      if (run !== requestRun) return;
      let list = Array.isArray(found) ? found : [];
      const branchHit = availabilityCache.rows.find((row) => String(row.branch_name || '').includes(term));
      if (!list.length && branchHit) {
        // A branch name is a valid search: every product that branch can send us, most first.
        const ids = new Set(availabilityCache.rows.filter((row) => row.branch_name === branchHit.branch_name && Number(row.available) > 0).map((row) => row.variant_id));
        const all = await api('/v1/catalog/search?q=');
        list = (Array.isArray(all) ? all : []).filter((row) => ids.has(row.variant_id));
      }
      if (run !== requestRun) return;
      // Only what another branch can actually send: a product nobody else holds is not a request the
      // branch can make from here, so it never reaches the list.
      requestHits = list.filter((row) => holdersOf(row.variant_id).length > 0);
      requestShown = 0;
      if (!requestHits.length) { host.innerHTML = '<div class="request-hint">مفيش صنف متاح في فرع تاني بالكود ده. جرّب SKU أو باركود أو اسم موديل أو اسم فرع.</div>'; return; }
      paintRequestCards();
    } catch (error) {
      if (run === requestRun) host.innerHTML = `<div class="notice error">${esc(error.message || 'تعذر البحث.')}</div>`;
    }
  }
  let requestTimer = null;
  $('requestSearch').addEventListener('input', () => {
    clearTimeout(requestTimer);
    requestTimer = setTimeout(() => { searchForRequest().catch(() => {}); }, 250);
  });

  // --- the branch's own reports -----------------------------------------------------------
  // Sales, returns and stock, computed from the rows this device already mirrors, so the numbers are readable with the
  // internet down. Expenses and the cash boxes are the office's: a branch reads its own trading, not the company's money.
  let reportTab = 'sales';
  const reportDay = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const REPORT_TABLE = {
    sales: { head: ['التاريخ', 'الفواتير', 'المبيعات', 'القطع', 'المرتجعات', 'الصافي'] },
    returns: { head: ['المستند', 'التاريخ', 'الفاتورة الأصلية', 'السبب', 'القطع', 'المبلغ'] },
    stock: { head: ['الموديل', 'SKU', 'المقاس', 'اللون', 'في المخزن', 'محجوز', 'متاح'] },
  };
  const reportRange = () => rangeOf('reports');

  function salesReportRows(sales, returns) {
    const range = reportRange();
    const days = new Map();
    for (const sale of sales) {
      if (!within(sale.occurred_at, range)) continue;
      const key = reportDay(sale.occurred_at);
      const entry = days.get(key) || { day: key, invoices: 0, gross: 0, pieces: 0, refund: 0 };
      entry.invoices += 1;
      entry.gross += Number(sale.total_minor || 0);
      entry.pieces += (sale.sale_lines || []).reduce((n, line) => n + Number(line.quantity || 0), 0);
      days.set(key, entry);
    }
    for (const ret of returns) {
      if (!within(ret.created_at, range)) continue;
      const key = reportDay(ret.created_at);
      const entry = days.get(key) || { day: key, invoices: 0, gross: 0, pieces: 0, refund: 0 };
      entry.refund += (ret.return_lines || []).reduce((n, line) => n + Number(line.refund_minor || 0), 0);
      days.set(key, entry);
    }
    return [...days.values()].sort((a, b) => b.day.localeCompare(a.day)).map((row) => ({ ...row, net: row.gross - row.refund }));
  }

  function returnsReportRows(returns) {
    const range = reportRange();
    return returns.filter((row) => within(row.created_at, range)).map((row) => ({
      document: row.document_no || '—',
      day: dayOnly(row.created_at),
      invoice: (row.sales && row.sales.invoice_no) || '—',
      reason: row.reason || '',
      pieces: (row.return_lines || []).reduce((n, line) => n + Number(line.quantity || 0), 0),
      refund: (row.return_lines || []).reduce((n, line) => n + Number(line.refund_minor || 0), 0),
    })).sort((a, b) => String(b.day).localeCompare(String(a.day)));
  }

  function stockReportRows(balances) {
    return balances.map((row) => ({
      model: (row.variants && row.variants.models && row.variants.models.name) || '—',
      sku: (row.variants && row.variants.sku) || '—',
      size: (row.variants && row.variants.size) || '',
      color: (row.variants && row.variants.color_name) || '',
      onHand: Number(row.on_hand || 0),
      reserved: Number(row.reserved || 0),
      available: Number(row.available_quantity ?? (Number(row.on_hand || 0) - Number(row.reserved || 0))),
    })).sort((a, b) => a.model.localeCompare(b.model) || a.sku.localeCompare(b.sku));
  }

  async function loadReports(force) {
    const head = $('reportsHead');
    if (!head) return;
    head.innerHTML = `<tr>${REPORT_TABLE[reportTab].head.map((title) => `<th>${esc(title)}</th>`).join('')}</tr>`;
    $('reportsTabs').querySelectorAll('[data-report]').forEach((button) => button.classList.toggle('active', button.dataset.report === reportTab));
    try {
      if (reportTab === 'sales') {
        const salesMeta = await fetchMirror('sales', { refresh: force });
        const returnsMeta = await fetchMirror('returns', { refresh: force });
        cache.reportSales = salesReportRows(salesMeta.rows || [], returnsMeta.rows || []);
        const gross = cache.reportSales.reduce((n, row) => n + row.gross, 0);
        const refund = cache.reportSales.reduce((n, row) => n + row.refund, 0);
        $('reportsMeta').textContent = `${cache.reportSales.length} يوم · إجمالي ${money(gross)} · مرتجعات ${money(refund)} · صافي ${money(gross - refund)}`;
        renderPaged('reportsList', cache.reportSales, (row) => `<tr><td><span dir="ltr">${esc(row.day)}</span></td><td>${row.invoices}</td><td>${money(row.gross)}</td><td>${row.pieces}</td><td>${money(row.refund)}</td><td><b>${money(row.net)}</b></td></tr>`, '<tr><td colspan="6"><div class="empty"><b>مفيش مبيعات في الفترة دي</b></div></td></tr>', () => loadReports().catch(() => {}));
      } else if (reportTab === 'returns') {
        const meta = await fetchMirror('returns', { refresh: force });
        cache.reportReturns = returnsReportRows(meta.rows || []);
        const total = cache.reportReturns.reduce((n, row) => n + row.refund, 0);
        $('reportsMeta').textContent = `${cache.reportReturns.length} مرتجع · إجمالي ${money(total)}`;
        renderPaged('reportsList', cache.reportReturns, (row) => `<tr><td><span dir="ltr">${esc(row.document)}</span></td><td><span dir="ltr">${esc(row.day)}</span></td><td><span dir="ltr">${esc(row.invoice)}</span></td><td>${esc(row.reason)}</td><td>${row.pieces}</td><td>${money(row.refund)}</td></tr>`, '<tr><td colspan="6"><div class="empty"><b>مفيش مرتجعات في الفترة دي</b></div></td></tr>', () => loadReports().catch(() => {}));
      } else {
        // A device that never synced its stock has no balances to report: that is an empty report with a reason, not a
        // screen that failed. The stock screen itself says the same thing in its own words.
        let balances = [];
        let stockNote = '';
        try { balances = (await fetchMirror('balances', { refresh: force })).rows || []; }
        catch { stockNote = 'مفيش أرصدة مخزون محفوظة على الجهاز — اتصل بالنت مرة عشان تتحفظ.'; }
        cache.reportStock = stockReportRows(balances);
        const pieces = cache.reportStock.reduce((n, row) => n + row.available, 0);
        $('reportsMeta').textContent = stockNote || `${cache.reportStock.length} صنف · ${pieces} قطعة متاحة`;
        renderPaged('reportsList', cache.reportStock, (row) => `<tr><td>${esc(row.model)}</td><td><span dir="ltr">${esc(row.sku)}</span></td><td>${esc(row.size)}</td><td>${esc(row.color)}</td><td>${row.onHand}</td><td>${row.reserved}</td><td><b>${row.available}</b></td></tr>`, '<tr><td colspan="7"><div class="empty"><b>مفيش أرصدة على الفرع ده</b></div></td></tr>', () => loadReports().catch(() => {}));
      }
    } catch (error) { renderError('reports', error); }
  }

  function reportCsv() {
    const rows = reportTab === 'sales' ? cache.reportSales || [] : reportTab === 'returns' ? cache.reportReturns || [] : cache.reportStock || [];
    const body = reportTab === 'sales'
      ? rows.map((row) => [row.day, row.invoices, (row.gross / 100).toFixed(2), row.pieces, (row.refund / 100).toFixed(2), (row.net / 100).toFixed(2)])
      : reportTab === 'returns'
        ? rows.map((row) => [row.document, row.day, row.invoice, row.reason, row.pieces, (row.refund / 100).toFixed(2)])
        : rows.map((row) => [row.model, row.sku, row.size, row.color, row.onHand, row.reserved, row.available]);
    downloadCsv(`biggest-report-${reportTab}`, REPORT_TABLE[reportTab].head, body);
  }

  // --- the branch's customers ---------------------------------------------------------------
  // A customer reaches this screen by buying here. The company's customer file belongs to the office; the till lists the
  // people it actually served, with what they bought and when they last came in.
  async function loadCustomers() {
    const range = rangeOf('customers');
    const text = ($('customersSearch').value || '').trim().toLowerCase();
    try {
      const rows = await api('/v1/customers');
      const all = Array.isArray(rows) ? rows : [];
      cache.customers = all.filter((row) => within(row.last_at, range) && matches(text, row.name, row.phone, row.phone_last4));
      $('customersMeta').textContent = `${cache.customers.length} عميل من ${all.length} في ملف الفرع`;
      renderPaged('customersList', cache.customers, (row) => `<tr><td><b>${esc(row.name)}</b></td><td><span dir="ltr">${esc(row.phone || '—')}</span></td><td>${row.visits}</td><td>${money(row.total_minor)}</td><td><span dir="ltr">${esc(dayOnly(row.last_at))}</span></td><td><span dir="ltr">${esc(dayOnly(row.first_at))}</span></td></tr>`, '<tr><td colspan="6"><div class="empty"><b>مفيش عملاء على الفرع ده لسه</b><br>العميل بيظهر هنا أول ما يشتري من الفرع.</div></td></tr>', () => loadCustomers().catch(() => {}));
    } catch (error) { renderError('customers', error); }
  }

  function customersCsv() {
    const rows = cache.customers || [];
    downloadCsv('biggest-customers', ['العميل', 'الهاتف', 'الفواتير', 'إجمالي المشتريات', 'آخر زيارة', 'أول زيارة'], rows.map((row) => [row.name, row.phone || '', row.visits, (Number(row.total_minor || 0) / 100).toFixed(2), dayOnly(row.last_at), dayOnly(row.first_at)]));
  }

  // --- the branches and the people -----------------------------------------------------------
  // The branches a transfer can go to, and the staff of this branch. The office's list is the company's; this one names
  // the branch the account belongs to and the people who work in it.
  const ROLE_LABEL = { super_admin: 'مدير النظام', admin: 'إدارة', branch: 'مدير فرع', cashier: 'كاشير', stock_keeper: 'أمين مخزن', online_manager: 'مسؤول أونلاين', server_operator: 'مسؤول سيرفر' };

  async function loadBranches() {
    const own = (context && context.branch && context.branch.id) || (session && session.staff && session.staff.branchId) || '';
    let branches = [];
    try { branches = await api('/v1/cloud/branches'); }
    catch (error) { renderError('branches', error); }
    // The online store is not a branch a transfer can go to, so it is not in this list: it is where the website's
    // orders sit, and offering it next to القاهرة and طنطا invites a transfer nobody can receive.
    const list = (Array.isArray(branches) ? branches : []).filter((row) => row && row.active !== false && row.storefront_only !== true);
    $('branchesMeta').textContent = `${list.length} فرع · فرعك: ${(context && context.branch && context.branch.name) || '—'}`;
    renderPaged('branchesList', list, (row) => {
      const mine = String(row.id) === String(own);
      const place = mine ? 'فرعك' : row.warehouse_only ? `مخزن: ${(row.warehouse_names || []).join(' · ') || '—'}` : 'متاح للتحويل';
      return `<tr><td><b>${esc(row.name)}</b></td><td><span dir="ltr">${esc(row.code || '—')}</span></td><td><span class="state green">نشط</span></td><td>${esc(place)}</td></tr>`;
    }, '<tr><td colspan="4"><div class="empty"><b>مفيش فروع ظاهرة للحساب ده</b><br>قائمة الفروع بتيجي من الموقع وتحتاج إنترنت.</div></td></tr>', () => loadBranches().catch(() => {}));
    try {
      const meta = await fetchMirror('employees');
      const attendance = (await fetchMirror('attendance')).rows || [];
      const lastSeen = new Map();
      for (const event of attendance) {
        const id = String(event.employee_id || ''); const at = String(event.occurred_at || '');
        if (id && (!lastSeen.get(id) || at > lastSeen.get(id))) lastSeen.set(id, at);
      }
      const people = (meta.rows || []).filter((row) => !own || !row.branch_id || String(row.branch_id) === String(own));
      $('teamMeta').textContent = `${people.length} موظف على فرعك`;
      renderPaged('teamList', people, (row) => `<tr><td><b>${esc(row.full_name || '—')}</b></td><td>${esc(ROLE_LABEL[row.role] || row.role || '—')}</td><td><span class="state ${row.active === false ? 'grey' : 'green'}">${row.active === false ? 'موقوف' : 'نشط'}</span></td><td><span dir="ltr">${esc(dayOnly(lastSeen.get(String(row.id))) || '—')}</span></td></tr>`, '<tr><td colspan="4"><div class="empty"><b>مفيش موظفين على فرعك</b></div></td></tr>', () => loadBranches().catch(() => {}));
    } catch (error) {
      $('teamList').innerHTML = `<tr><td colspan="4"><div class="empty"><b>تعذر تحميل الموظفين</b><br>${esc((error && error.message) || '')}</div></td></tr>`;
    }
  }

  // --- online orders ---------------------------------------------------------------------
  // The list is the company's orders; the transitions are the API's own function, and it answers with the reason
  // when this account may not make one. The buttons are offered to whoever holds the orders key — the office decides
  // in the matrix who that is, and the API's refusal is shown as the sentence it returns.
  const ORDER_NEXT = { pending: ['confirmed', 'cancelled'], confirmed: ['preparing', 'cancelled'], preparing: ['shipped', 'cancelled'], shipped: ['fulfilled'] };
  const ORDER_LABEL = { confirmed: 'تأكيد', preparing: 'تجهيز', shipped: 'شحن', fulfilled: 'تسليم', cancelled: 'إلغاء' };
  const ORDER_STATE = { pending: ['في انتظار التأكيد', 'amber'], confirmed: ['مؤكد', 'blue'], preparing: ['قيد التجهيز', 'blue'], shipped: ['تم الشحن', 'amber'], fulfilled: ['تم التسليم', 'green'], cancelled: ['ملغي', 'red'] };
  const PAY_STATE = { unpaid: ['غير مدفوع', 'red'], awaiting_verification: ['في انتظار التحقق', 'amber'], paid: ['مدفوع', 'green'], failed: ['فشل', 'red'], refunded: ['مسترد', 'grey'] };

  async function loadOrders() {
    const rows = await api('/v1/cloud/orders');
    cache.orders = rows;
    const text = ($('ordersSearch').value || '').trim().toLowerCase();
    const status = $('ordersStatus').value;
    const filtered = (rows || []).filter((row) => {
      if (status && row.status !== status) return false;
      return matches(text, `${row.order_no || ''} ${row.customers?.name || ''}`);
    });
    $('ordersMeta').textContent = `${(rows || []).length} طلب · ${filtered.length} معروض`;
    renderPaged('ordersList', filtered, (row) => {
      const [label, tone] = ORDER_STATE[row.status] || [row.status || '—', 'grey'];
      const [payLabel, payTone] = PAY_STATE[row.payment_status] || [row.payment_status || '—', 'grey'];
      const units = (row.online_order_lines || []).reduce((sum, line) => sum + Number(line.quantity || 0), 0);
      const next = (ORDER_NEXT[row.status] || []).map((status2) => `<button class="btn small ${status2 === 'cancelled' ? '' : 'primary'}" data-order="${row.id}" data-status="${status2}">${ORDER_LABEL[status2]}</button>`).join(' ');
      const print = `<button class="btn small" data-order-print="${row.id}">طباعة الورقة</button>`;
      return `<tr><td><span class="code">${esc(row.order_no || '—')}</span></td><td>${esc(row.customers?.name || 'عميل')}</td><td>${units}</td><td>${window.__warehouseAccount ? '—' : money(row.total_minor)}</td>
        <td><span class="state ${tone}">${esc(label)}</span></td><td><span class="state ${payTone}">${esc(payLabel)}</span></td><td>${date(row.created_at)}</td><td>${[print, next].filter(Boolean).join(' ')}</td></tr>`;
    }, '<tr><td colspan="8"><div class="empty"><b>لا طلبات إلكترونية</b>مفيش طلبات من المتجر لحد دلوقتي.</div></td></tr>', () => loadOrders().catch(() => {}));
    return rows;
  }

  /** The A4 order sheet: printed from the order the API returned, so a reprint later prints the same paper. */
  async function printOrderSheet(order) {
    if (!order) return;
    try {
      const result = await window.branchConfig.printDocument(window.PRINTS.orderSheet(order, context?.company?.name), 'a4');
      if (!result?.ok) throw new Error('تعذر إرسال ورقة الطلب للطابعة.');
      await recordPrint('order', order.order_no, 'ورقة تجهيز وشحن الطلب', { orderId: order.id }, 'a4');
      P.message(`طُبعت ورقة الطلب ${order.order_no}.`);
      await loadPrints();
    } catch (error) { P.message(error.message || 'تعذر طباعة ورقة الطلب.', 'error'); }
  }

  async function changeOrderStatus(id, status) {
    try {
      await api(`/v1/cloud/orders/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) });
      // The order is read again: the row's own status has to be the one that was asked for.
      const rows = await loadOrders();
      afterWrite(rows, id, (after) => after.status === status, 'تم تحديث حالة الطلب.', 'تغيير الحالة اتبعت',
        (after) => `حالة الطلب لسه «${(ORDER_STATE[after.status] || [after.status || '—'])[0]}»`);
    } catch (error) { P.message(error.message, 'error'); }
  }

  // --- asking for a permission ---------------------------------------------------------------
  const REQUEST_STATE = { pending: ['في انتظار الإدارة', 'amber'], approved: ['موافق عليه', 'green'], denied: ['مرفوض', 'red'], rejected: ['مرفوض', 'red'], expired: ['انتهى', 'grey'], revoked: ['مسحوب', 'grey'] };

  async function loadRequests() {
    const [actions, mine] = await Promise.all([api('/v1/cloud/permission-actions'), api('/v1/cloud/permission-requests')]);
    const select = $('requestPermission');
    const current = select.value;
    select.innerHTML = (actions || []).map((row) => `<option value="${esc(row.action_key)}">${esc(row.description || row.action_key)} — ${esc(row.action_key)}</option>`).join('') || '<option value="">لا صلاحيات معرّفة</option>';
    if (current) select.value = current;
    $('requestsMeta').textContent = `${(mine || []).length} طلب`;
    renderPaged('requestsList', mine || [], (row) => {
      const [label, tone] = REQUEST_STATE[row.status] || [row.status || '—', 'grey'];
      return `<tr><td><span class="code">${esc(row.permission)}</span></td><td>${esc(row.scope || '—')}</td><td>${esc(row.reason || '—')}</td><td><span class="state ${tone}">${esc(label)}</span></td><td>${date(row.created_at)}</td><td>${row.expires_at ? date(row.expires_at) : '—'}</td></tr>`;
    }, '<tr><td colspan="6"><div class="empty"><b>لا طلبات</b>اطلب صلاحية من الفورم فوق.</div></td></tr>', () => loadRequests().catch(() => {}));
    return mine;
  }

  async function sendPermissionRequest() {
    const permission = $('requestPermission').value;
    const reason = ($('requestReason').value || '').trim();
    if (!permission) return P.message('اختر الصلاحية المطلوبة.', 'error');
    if (reason.length < 8) return P.message('اكتب سبب الطلب (8 حروف على الأقل).', 'error');
    try {
      const result = await api('/v1/cloud/permission-requests', { method: 'POST', body: JSON.stringify({ permission, scope: $('requestScope').value, reason }) });
      $('requestReason').value = '';
      // The list is read again and the new request has to be in it, pending: the office only acts on a row that landed.
      const mine = await loadRequests();
      afterWrite(mine, result?.id, (after) => after.status === 'pending', 'تم إرسال الطلب للإدارة.', 'الطلب اتبعت',
        (after) => `الطلب لسه «${(REQUEST_STATE[after.status] || [after.status || '—'])[0]}»`);
    } catch (error) { P.message(error.message, 'error'); }
  }

  // --- the print log -------------------------------------------------------------------------
  // Every document the till has printed, with the one button that brings it out again: same number, same content,
  // and a new row saying it was a copy.
  const PRINT_KIND_LABELS = { invoice: 'فاتورة', receipt: 'إيصال', label: 'ملصقات', permit: 'إذن تحويل', return: 'إشعار مرتجع', purchase: 'أمر توريد', report: 'تقرير' };

  async function loadPrints(force) {
    let rows = [];
    try { rows = await api('/v1/prints/recent?limit=100'); } catch (error) { $('printsMeta').textContent = error.message || 'تعذر قراءة سجل الطباعة'; return; }
    cache.prints = rows || [];
    $('printsMeta').textContent = `${cache.prints.length} عملية طباعة · الأحدث فوق`;
    const indexed = cache.prints.map((row, index) => ({ row, index }));
    const slice = renderPaged('printsList', indexed, ({ row }, position) => `<tr>
      <td>${esc(PRINT_KIND_LABELS[row.kind] || row.kind)}</td>
      <td><b class="code">${esc(row.ref || '—')}</b></td>
      <td>${esc(row.title || '—')}</td>
      <td>${date(row.printed_at)}</td>
      <td>${esc(row.printed_name || '—')}</td>
      <td>${Number(row.reprint) ? '<span class="state amber">نسخة</span>' : '<span class="state green">أول طباعة</span>'}</td>
      <td class="row-actions"><button class="btn small" data-reprint="${position}">إعادة طباعة</button></td>
    </tr>`, '<tr><td colspan="7"><div class="empty"><b>لا طباعة مسجلة</b>أول مستند يتطبع هيظهر هنا، وتقدر تعيد طباعته من نفس المكان.</div></td></tr>', () => loadPrints().catch(() => {}));
    $('printsList').querySelectorAll('[data-reprint]').forEach((button) => {
      const entry = slice[Number(button.dataset.reprint)];
      button.onclick = () => { if (entry) void reprintDocument(entry.row); };
    });
  }

  async function reprintDocument(entry) {
    if (!entry) return;
    const params = entry.params || {};
    try {
      if (entry.kind === 'invoice') {
        const sale = await saleForReprint(params.saleId, entry.ref);
        const result = await window.branchConfig.printDocument(window.INVOICE.html(toInvoice(sale), context?.company?.name), 'a4');
        if (!result?.ok) throw new Error('تعذر إرسال الفاتورة للطابعة.');
        await recordPrint('invoice', sale.invoice_no, 'فاتورة', { saleId: sale.id }, 'a4', true);
        P.message(`أُعيدت طباعة الفاتورة ${sale.invoice_no}.`);
      } else if (entry.kind === 'receipt') {
        const sale = await saleForReprint(params.saleId, entry.ref);
        if (await printReceipt(sale, toInvoice(sale))) P.message(`أُعيد طباعة إيصال ${sale.invoice_no}.`);
      } else if (entry.kind === 'permit' && entry.channel === 'escpos' && window.RECEIPT.renderPermit) {
        const rows = (await fetchMirror('transfers')).rows || [];
        const row = rows.find((item) => item.id === params.transferId);
        if (!row) throw new Error('التحويل مش موجود في نسخة الفرع.');
        let status = null;
        try { status = await api('/v1/print/status'); } catch { status = null; }
        if (!status?.configured) throw new Error('مفيش طابعة حرارية متظبطة على الجهاز ده.');
        const bitmap = await window.RECEIPT.renderPermit(row, true, status.width || 576);
        await api('/v1/print/bitmap', { method: 'POST', body: JSON.stringify({ invoiceNo: row.document_no, reprint: true, bitmap }) });
        await recordPrint('permit', row.document_no, 'إذن تحويل', { transferId: row.id }, 'escpos', true);
        P.message(`أُعيد طباعة إذن التحويل ${row.document_no} على الطابعة الحرارية.`);
      } else if (entry.kind === 'permit') {
        const rows = (await fetchMirror('transfers')).rows || [];
        const row = rows.find((item) => item.id === params.transferId);
        if (!row) throw new Error('التحويل مش موجود في نسخة الفرع.');
        const result = await window.branchConfig.printDocument(window.PERMIT.html(row, context?.company?.name), 'a4');
        if (!result?.ok) throw new Error('تعذر إرسال إذن التحويل للطابعة.');
        await recordPrint('permit', row.document_no, 'إذن تحويل', { transferId: row.id }, 'a4', true);
        P.message(`أُعيد طباعة إذن التحويل ${row.document_no}.`);
      } else if (entry.kind === 'return') {
        // A return receipt that came off the roll goes back to the roll; the A4 slip is the one the website prints.
        // Reprinting the other paper gave a different document under the same number.
        if (entry.channel === 'escpos' && params.returnId && window.printReturn) {
          if (await window.printReturn(params.returnId, true)) P.message(`أُعيد طباعة إيصال المرتجع ${entry.ref}.`);
          return;
        }
        const rows = (await fetchMirror('returns')).rows || [];
        const row = rows.find((item) => item.id === params.returnId);
        if (!row) throw new Error('المرتجع مش موجود في نسخة الفرع.');
        const result = await window.branchConfig.printDocument(window.PRINTS.returnSlip(row, context?.company?.name), 'a4');
        if (!result?.ok) throw new Error('تعذر إرسال إشعار المرتجع للطابعة.');
        await recordPrint('return', row.document_no, 'إشعار مرتجع', { returnId: row.id }, 'a4', true);
        P.message(`أُعيد طباعة إشعار المرتجع ${row.document_no}.`);
      } else if (entry.kind === 'purchase') {
        const rows = await api('/v1/cloud/purchases');
        const row = (rows || []).find((item) => item.id === params.receiptId);
        if (!row) throw new Error('أمر التوريد مش موجود.');
        const result = await window.branchConfig.printDocument(window.PRINTS.purchaseOrder(row, context?.company?.name), 'a4');
        if (!result?.ok) throw new Error('تعذر إرسال أمر التوريد للطابعة.');
        await recordPrint('purchase', row.document_no, 'أمر توريد', { receiptId: row.id }, 'a4', true);
        P.message(`أُعيد طباعة أمر التوريد ${row.document_no}.`);
      } else if (entry.kind === 'order') {
        const rows = await api('/v1/cloud/orders');
        const row = (rows || []).find((item) => item.id === params.orderId);
        if (!row) throw new Error('الطلب مش موجود أو مش متاح للحساب ده.');
        const result = await window.branchConfig.printDocument(window.PRINTS.orderSheet(row, context?.company?.name), 'a4');
        if (!result?.ok) throw new Error('تعذر إرسال ورقة الطلب للطابعة.');
        await recordPrint('order', row.order_no, 'ورقة تجهيز وشحن الطلب', { orderId: row.id }, 'a4', true);
        P.message(`أُعيدت طباعة ورقة الطلب ${row.order_no}.`);
      } else if (entry.kind === 'label') {
        await reprintLabels();
      } else if (entry.kind === 'report') {
        const result = await window.branchConfig.printDocument(window.PRINTS.report(params.summary || {}, context?.company?.name), 'a4');
        if (!result?.ok) throw new Error('تعذر إرسال التقرير للطابعة.');
        await recordPrint('report', entry.ref, (params.summary && params.summary.title) || 'تقرير', { summary: params.summary || {} }, 'a4', true);
        P.message('أُعيد طباعة التقرير.');
      } else {
        throw new Error('نوع المستند ده مش معروف للبرنامج.');
      }
      await loadPrints();
    } catch (error) {
      P.message(error.message || 'تعذر إعادة الطباعة.', 'error');
    }
  }

  /** The report on the screen, printed as it stands: the same numbers, then the same numbers again on a reprint. */
  async function printReport() {
    const table = $('reportsList') ? $('reportsList').querySelector('table') : null;
    if (!table) return P.message('افتح تقريرًا الأول.', 'error');
    const columns = [...table.querySelectorAll('thead th')].map((cell) => cell.textContent.trim());
    const rows = [...table.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((cell) => cell.textContent.trim()));
    if (!rows.length) return P.message('التقرير فاضي — مفيش أسطر تتطبع.', 'error');
    const title = $('reportsTitle') ? $('reportsTitle').textContent.trim() : 'تقرير';
    const summary = { title: title || 'تقرير', subtitle: context?.branch?.name || '', meta: [['الفرع', context?.branch?.name || '—'], ['وقت الطباعة', new Date().toLocaleString('en-GB')]], columns, rows };
    const result = await window.branchConfig.printDocument(window.PRINTS.report(summary, context?.company?.name), 'a4');
    if (!result?.ok) return P.message('تعذر إرسال التقرير للطابعة.', 'error');
    await recordPrint('report', `${title || 'تقرير'} · ${new Date().toISOString().slice(0, 16)}`, title || 'تقرير', { summary }, 'a4');
    P.message('تم إرسال التقرير للطابعة.');
  }

  // --- product labels ----------------------------------------------------------------------
  // The design is the office's row in label_templates; this screen only picks what to print. The print itself is
  // silent and goes to the saved label printer at the template's millimetres — the one thing a browser cannot do.
  const labelState = { product: null, sizes: [], picked: new Set(), template: null };
  let labelPrintersLoaded = false;
  let labelSearchTimer = null;

  async function loadLabels(force) {
    if (force || !labelState.template) {
      try { labelState.template = await api('/v1/labels/template'); } catch { labelState.template = labelState.template || null; }
    }
    await fillLabelPrinters();
    renderLabelCount();
  }

  async function fillLabelPrinters() {
    const select = $('labelsPrinter');
    if (!labelPrintersLoaded) {
      try {
        const result = await api('/v1/print/printers');
        const printers = (result && result.printers) || [];
        select.innerHTML = printers.map((printer) => `<option value="${esc(printer.name)}">${esc(printer.name)}</option>`).join('') || '<option value="">لا طابعات ظاهرة على الجهاز</option>';
      } catch { select.innerHTML = '<option value="">تعذر قراءة طابعات الجهاز</option>'; }
      labelPrintersLoaded = true;
    }
    let saved = '';
    try { const status = await api('/v1/print/status'); saved = (status && status.labelPrinter) || ''; } catch { saved = ''; }
    if (saved) {
      if (![...select.options].some((option) => option.value === saved)) select.insertAdjacentHTML('afterbegin', `<option value="${esc(saved)}">${esc(saved)}</option>`);
      select.value = saved;
    }
  }

  async function searchLabels() {
    const text = ($('labelsSearch').value || '').trim();
    const box = $('labelsResults');
    if (text.length < 2) { box.innerHTML = ''; return; }
    let rows = [];
    try { rows = await api(`/v1/labels/products?q=${encodeURIComponent(text)}`); }
    catch (error) { box.innerHTML = `<div class="empty">${esc(error.message || 'تعذر البحث في الكتالوج')}</div>`; return; }
    box.innerHTML = (rows || []).map((row) => `<button data-label-product="${esc(row.id)}" class="${labelState.product && labelState.product.id === row.id ? 'active' : ''}"><b>${esc(row.name)}</b> <small>${esc(row.code || '')} · ${Number(row.sizes || 0)} مقاس</small></button>`).join('')
      || '<div class="empty">مفيش منتج بالاسم أو الكود ده.</div>';
    box.querySelectorAll('[data-label-product]').forEach((button) => {
      button.onclick = () => { void pickLabelProduct((rows || []).find((row) => row.id === button.dataset.labelProduct)); };
    });
  }

  async function pickLabelProduct(product) {
    if (!product) return;
    labelState.product = product;
    $('labelsSearch').value = product.name || product.code || '';
    $('labelsResults').innerHTML = '';
    let sizes = [];
    try { sizes = await api(`/v1/labels/sizes?product=${encodeURIComponent(product.id)}`); } catch { sizes = []; }
    labelState.sizes = Array.isArray(sizes) ? sizes : [];
    labelState.picked = new Set(labelState.sizes.map((variant) => variant.id));
    renderLabelSizes();
    renderLabelCount();
  }

  function renderLabelSizes() {
    const box = $('labelsSizes');
    if (!labelState.sizes.length) { box.innerHTML = '<small>المنتج ده ملوش مقاسات مسجلة.</small>'; return; }
    box.innerHTML = labelState.sizes.map((variant) => `<label class="label-size ${labelState.picked.has(variant.id) ? 'on' : ''}"><input type="checkbox" ${labelState.picked.has(variant.id) ? 'checked' : ''} data-label-size="${esc(variant.id)}"/><b>${esc(variant.size || '—')}</b><small>${esc(variant.color || '')}</small><code>${esc(variant.sku || '')}</code></label>`).join('');
    box.querySelectorAll('[data-label-size]').forEach((input) => {
      input.onchange = () => {
        if (input.checked) labelState.picked.add(input.dataset.labelSize); else labelState.picked.delete(input.dataset.labelSize);
        input.closest('.label-size').classList.toggle('on', input.checked);
        renderLabelCount();
      };
    });
  }

  const labelCopies = () => Math.min(100, Math.max(1, Number($('labelsCount').value) || 1));

  function renderLabelCount() {
    const chosen = labelState.sizes.filter((variant) => labelState.picked.has(variant.id));
    const copies = labelCopies();
    const total = chosen.length * copies;
    const template = labelState.template || {};
    const width = Number(template.width_mm || 50), height = Number(template.height_mm || 30);
    $('labelsCountLine').innerHTML = labelState.product
      ? `سيتم طباعة <b>${total}</b> ملصق: <b>${chosen.length}</b> مقاس/لون × <b>${copies}</b> نسخة لكل مقاس — على ورق ${width} × ${height} مم، ملصق واحد في كل صفحة.`
      : 'اختَر منتجًا أولًا.';
    $('labelsPrint').disabled = !total;
  }

  /** Print a label set, from the screen or from the log. One path, so a reprint is the same document. */
  async function printLabelSet(set, reprint) {
    const printer = $('labelsPrinter').value || '';
    if (!printer) { P.message(window.LABELS.errorText('LABEL_PRINTER_REQUIRED'), 'error'); return false; }
    const template = labelState.template || {};
    const variants = set.variants || [];
    const items = [];
    for (const variant of variants) {
      for (let copy = 0; copy < Number(set.copies || 1); copy += 1) {
        items.push({ sku: variant.sku, size: variant.size, color: variant.color, price_minor: variant.price_minor, name: set.productName });
      }
    }
    const html = window.LABELS.document({ items, template, company: context?.company?.name || 'BIGGEST' });
    $('labelsPrint').disabled = true;
    try {
      const result = await window.branchConfig.printLabels({ html, widthMm: Number(template.width_mm || 50), heightMm: Number(template.height_mm || 30), printer });
      if (!result || !result.ok) { P.message(window.LABELS.errorText(result && result.error), 'error'); return false; }
      try {
        await api('/v1/labels/printed', { method: 'POST', body: JSON.stringify({
          productId: set.productId || '', productName: set.productName || '', copies: Number(set.copies || 1),
          reprint: Boolean(reprint), variants: variants.map((variant) => ({ id: variant.id, sku: variant.sku, size: variant.size, color: variant.color })),
        }) });
      } catch { /* the label is on its way; the log can be behind without stopping the paper */ }
      P.message(`تم إرسال ${items.length} ملصق إلى ${printer}${reprint ? ' — نسخة' : ''}.`);
      return true;
    } finally {
      renderLabelCount();
    }
  }

  async function printLabels() {
    const chosen = labelState.sizes.filter((variant) => labelState.picked.has(variant.id));
    if (!chosen.length) return P.message('اختَر مقاسًا واحدًا على الأقل.', 'error');
    await printLabelSet({
      productId: labelState.product?.id || '',
      productName: labelState.product?.name || '',
      copies: labelCopies(),
      variants: chosen,
    }, false);
  }

  /** The same set again, without repeating the search: the last label set the till printed. */
  async function reprintLabels() {
    let last = null;
    try { last = await api('/v1/labels/last'); } catch { last = null; }
    if (!last || !last.set || !(last.set.variants || []).length) return P.message('مفيش ملصقات اتعملت قبل كده على الجهاز ده.', 'error');
    const set = last.set;
    if (set.productId && !set.variants.every((variant) => variant.price_minor)) {
      try {
        const sizes = await api(`/v1/labels/sizes?product=${encodeURIComponent(set.productId)}`);
        const byId = new Map((sizes || []).map((variant) => [variant.id, variant]));
        set.variants = set.variants.map((variant) => ({ ...variant, price_minor: byId.get(variant.id)?.price_minor ?? variant.price_minor }));
      } catch { /* prices come back when the catalogue does; the label still prints without one */ }
    }
    await printLabelSet(set, true);
  }

  async function saveLabelPrinter() {
    const name = $('labelsPrinter').value || '';
    if (!name) return P.message('اختَر طابعة الملصقات الأول.', 'error');
    try {
      await api('/v1/labels/printer', { method: 'POST', body: JSON.stringify({ name }) });
      P.message(`اتحفظت طابعة الملصقات: ${name}`);
    } catch (error) { P.message(error.message || 'تعذر حفظ الطابعة.', 'error'); }
  }

  // The online orders and the reports screens left this program, so their wiring left with them: every handler below
  // belongs to a screen that is still on the nav.
  $('requestsReload').onclick = () => loadRequests().catch(() => {});
  $('customersReload').onclick = () => loadCustomers().catch(() => {});
  $('customersCsv').onclick = customersCsv;
  $('branchesReload').onclick = () => loadBranches().catch(() => {});
  $('reportsReload').onclick = () => loadReports(true).catch(() => {});
  $('reportsCsv').onclick = reportCsv;
  document.querySelectorAll('[data-report]').forEach((button) => button.addEventListener('click', () => { reportTab = button.dataset.report; void loadReports(); }));
  bindFilters('customers', () => loadCustomers().catch(() => {}));
  bindFilters('reports', () => loadReports().catch(() => {}));
  $('printsReload').onclick = () => loadPrints(true).catch(() => {});
  $('labelsReload').onclick = () => loadLabels(true).catch(() => {});
  $('labelsSearch').addEventListener('input', () => { clearTimeout(labelSearchTimer); labelSearchTimer = setTimeout(() => { searchLabels().catch(() => {}); }, 250); });
  $('labelsCount').addEventListener('input', renderLabelCount);
  $('labelsAll').onclick = () => {
    const all = labelState.picked.size === labelState.sizes.length && labelState.sizes.length > 0;
    labelState.picked = new Set(all ? [] : labelState.sizes.map((variant) => variant.id));
    renderLabelSizes(); renderLabelCount();
  };
  $('labelsSavePrinter').onclick = saveLabelPrinter;
  $('labelsPrint').onclick = printLabels;
  $('labelsReprint').onclick = () => { reprintLabels().catch((error) => P.message(error.message || 'تعذر إعادة طباعة الملصق.', 'error')); };
  $('requestSubmit').onclick = sendPermissionRequest;
  $('salesReload').onclick = () => loadSales(true).catch((error) => renderError('sales', error));
  $('returnsReload').onclick = () => loadReturns(true).catch((error) => renderError('returns', error));
  $('shiftsReload').onclick = () => loadShifts(true).catch((error) => renderError('shifts', error));

  const originalShiftButton = $('shiftBtn');
  originalShiftButton.addEventListener('click', () => { setTimeout(() => { if (session) loadShifts().catch(() => {}); }, 1200); });

  boot();
  return {
    reload: (name) => loadView(name),
    sessionStopped,
    loadReturns,
    loadSales,
    // The catalogue and the documents list live in parity.js and share this pager, so every table pages the same way.
    renderPaged,
    paintPager,
    context: () => context,
    session: () => session,
  };
})();
