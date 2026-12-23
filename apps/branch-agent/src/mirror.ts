// The branch's own data, mirrored on the till so a day without internet still works.
//
// Each screen reads this copy. A refresh pulls the same rows the website shows for this account
// (the account's own row-level rules apply, so it can never pull another branch's rows), and the
// rows are stored as the JSON the screens already render, so nothing has to be reshaped.
//
// One table holds every mirrored row, one holds when each mirror last ran. Writes made offline
// (a transfer request) wait in cloud_outbox and are replayed at the next refresh.
import crypto from 'node:crypto';
import { db } from './db.js';
import { selectRows, rpc, CloudError } from './cloud.js';
import type { StaffSession } from './staff-auth.js';

const MIRROR_TTL_MS = 10 * 60_000;
const REPLAY_LIMIT = 20;

db.exec(`
create table if not exists cloud_rows(table_name text not null, id text not null, payload text not null, primary key(table_name, id));
create table if not exists cloud_outbox(id text primary key, kind text not null, payload text not null, created_at text not null, status text not null default 'pending', attempts integer not null default 0, last_error text, settled_at text);
create table if not exists mirror_state(key text primary key, value text not null);
`);

const state = (key: string) => (db.prepare('select value from mirror_state where key=?').get(key) as any)?.value as string | undefined;
const setState = (key: string, value: string) => db.prepare('insert into mirror_state(key,value) values(?,?) on conflict(key) do update set value=excluded.value').run(key, value);

type MirrorTable = 'sales' | 'returns' | 'attendance' | 'shifts' | 'transfers' | 'balances' | 'employees' | 'schedule' | 'points' | 'expenses' | 'permission_grants';

/** Today's rota: which shift each person is on, so the attendance card can show its window. */
export function scheduleQuery(weekday: number) {
  return `employee_weekly_schedule?select=employee_id,off_day,weekday,attendance_schedules(name,start_time,end_time)&weekday=eq.${weekday}&limit=500`;
}
/** The branch's own staff, so the attendance screen lists people who never clocked in as the website does. */
export function employeesQuery(branchId: string) {
  // No branch means a company-wide account (the super admin): the website's own row rules decide what it reads,
  // so asking for `branch_id = ''` would mirror nobody and leave the attendance screen with no staff at all.
  const scope = branchId ? `&branch_id=eq.${branchId}` : '';
  return `profiles?select=id,full_name,role,branch_id,active${scope}&order=full_name.asc&limit=500`;
}
/** The branch's own stock rows; the location comes from the context saved at sign-in. */
export function balancesQuery(locationId: string, withSizePrice = true) {
  const sizePrice = withSizePrice ? 'price_minor,' : '';
  // No location means a company-wide account with no place of its own yet: read every location the account is
  // allowed to see rather than `location_id = ''`, which is no stock on any screen.
  const scope = locationId ? `&location_id=eq.${locationId}` : '';
  return `stock_balances?select=location_id,variant_id,on_hand,reserved,available_quantity,locations(name),variants(id,sku,size,color_name,barcode,${sizePrice}models(id,code,name,base_price_minor))${scope}&order=on_hand.asc&limit=2000`;
}
/**
 * The branch's own expenses, so closing the drawer subtracts the money that left it.
 *
 * The close has always had a clause for "expenses recorded in the console", and nothing ever wrote those rows: the
 * expenses screen reads them live, so offline the sum was zero. A shop that records an expense in the console during
 * the day then closed short by that amount - a variance the cashier could not explain and the office could not see.
 */
export function expensesQuery(branchId: string) {
  const base = 'expenses?select=id,branch_id,amount_minor,description,created_at';
  const scope = branchId ? `&branch_id=eq.${branchId}` : '';
  return `${base}${scope}&order=created_at.desc&limit=500`;
}

/** A website whose schema has no per-size price yet answers 400 on that column; the product price still works. */
const missingSizePrice = (error: unknown) => /price_minor/i.test(error instanceof Error ? error.message : String(error));
function ownLocation(): string {
  return (db.prepare("select value from meta where key='branch_location_id'").get() as any)?.value || '';
}

// Exported so a test can hold every query against the website's own schema: a column this device has and the
// website does not (list_price_minor) answered 42703 and, with the reads batched, emptied every list.
export const QUERIES: Record<MirrorTable, string> = {
  sales: 'sales?select=id,invoice_no,total_minor,paid_minor,discount_minor,status,occurred_at,branches(name),customers(id,name,phone_last4),sale_lines(quantity,unit_price_minor,discount_minor,compare_at_minor,variants(sku,size,color_name,models(name))),sale_payments(method,amount_minor)&order=occurred_at.desc&limit=200',
  returns: 'returns?select=id,document_no,reason,created_at,original_sale_id,branches(name),sales!returns_original_sale_id_fkey(invoice_no),return_lines(quantity,refund_minor,variants(sku,size,color_name,models(name)))&order=created_at.desc&limit=200',
  attendance: 'attendance_events?select=id,employee_id,event_type,occurred_at,clock_source,points,reason,profiles:profiles!attendance_events_employee_id_fkey(full_name),branches(name)&order=occurred_at.desc&limit=200',
  shifts: 'cash_shifts?select=id,cashier_id,opened_at,closed_at,opening_cash_minor,expected_cash_minor,actual_cash_minor,variance_minor,reviewed_at,review_note,force_closed,profiles!cash_shifts_cashier_id_fkey(full_name),branches(name)&order=opened_at.desc&limit=100',
  transfers: 'transfers?select=id,document_no,status,created_at,from:locations!transfers_from_location_fkey(id,name,branch_id),to:locations!transfers_to_location_fkey(id,name,branch_id),transfer_lines(variant_id,quantity_sent,quantity_received,variants(sku,size,color_name,models(name)))&order=created_at.desc&limit=100',
  balances: '', // built per branch at refresh time: balancesQuery(locationId)
  employees: '', // built per branch at refresh time: employeesQuery(branchId)
  schedule: '', // built per day at refresh time: scheduleQuery(weekday)
  points: '', // read through the attendance_month_report function, not a select
  expenses: '', // built per branch at refresh time: expensesQuery(branchId)
  // The requests this branch has asked for, so the permissions screen still opens on a day with no internet instead of
  // answering an error: the branch needs to read the office's answer, and that answer is the row.
  permission_grants: 'permission_grants?select=id,permission,scope,status,reason,created_at,expires_at,remaining_uses&order=created_at.desc&limit=100',
};

// A screen that only ever sees the newest 200 rows is not the same screen as the website: the branch's
// own invoices run past that. Read every page the account is allowed to see, up to a sane ceiling.
const PAGE_SIZE = 500;
const MAX_ROWS = 5000;
async function selectAllRows(query: string, accessToken: string): Promise<any[]> {
  const bare = query.replace(/&limit=\d+/, '');
  const out: any[] = [];
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
    const rows = await selectRows(`${bare}&limit=${PAGE_SIZE}&offset=${offset}`, accessToken);
    if (!Array.isArray(rows)) throw new Error('MIRROR_BAD_RESPONSE');
    out.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  return out;
}

let running: Promise<{ ok: boolean; error?: string }> | null = null;

export function mirrorAge(): { ageMs: number | null; fetchedAt: string | null; error: string | null } {
  const fetchedAt = state('last_ok') || null;
  const ageMs = fetchedAt ? Date.now() - Date.parse(fetchedAt) : null;
  return { ageMs, fetchedAt, error: state('last_error') || null };
}

/** The refresh window is a request budget, not a correctness rule: a stale copy is still usable. */
export function mirrorRefreshWindowMs() {
  const minutes = Number(process.env.BRANCH_MIRROR_REFRESH_MINUTES || 10);
  return Math.max(1, Number.isFinite(minutes) ? minutes : 10) * 60_000;
}

export function mirrorIsStale() {
  const { ageMs } = mirrorAge();
  return ageMs === null || ageMs > mirrorRefreshWindowMs();
}

/** Rows of one mirrored table, exactly the shape the website returned. */
export function readMirror<T = any>(table: MirrorTable): T[] {
  const rows = db.prepare('select payload from cloud_rows where table_name=?').all(table) as Array<{ payload: string }>;
  const out: T[] = [];
  for (const row of rows) {
    try { out.push(JSON.parse(row.payload) as T); } catch { /* skip a broken row rather than fail the screen */ }
  }
  return out;
}

export function readMirrorOne<T = any>(table: MirrorTable, id: string): T | null {
  const found = db.prepare('select payload from cloud_rows where table_name=? and id=?').get(table, id) as any;
  if (!found) return null;
  try { return JSON.parse(found.payload) as T; } catch { return null; }
}

export function store(table: MirrorTable, rows: any[]) {
  const insert = db.prepare('insert into cloud_rows(table_name,id,payload) values(?,?,?) on conflict(table_name,id) do update set payload=excluded.payload');
  const clear = db.prepare('delete from cloud_rows where table_name=?');
  // The shelf, the sale and the return all read stock_balances, and the mirror wrote the balances only into cloud_rows:
  // a till that was never given an offline quota therefore showed an empty shelf while the branch had stock in the
  // cloud, and could not sell a piece it owned. The two copies are kept together here, and the quota columns are left
  // alone - they belong to the offline allowance, not to the cloud's count.
  const upsertBalance = db.prepare(`insert into stock_balances(variant_id,location_id,on_hand,reserved) values(?,?,?,?)
    on conflict(variant_id,location_id) do update set on_hand=excluded.on_hand, reserved=excluded.reserved`);
  // An empty answer is not the same as "this branch has nothing": a scoped account, a filter or a permissions
  // change can answer with no rows while the device already holds a perfectly good copy. Wiping it here is what
  // left a synced till saying "مفيش نسخة محفوظة" the moment the network dropped.
  if (!rows.length && (db.prepare('select count(*) n from cloud_rows where table_name=?').get(table) as any)?.n) return;
  db.transaction(() => {
    clear.run(table);
    rows.forEach((row, index) => {
      if (!row) return;
      // stock_balances has no id column: key it by location+variant so it still mirrors.
      const key = row.id || (row.variant_id ? `${row.location_id || ''}|${row.variant_id}` : `row-${index}`);
      insert.run(table, String(key), JSON.stringify(row));
      if (table === 'balances' && row.variant_id && row.location_id) {
        upsertBalance.run(String(row.variant_id), String(row.location_id), Number(row.on_hand || 0), Number(row.reserved || 0));
      }
    });
  })();
}

/** Replay what was recorded offline: transfer requests, in the order they were made. */
async function replayQueued(session: StaffSession): Promise<{ sent: number; rejected: number }> {
  const pending = db.prepare("select id,kind,payload,attempts from cloud_outbox where status='pending' order by created_at limit ?").all(REPLAY_LIMIT) as any[];
  let sent = 0, rejected = 0;
  for (const item of pending) {
    const payload = JSON.parse(item.payload);
    try {
      if (item.kind === 'transfer.request.warehouse') await rpc('request_from_warehouse', { p_variant: payload.variantId, p_quantity: payload.quantity }, session.accessToken);
      else if (item.kind === 'transfer.approve') await rpc('approve_stock_transfer', { p_transfer: payload.transferId }, session.accessToken);
      else if (item.kind === 'transfer.dispatch') await rpc('dispatch_stock_transfer', { p_transfer: payload.transferId }, session.accessToken);
      else if (item.kind === 'transfer.return') await rpc('return_stock_transfer', { p_transfer: payload.transferId, p_reason: payload.reason || null }, session.accessToken);
      else if (item.kind === 'transfer.receive') await rpc('receive_stock_transfer', { p_transfer: payload.transferId, p_lines: payload.lines }, session.accessToken);
      else if (item.kind === 'transfer.refuse') await rpc('refuse_stock_transfer', { p_transfer: payload.transferId, p_reason: payload.reason || null }, session.accessToken);
      else await rpc('create_stock_transfer', {
        p_from: payload.fromLocationId, p_to: payload.toLocationId, p_document_no: null,
        p_lines: payload.lines,
      }, session.accessToken);
      console.log(`[replay] sent ${item.id}`);
      db.prepare("update cloud_outbox set status='sent',settled_at=? where id=?").run(new Date().toISOString(), item.id);
      sent++;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'TRANSFER_FAILED';
      // A plain TypeError from fetch ("fetch failed"), a 5xx, or a timeout all mean the branch is still
      // offline: keep the row pending and try again. Only a real business refusal from the server (a 4xx
      // that names a rule) is a rejection. Getting this wrong is how a shop loses a request it accepted.
      const offline = !(error instanceof CloudError) || error.status >= 500 || /fetch failed|timeout|network|ECONN|ENOTFOUND/i.test(`${error.code} ${message}`);
      if (offline) { console.log(`[replay] still offline, keeping ${item.id} queued: ${message.slice(0, 120)}`); break; } // leave the rest queued
      console.log(`[replay] rejected ${item.id}: ${message.slice(0, 120)}`);
      db.prepare("update cloud_outbox set status='rejected',attempts=attempts+1,last_error=?,settled_at=? where id=?").run(message.slice(0, 300), new Date().toISOString(), item.id);
      rejected++;
    }
  }
  return { sent, rejected };
}

/**
 * Pull every mirrored table. One refresh = six reads, and it only runs when the copy is older than
 * ten minutes, when a screen asks for it, or right after a sign-in.
 */
export function refreshMirror(session: StaffSession, options: { force?: boolean } = {}): Promise<{ ok: boolean; error?: string }> {
  if (!session.accessToken) return Promise.resolve({ ok: false, error: 'CLOUD_OFFLINE' });
  if (!options.force && !mirrorIsStale()) return Promise.resolve({ ok: true });
  if (running) return running;
  running = (async () => {
    try {
      const replayed = await replayQueued(session);
      let locationId = ownLocation();
      if (!locationId && !session.staff.branchId) {
        // A company-wide account: take the first active branch place, the same place the context uses.
        const places = await selectRows('locations?select=id,branch_id,kind&active=eq.true&order=name.asc&limit=50', session.accessToken);
        const first = (Array.isArray(places) ? places : []).find((row: any) => row.kind === 'branch') || (Array.isArray(places) ? places[0] : null);
        if (first?.id) {
          locationId = first.id;
          db.prepare("insert into meta(key,value) values('branch_location_id',?) on conflict(key) do update set value=excluded.value").run(first.id);
        }
      }
      if (!locationId && session.staff.branchId) {
        // First refresh of the day: the stock screen needs the branch's own location, so learn it here.
        const rows = await selectRows(`locations?select=id,branch_id,kind&branch_id=eq.${session.staff.branchId}&active=eq.true&limit=5`, session.accessToken);
        const own = (Array.isArray(rows) ? rows : []).find((row: any) => row.kind === 'branch') || (Array.isArray(rows) ? rows[0] : null);
        if (own?.id) {
          locationId = own.id;
          db.prepare("insert into meta(key,value) values('branch_location_id',?) on conflict(key) do update set value=excluded.value").run(own.id);
        }
      }
      const branchId = session.staff.branchId || '';
      const weekday = new Date().getDay();
      // balances and employees are always mirrored now: with no branch or no place they are read unscoped, not skipped.
      const tables = (Object.keys(QUERIES) as MirrorTable[]).filter((table) => (table !== 'balances' || locationId || !session.staff.branchId) && (table !== 'employees' || branchId || !session.staff.branchId));
      // One table the website cannot answer must not blank the other screens: each read fails on its own,
      // and the ones that worked are still stored. (A single wrong column used to empty every list.)
      const settled = await Promise.allSettled(tables.map(async (table) => {
        if (table === 'points') {
          // The month's points come from the website's own report function: same numbers, same meaning.
          const now = new Date();
          const rows = await rpc('attendance_month_report', { p_year: now.getFullYear(), p_month: now.getMonth() + 1, p_branch: null, p_cumulative: false }, session.accessToken);
          return { table, rows: Array.isArray(rows) ? rows : [] };
        }
        // A company-wide account reads every place's stock: the working location is where it sells, not the
        // limit of what it may see.
        const query = table === 'balances' ? balancesQuery(session.staff.branchId ? locationId : '')
          : table === 'employees' ? employeesQuery(branchId)
          : table === 'schedule' ? scheduleQuery(weekday)
          : table === 'expenses' ? expensesQuery(branchId)
          : QUERIES[table];
        let rows: any;
        try {
          rows = await selectAllRows(query, session.accessToken);
        } catch (error) {
          if (table !== 'balances' || !missingSizePrice(error)) throw error;
          rows = await selectAllRows(balancesQuery(locationId, false), session.accessToken);
        }
        if (!Array.isArray(rows)) throw new Error(`MIRROR_BAD_RESPONSE:${table}`);
        return { table, rows };
      }));
      const results = settled.filter((r) => r.status === 'fulfilled').map((r) => (r as PromiseFulfilledResult<any>).value);
      const failures = settled.filter((r) => r.status === 'rejected').map((r) => `${tables[settled.indexOf(r)]}: ${(r as PromiseRejectedResult).reason?.message || 'failed'}`);
      db.transaction(() => {
        for (const result of results) store(result.table, result.rows);
      })();
      if (results.length) setState('last_ok', new Date().toISOString());
      setState('last_error', failures.join(' | ').slice(0, 300));
      if (!results.length) return { ok: false, error: failures.join(' | ').slice(0, 300) || 'MIRROR_FAILED' };
      if (replayed.sent || replayed.rejected) setState('last_replay', JSON.stringify(replayed));
      return { ok: true };
    } catch (error) {
      setState('last_error', (error instanceof Error ? error.message : 'MIRROR_FAILED').slice(0, 300));
      return { ok: false, error: error instanceof Error ? error.message : 'MIRROR_FAILED' };
    } finally {
      running = null;
    }
  })();
  return running;
}

/**
 * A transfer decision taken while offline: recorded now, sent when the network is back. Receiving and
 * refusing are here too - a branch that cannot record what arrived has to open a paper book, which is
 * exactly what this program exists to replace.
 */
export function queueTransferAction(action: 'approve' | 'dispatch' | 'receive' | 'refuse' | 'return', transferId: string, extra: { lines?: Array<{ variantId: string; quantity: number }>; reason?: string } = {}) {
  const id = crypto.randomUUID();
  db.prepare("insert into cloud_outbox(id,kind,payload,created_at) values(?,?,?,?)")
    .run(id, `transfer.${action}`, JSON.stringify({ transferId, ...extra }), new Date().toISOString());
  return id;
}

/** A blind request for the warehouse, recorded while offline and sent on reconnect. */
export function queueWarehouseRequest(variantId: string, quantity: number) {
  const id = crypto.randomUUID();
  db.prepare("insert into cloud_outbox(id,kind,payload,created_at) values(?,?,?,?)").run(id, 'transfer.request.warehouse', JSON.stringify({ variantId, quantity }), new Date().toISOString());
  return id;
}

export function queueTransfer(payload: { fromLocationId: string; toLocationId: string; lines: Array<{ variantId: string; quantity: number }> }) {
  const id = crypto.randomUUID();
  db.prepare("insert into cloud_outbox(id,kind,payload,created_at) values(?,?,?,?)").run(id, 'transfer.request', JSON.stringify(payload), new Date().toISOString());
  return id;
}

/**
 * A branch that reconnects must not wait for the ten-minute mirror tick to send what it already
 * accepted. Any request that reaches the cloud calls this; it sends the queue once, in order, and a
 * slow retry (the mirror refresh) still covers whatever keeps failing.
 */
let replayRunning: Promise<{ sent: number; rejected: number }> | null = null;
export function replayNow(session: StaffSession): Promise<{ sent: number; rejected: number }> {
  if (replayRunning) return replayRunning;
  replayRunning = (async () => {
    try { return await replayQueued(session); }
    finally { replayRunning = null; }
  })();
  return replayRunning;
}

export function pendingReplayCount(): number {
  return Number((db.prepare("select count(*) n from cloud_outbox where status='pending'").get() as any)?.n || 0);
}

export function queuedTransfers() {
  return db.prepare("select id,kind,payload,created_at,status,attempts,last_error from cloud_outbox where status in ('pending','rejected') order by created_at desc limit 50").all();
}
