import { readProgress } from './bootstrap.js';
import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import crypto from 'node:crypto';
import { z } from 'zod';
import { db, addOutbox, getBranchLocationId } from './db.js';
import { createSale, createReturn } from './sales.js';
import { startSync } from './sync.js';
import { startLocalBackup } from './backup.js';
import { printerConfig, buildReceiptJob, buildTestJob, sendJob, listPrinterQueues, savePrinterConfig } from './printer.js';
import { STAFF_SIGNIN_ENABLED, closeSession, openSession, rememberCredential, resolveSession, verifyCachedCredential, verifyOnline } from './staff-auth.js';

const app = express();
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(express.json({ limit: '256kb' }));
const token = process.env.BRANCH_LOCAL_TOKEN || '';
if (process.env.NODE_ENV === 'production' && token.length < 32) {
  console.error('BRANCH_LOCAL_TOKEN must contain at least 32 characters before production use');
  process.exit(1);
}
app.use((req, res, next) => {
  if (req.path === '/health') return next();
  if (!token || !req.get('x-branch-token') || !safeEqual(req.get('x-branch-token')!, token)) return res.status(401).json({ error: 'UNAUTHORIZED' });
  next();
});
// Staff sign-in (BRANCH_STAFF_SIGNIN=1): the person at the till signs in with their own account and
// staff routes require that session. The device token above still gates the whole API.
const STAFF_ROUTES = [/^\/v1\/sales/, /^\/v1\/returns/, /^\/v1\/customers/, /^\/v1\/shifts/, /^\/v1\/attendance/, /^\/v1\/catalog\//, /^\/v1\/summary$/];
const sessionOf = (req: express.Request) => resolveSession(req.get('x-session-token') || undefined);
app.use((req, res, next) => {
  if (!STAFF_SIGNIN_ENABLED || !STAFF_ROUTES.some((pattern) => pattern.test(req.path))) return next();
  const session = sessionOf(req);
  if (!session) return res.status(401).json({ error: 'SIGN_IN_REQUIRED' });
  (req as any).staff = session.staff;
  next();
});
app.post('/v1/auth/login', async (req, res) => {
  const parsed = z.object({ email: z.string().trim().email().max(200), password: z.string().min(1).max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_SIGN_IN' });
  const online = await verifyOnline(parsed.data.email, parsed.data.password);
  if (online.staff) {
    rememberCredential(online.staff, parsed.data.password);
    return res.json(openSession(online.staff));
  }
  if (online.error === 'INVALID_CREDENTIALS') return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
  if (online.error) return res.status(403).json({ error: online.error });
  const cached = verifyCachedCredential(parsed.data.email, parsed.data.password);
  if (!cached) return res.status(401).json({ error: 'SIGN_IN_NEEDS_INTERNET' });
  return res.json({ ...openSession(cached), offline: true });
});
app.post('/v1/auth/logout', (req, res) => {
  closeSession(req.get('x-session-token') || '');
  res.json({ ok: true });
});
app.get('/v1/auth/session', (req, res) => {
  const session = sessionOf(req);
  if (!session) return res.status(401).json({ error: 'SIGN_IN_REQUIRED' });
  res.json(session);
});

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function normalizePhone(value: string) {
  let digits = value.replace(/[٠-٩]/g, (x) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(x))).replace(/[۰-۹]/g, (x) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(x))).replace(/\D/g, '');
  if (digits.startsWith('0020')) digits = digits.slice(4);
  else if (digits.startsWith('20') && digits.length > 11) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return `+20${digits}`;
}
function getTodayStart() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); }

app.get('/health', (_req, res) => res.json({
  ok: true,
  local: true,
  deviceId: process.env.BRANCH_DEVICE_ID || 'not-configured',
  pending: (db.prepare("select count(*) n from outbox where status in ('pending','failed')").get() as any).n,
  lastSync: (db.prepare("select value from sync_state where key='last_success'").get() as any)?.value || null,
  locationConfigured: !!process.env.BRANCH_LOCATION_ID,
  bootstrapped: (db.prepare("select value from sync_state where key='bootstrapped'").get() as any)?.value === '1',
  bootstrap: readProgress(db),
  lastError: (db.prepare("select value from sync_state where key='last_error'").get() as any)?.value || null,
}));

app.get('/v1/summary', (_req, res) => {
  const start = getTodayStart();
  const today = db.prepare('select count(*) invoices, coalesce(sum(total_minor),0) total_minor from sales where occurred_at>=? and training=0').get(start) as any;
  const pending = db.prepare("select count(*) n from outbox where status in ('pending','failed')").get() as any;
  const failed = db.prepare("select count(*) n from outbox where status='failed'").get() as any;
  const shift = db.prepare('select id,opened_at,opening_cash_minor from shifts where closed_at is null order by opened_at desc limit 1').get() || null;
  res.json({ today, pending: Number(pending.n), failed: Number(failed.n), shift, deviceId: process.env.BRANCH_DEVICE_ID || 'not-configured' });
});

app.get('/v1/catalog/search', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80);
  if (!q) return res.json([]);
  const like = `%${q}%`;
  const rows = db.prepare(`
    select p.id,p.model_code,p.name,p.price_minor,v.id variant_id,v.sku,v.size,v.color,v.barcode,
      coalesce(b.on_hand,0) on_hand,coalesce(b.reserved,0) reserved,
      max(0,coalesce(b.on_hand,0)-coalesce(b.reserved,0)) available
    from products p join variants v on v.product_id=p.id
    left join stock_balances b on b.variant_id=v.id and b.location_id=?
    where p.active=1 and v.active=1 and (p.name like ? or p.model_code like ? or v.sku like ? or v.barcode=?)
    order by case when v.barcode=? then 0 when v.sku=? then 1 else 2 end, p.name limit 40
  `).all(getBranchLocationId(), like, like, like, q, q, q);
  res.json(rows);
});

app.get('/v1/customers/search', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80);
  if (!q) return res.json([]);
  const phone = normalizePhone(q);
  const rows = db.prepare('select id,name,phone_normalized,phone_last4,updated_at from customers where name like ? or phone_normalized like ? or phone_last4 like ? order by updated_at desc limit 15')
    .all(`%${q}%`, `%${phone.replace('+', '')}%`, `%${q.replace(/\D/g, '')}%`);
  res.json(rows);
});

app.post('/v1/sales', (req, res) => {
  const schema = z.object({
    invoiceNo: z.string().min(5).max(40), customerId: z.string().uuid().optional(),
    lines: z.array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().positive().max(50), unitPriceMinor: z.number().int().nonnegative() })).min(1).max(100),
    paidMinor: z.number().int().nonnegative(),
    payments: z.array(z.object({ method: z.enum(['cash','card','instapay','wallet','other']), amountMinor: z.number().int().nonnegative(), reference: z.string().max(100).optional() })).min(1).max(10).optional(),
    training: z.boolean().optional(),
  }).strict();
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_SALE', details: parsed.error.flatten() });
  if (!parsed.data.training && !db.prepare('select id from shifts where closed_at is null').get()) return res.status(409).json({ error: 'SHIFT_REQUIRED', message: 'يجب فتح وردية قبل تسجيل البيع.' });
  const staff = (req as any).staff as { userId: string; displayName: string | null } | undefined;
  try { return res.status(201).json(createSale({ ...parsed.data, cashier: staff ? { id: staff.userId, name: staff.displayName || undefined } : undefined })); }
  catch (error) { return res.status(409).json({ error: (error as Error).message }); }
});

app.get('/v1/sales', (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
  const rows = db.prepare('select id,invoice_no,total_minor,paid_minor,status,training,occurred_at from sales order by occurred_at desc limit ?').all(limit);
  res.json(rows);
});

app.get('/v1/sales/:id/receipt', (req, res) => {
  const sale = db.prepare('select * from sales where id=?').get(req.params.id) as any;
  if (!sale) return res.sendStatus(404);
  const customer = sale.customer_id ? db.prepare('select name,phone_last4 from customers where id=?').get(sale.customer_id) : null;
  const lines = db.prepare('select sl.quantity,sl.unit_price_minor,v.id as variant_id,v.sku,v.size,v.color,p.name from sale_lines sl join variants v on v.id=sl.variant_id join products p on p.id=v.product_id where sl.sale_id=?').all(sale.id);
  const payments = db.prepare('select method,amount_minor,reference from sale_payments where sale_id=?').all(sale.id);
  let info: any = {};
  try { const row = db.prepare("select value from meta where key='branch_info'").get() as any; info = row ? JSON.parse(row.value) : {}; } catch { info = {}; }
  const branch = {
    name: info.name || process.env.BRANCH_NAME || 'BIGGEST',
    address: info.address || process.env.BRANCH_ADDRESS || '',
    phone: info.phone || process.env.BRANCH_PHONE || '',
    cashier: sale.cashier_name || '',
  };
  res.json({ ...sale, customer, lines, payments, branch });
});

app.post('/v1/returns', (req, res) => {
  const schema = z.object({ saleId: z.string().uuid(), documentNo: z.string().min(4).max(40), reason: z.string().min(3).max(300), lines: z.array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().positive().max(50) })).min(1).max(100) }).strict();
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_RETURN', details: parsed.error.flatten() });
  try { return res.status(201).json(createReturn(parsed.data)); }
  catch (error) { return res.status(409).json({ error: (error as Error).message }); }
});

app.post('/v1/customers', (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(120), phone: z.string().min(8).max(30) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_CUSTOMER' });
  const phoneNormalized = normalizePhone(parsed.data.phone);
  if (phoneNormalized.replace(/\D/g, '').length < 11 || phoneNormalized.replace(/\D/g, '').length > 13) return res.status(400).json({ error: 'INVALID_PHONE' });
  const existing = db.prepare('select id,name,phone_last4 from customers where phone_normalized=?').get(phoneNormalized) as any;
  if (existing) return res.status(200).json({ ...existing, existing: true });
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    const create = db.transaction(() => {
      db.prepare('insert into customers(id,name,phone_normalized,phone_last4,updated_at) values(?,?,?,?,?)').run(id, parsed.data.name, phoneNormalized, phoneNormalized.slice(-4), now);
      addOutbox('customer.upsert', { id, name: parsed.data.name, phoneNormalized, updatedAt: now });
    });
    create();
    return res.status(201).json({ id, name: parsed.data.name, phone_last4: phoneNormalized.slice(-4), existing: false });
  } catch { return res.status(409).json({ error: 'CUSTOMER_EXISTS' }); }
});

app.get('/v1/shifts/current', (_req, res) => {
  const shift = db.prepare('select * from shifts where closed_at is null order by opened_at desc limit 1').get();
  res.json(shift || null);
});
app.post('/v1/shifts/open', (req, res) => {
  const staff = (req as any).staff as { userId: string; displayName: string | null } | undefined;
  const cashierId = staff?.userId || process.env.BRANCH_CASHIER_ID;
  if (!cashierId) return res.status(503).json({ error: 'BRANCH_CASHIER_ID_NOT_CONFIGURED' });
  const parsed = z.object({ openingCashMinor: z.number().int().nonnegative().max(100000000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_OPENING_CASH' });
  if (db.prepare('select id from shifts where closed_at is null').get()) return res.status(409).json({ error: 'SHIFT_ALREADY_OPEN' });
  const id = crypto.randomUUID(); const openedAt = new Date().toISOString();
  db.prepare('insert into shifts(id,cashier_id,opened_at,opening_cash_minor,cashier_name) values(?,?,?,?,?)').run(id,cashierId,openedAt,parsed.data.openingCashMinor,staff?.displayName || process.env.BRANCH_CASHIER_NAME || null);
  addOutbox('shift.opened',{shiftId:id,cashierId,deviceId:process.env.BRANCH_DEVICE_ID||'device-local',openedAt,openingCashMinor:parsed.data.openingCashMinor});
  res.status(201).json({ id, openedAt, openingCashMinor: parsed.data.openingCashMinor });
});
app.post('/v1/shifts/close', (req, res) => {
  const parsed = z.object({ actualCashMinor: z.number().int().nonnegative().max(100000000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_ACTUAL_CASH' });
  const shift = db.prepare('select * from shifts where closed_at is null order by opened_at desc limit 1').get() as any;
  if (!shift) return res.status(409).json({ error: 'NO_OPEN_SHIFT' });
  const cashSales = db.prepare("select coalesce(sum(p.amount_minor),0) total from sale_payments p join sales s on s.id=p.sale_id where p.method='cash' and s.training=0 and s.occurred_at>=?").get(shift.opened_at) as any;
  const expected = Number(shift.opening_cash_minor) + Number(cashSales.total);
  const variance = parsed.data.actualCashMinor - expected;
  const closedAt = new Date().toISOString();
  db.prepare('update shifts set closed_at=?,expected_cash_minor=?,actual_cash_minor=?,variance_minor=? where id=?').run(closedAt,expected,parsed.data.actualCashMinor,variance,shift.id);
  addOutbox('shift.closed',{shiftId:shift.id,closedAt,expectedCashMinor:expected,actualCashMinor:parsed.data.actualCashMinor,varianceMinor:variance});
  res.json({ id: shift.id, expectedCashMinor: expected, actualCashMinor: parsed.data.actualCashMinor, varianceMinor: variance, closedAt });
});

app.post('/v1/attendance', (req, res) => {
  const employeeId = process.env.BRANCH_ATTENDANCE_EMPLOYEE_ID;
  if (!employeeId) return res.status(503).json({ error: 'BRANCH_ATTENDANCE_EMPLOYEE_ID_NOT_CONFIGURED' });
  const parsed = z.object({ eventType: z.enum(['clock_in','clock_out']), reason: z.string().max(200).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_ATTENDANCE_EVENT' });
  const last = db.prepare('select event_type from attendance where employee_id=? order by occurred_at desc limit 1').get(employeeId) as any;
  if (parsed.data.eventType === 'clock_in' && last?.event_type === 'clock_in') return res.status(409).json({ error: 'ALREADY_CLOCKED_IN' });
  if (parsed.data.eventType === 'clock_out' && (!last || last.event_type === 'clock_out')) return res.status(409).json({ error: 'NOT_CLOCKED_IN' });
  const id = crypto.randomUUID(); const occurredAt = new Date().toISOString();
  db.prepare('insert into attendance(id,employee_id,event_type,occurred_at,clock_source,points,reason) values(?,?,?,?,?,?,?)').run(id,employeeId,parsed.data.eventType,occurredAt,'branch-pos',0,parsed.data.reason||null);
  addOutbox('attendance.recorded',{eventId:id,employeeId,eventType:parsed.data.eventType,occurredAt,clockSource:'branch-pos',reason:parsed.data.reason||null});
  res.status(201).json({ id, eventType: parsed.data.eventType, occurredAt });
});

app.get('/v1/sync/outbox', (_req, res) => res.json(db.prepare("select * from outbox where status in ('pending','failed') order by created_at limit 100").all()));


// --- ESC/POS printing -------------------------------------------------------------------
// The POS screen rasterises the receipt (576 dots, 203dpi) and posts the packed bitmap here; the
// agent builds the ESC/POS job and sends it straight to the printer. No browser print dialog.
app.get('/v1/receipt/template', (_req, res) => {
  const row = db.prepare("select value from meta where key='receipt_template'").get() as any;
  let template: any = null;
  try { template = row ? JSON.parse(row.value) : null; } catch { template = null; }
  res.json({ template });
});

app.post('/v1/receipt/template', (req, res) => {
  const body = req.body || {};
  if (typeof body !== 'object' || Array.isArray(body)) return res.status(400).json({ error: 'INVALID_TEMPLATE' });
  db.prepare("insert into meta(key,value) values('receipt_template',?) on conflict(key) do update set value=excluded.value").run(JSON.stringify(body));
  res.json({ ok: true });
});

app.get('/v1/print/status', (_req, res) => {
  const cfg = printerConfig();
  if (!cfg) return res.json({ configured: false });
  res.json({ configured: true, transport: cfg.transport, queue: cfg.queue, host: cfg.host, port: cfg.port, width: cfg.width, cut: cfg.cut, drawer: cfg.drawer, fileTarget: Boolean(cfg.file) });
});

app.post('/v1/print/receipt', async (req, res) => {
  const cfg = printerConfig();
  if (!cfg) return res.status(409).json({ error: 'PRINTER_NOT_CONFIGURED' });
  const parsed = z.object({
    saleId: z.string().min(1).max(64),
    reprint: z.boolean().optional(),
    bitmap: z.object({ width: z.number().int(), height: z.number().int(), data: z.string().min(16).max(2000000) }),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_PRINT_JOB' });
  const sale = db.prepare('select id,invoice_no from sales where id=?').get(parsed.data.saleId) as any;
  if (!sale) return res.status(404).json({ error: 'SALE_NOT_FOUND' });
  try {
    const job = buildReceiptJob(parsed.data.bitmap, cfg, { qr: sale.invoice_no });
    const result = await sendJob(job, cfg);
    res.json({ printed: true, invoiceNo: sale.invoice_no, reprint: Boolean(parsed.data.reprint), ...result });
  } catch (error) {
    res.status(502).json({ error: 'PRINT_FAILED', message: error instanceof Error ? error.message : 'PRINT_FAILED' });
  }
});

app.get('/v1/print/printers', async (_req, res) => {
  const result = await listPrinterQueues();
  const cfg = printerConfig();
  res.json({ ...result, configured: Boolean(cfg), transport: cfg ? cfg.transport : '', queue: cfg ? cfg.queue : '', host: cfg ? cfg.host : '', port: cfg ? cfg.port : 9100, width: cfg ? cfg.width : 576, cut: cfg ? cfg.cut : true, drawer: cfg ? cfg.drawer : false });
});

app.post('/v1/print/config', (req, res) => {
  try {
    res.json({ ok: true, ...savePrinterConfig(req.body || {}) });
  } catch (error) {
    res.status(422).json({ error: error instanceof Error ? error.message : 'PRINTER_CONFIG_INVALID' });
  }
});

app.post('/v1/print/test', async (_req, res) => {
  const cfg = printerConfig();
  if (!cfg) return res.status(409).json({ error: 'PRINTER_NOT_CONFIGURED' });
  try {
    const result = await sendJob(buildTestJob(cfg), cfg);
    res.json({ printed: true, ...result });
  } catch (error) {
    res.status(502).json({ error: 'PRINT_FAILED', message: error instanceof Error ? error.message : 'PRINT_FAILED' });
  }
});

const port = Number(process.env.BRANCH_PORT || 4317);
app.listen(port, '127.0.0.1', () => {
  console.log(`Branch Agent listening on 127.0.0.1:${port}`);
  startSync();
  startLocalBackup();
});
