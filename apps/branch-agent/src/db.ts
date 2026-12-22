import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { signalSync } from './sync-signal.js';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const root = process.env.BRANCH_DATA_DIR || path.join(process.env.ProgramData || './data', 'RetailSuite', 'Branch');
fs.mkdirSync(root, { recursive: true });
export const databasePath = path.join(root, 'branch.sqlite');
export const branchLocationId = process.env.BRANCH_LOCATION_ID || 'branch';
export function getBranchLocationId() { return (db.prepare("select value from meta where key='branch_location_id'").get() as any)?.value || branchLocationId; }
export const db = new Database(databasePath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.pragma('synchronous = FULL');
db.pragma('wal_autocheckpoint = 1000');

db.exec(`
create table if not exists meta(key text primary key,value text not null);
create table if not exists products(id text primary key,model_code text not null,name text not null,price_minor integer not null,active integer not null default 1,updated_at text not null);
create table if not exists variants(id text primary key,product_id text not null,sku text unique not null,size text not null,color text not null,barcode text,active integer not null default 1);
create table if not exists customers(id text primary key,name text not null,phone_normalized text not null unique,phone_last4 text not null,updated_at text not null);
create table if not exists stock_balances(variant_id text not null,location_id text not null,on_hand integer not null,reserved integer not null default 0,offline_quota integer not null default 0,primary key(variant_id,location_id));
create table if not exists stock_ledger(id text primary key,variant_id text not null,location_id text not null,delta integer not null,kind text not null,reference_id text,created_at text not null);
create table if not exists sales(id text primary key,invoice_no text unique not null,customer_id text,total_minor integer not null,paid_minor integer not null,status text not null,training integer not null default 0,occurred_at text not null);
create table if not exists sale_lines(id text primary key,sale_id text not null,variant_id text not null,quantity integer not null,unit_price_minor integer not null);
create table if not exists sale_payments(id text primary key,sale_id text not null,method text not null,amount_minor integer not null,reference text);
create table if not exists returns(id text primary key,original_sale_id text not null,document_no text unique not null,reason text not null,refund_minor integer not null,created_at text not null);
create table if not exists cash_movements(id text primary key,kind text not null,amount_minor integer not null,reference_type text,reference_id text,created_at text not null);
create table if not exists sale_flags(invoice_no text primary key,reason text,flagged_at text not null);
create table if not exists return_lines(id text primary key,return_id text not null,variant_id text not null,quantity integer not null,refund_minor integer not null);
create table if not exists outbox(id text primary key,device_id text not null,event_type text not null,payload text not null,created_at text not null,status text not null default 'pending',attempts integer not null default 0,last_error text);
create table if not exists sync_state(key text primary key,value text not null);
create table if not exists shifts(id text primary key,cashier_id text not null,opened_at text not null,closed_at text,opening_cash_minor integer not null,expected_cash_minor integer,actual_cash_minor integer,variance_minor integer);
create table if not exists attendance(id text primary key,employee_id text not null,event_type text not null,occurred_at text not null,clock_source text not null,points real not null,reason text);
create table if not exists staff_credentials(user_id text primary key,email text not null unique,display_name text,role text not null,branch_id text,password_hash text not null,salt text not null,iterations integer not null,verified_at text not null,permissions text);
create table if not exists staff_sessions(id text primary key,user_id text not null,email text,display_name text,role text not null,branch_id text,company_id text,token_hash text not null unique,access_token text,refresh_token text,access_expires_at text,created_at text not null,expires_at text not null,offline_until text not null,revoked_at text);
create index if not exists idx_variants_sku on variants(sku);
create index if not exists idx_variants_barcode on variants(barcode);
create index if not exists idx_sales_occurred on sales(occurred_at);
create index if not exists idx_outbox_status_created on outbox(status,created_at);
create index if not exists idx_stock_location_variant on stock_balances(location_id,variant_id);
`);
// Older databases predate a per-size price; add it in place (empty means: use the product price).
try { db.exec('alter table variants add column price_minor integer'); } catch { /* already there */ }
// Older databases predate the permission column on the session; add it in place.
try { db.exec('alter table staff_sessions add column permissions text'); } catch { /* already there */ }
// The offline credential carries the permission matrix too. Without it an offline sign-in produced a session with
// no keys at all, and an empty key set was read as "no bounds" - a cashier's till opened every screen.
try { db.exec('alter table staff_credentials add column permissions text'); } catch { /* already there */ }
try { db.exec('alter table sales add column cashier_name text'); } catch {}
try { db.exec('alter table shifts add column cashier_name text'); } catch {}
try { db.exec('alter table sales add column cashier_id text'); } catch {}
try { db.exec('alter table sale_lines add column list_price_minor integer'); } catch {}
try { db.exec('alter table sale_lines add column discount_minor integer not null default 0'); } catch {}
// Which device opened this drawer. A shift adopted from the cloud belongs to the device that opened it there, and a
// till that only joined the day must not be the one that closes it: the column is what lets the close refuse.
try { db.exec('alter table shifts add column opened_device text'); } catch {}
// An offer is a price change, so the price it used to be is kept on the line: null means the piece was not on offer.
try { db.exec('alter table sale_lines add column compare_at_minor integer'); } catch {}
try { db.exec('alter table products add column compare_at_minor integer'); } catch {}
try { db.exec('alter table return_lines add column sale_line_id text'); } catch {}
// One return per document number: the identity a retry is recognised by.
// One return per document number: the identity a retry is recognised by. A till that already recorded two returns
// under one number cannot build the index, and swallowing that left the guard off with nothing said anywhere. The count
// is recorded instead, so a duplicate is visible rather than the guard quietly not existing.
try { db.exec('create unique index if not exists returns_document_no on returns(document_no)'); }
catch {
  let duplicates = 0;
  try { duplicates = Number((db.prepare("select count(*) n from (select document_no from returns where document_no is not null group by document_no having count(*)>1)").get() as any)?.n || 0); } catch {}
  try { db.prepare("insert into meta(key,value) values('returns_duplicate_documents',?) on conflict(key) do update set value=excluded.value").run(String(duplicates)); } catch {}
  console.error('[db] the unique guard on returns.document_no could not be created; document numbers recorded twice:', duplicates);
}
try { db.exec('alter table shifts add column cashier_id text'); } catch {}


function ensureColumn(table: string, column: string, definition: string) {
  // A till that was installed before this table existed must still start: adding a column to a table
  // that is not there yet is a boot-time crash, and a shop opens at nine whether or not we are ready.
  const exists = db.prepare("select count(*) n from sqlite_master where type='table' and name=?").get(table) as any;
  if (!Number(exists?.n)) return;
  const columns = db.prepare(`pragma table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((item) => item.name === column)) db.exec(`alter table ${table} add column ${column} ${definition}`);
}
// A sale and a refund belong to the shift that was open when they were taken, by id. The drawer must not
// be told it took money that belongs to the shift before it.
// Who took the money is the question a shop argues about: a shift is opened by one person and closed by
// another, and a return is often taken by whoever is at the counter, not by whoever sold the piece.
ensureColumn('shifts', 'closed_by_id', 'text');
ensureColumn('shifts', 'closed_by_name', 'text');
ensureColumn('returns', 'cashier_id', 'text');
ensureColumn('returns', 'cashier_name', 'text');
ensureColumn('returns', 'refund_cash_minor', 'integer');
// The quota on the shelf is what is LEFT of the allocation, so on its own it cannot say how much a return may put
// back: a returned unit used to lift the shelf above what head office allocated. The allocation is kept beside it.
ensureColumn('stock_balances', 'offline_quota_allocated', 'integer');
// A shelf written before the column existed has no allocation to remember; its remaining quota is the most it can
// honestly claim, which under-restores and never over-restores. The next sync brings the real allocation.
db.exec('update stock_balances set offline_quota_allocated = offline_quota where offline_quota_allocated is null');
// Receiving stock at the branch: what came in, at what cost, from whom, and who recorded it. The cloud's
// intake records a quantity only, so the cost a shop actually paid had nowhere to live at the counter.
ensureColumn('variants', 'avg_cost_minor', 'integer');
// One number per document, however many lines ride on it; the header row is what keeps the number unique.
db.exec('create table if not exists stock_documents(document_no text primary key, kind text not null, created_at text not null, cashier_id text, cashier_name text, note text)');
db.exec(`create table if not exists stock_receipts(id text primary key, document_no text unique not null, supplier text, received_at text not null, cashier_id text, cashier_name text, reason text)`);
db.exec(`create table if not exists stock_receipt_lines(id text primary key, receipt_id text not null, variant_id text not null, quantity integer not null, unit_cost_minor integer)`);
db.exec(`create table if not exists supplier_returns(id text primary key, receipt_id text, variant_id text not null, quantity integer not null, reason text not null, created_at text not null, cashier_id text, cashier_name text)`);
// A supplier return is a document: several variants go back on one piece of paper, so the office can group them.
ensureColumn('supplier_returns', 'document_no', 'text');
ensureColumn('supplier_returns', 'supplier_name', 'text');
// The office's supplier list, mirrored down with the catalogue, so the return screen offers the same names the
// office has instead of whatever each cashier types.
db.exec(`create table if not exists suppliers(id text primary key, name text not null, phone text, active integer not null default 1, updated_at text)`);
// The company's settings, mirrored from the office. The counter reads two of them: the discount cap and whether a
// cashier may see a customer's full phone number.
db.exec(`create table if not exists settings(key text primary key, value text not null, version integer not null default 0, updated_at text)`);

// The office's definitions: one row per key, carrying the type and the default the office means. It travels
// with the values so a till can apply a default it was never explicitly told, but only for a key the office
// has actually defined. A key the till has never heard of still falls back to the caller's own default.
db.exec(`create table if not exists setting_definitions(key text primary key, value_type text, min_value real, max_value real, default_value text, updated_at text)`);

// The branch's cashboxes, mirrored so a refund is refused at the counter when there is nowhere for the money to
// land, instead of being taken from the customer and refused by the office afterwards.
db.exec(`create table if not exists cashboxes(id text primary key, name text, branch_id text, active integer not null default 1, updated_at text)`);

// The till's own record of its own prints. The office keeps its own sale_prints, which counts the office's
// paper; this counts what this counter printed, which is what returns.max_reprints limits.
db.exec(`create table if not exists sale_prints(id text primary key, invoice_no text not null, sale_id text, printed_at text not null, reprint integer not null default 0)`);
db.exec('create index if not exists sale_prints_invoice on sale_prints(invoice_no)');
// Who printed what. A copy has to be tellable apart from the first print, and the till has to say whose hand
// sent it: the same invoice can be reprinted by the cashier, the manager or the office.
try { db.exec('alter table sale_prints add column printed_by text'); } catch { /* already there */ }
try { db.exec('alter table sale_prints add column printed_name text'); } catch { /* already there */ }
db.exec(`create table if not exists label_prints(id text primary key, product_id text, product_name text, variants text not null,
  copies integer not null default 1, printed_at text not null, printed_by text, printed_name text, reprint integer not null default 0)`);
db.exec('create index if not exists label_prints_at on label_prints(printed_at)');
// Every document that came out of a printer, whatever it was: invoice, receipt, label, permit, return slip,
// purchase order, report. The kind and the reference are enough to rebuild it, and the row says whose hand sent it.
db.exec(`create table if not exists print_events(id text primary key, kind text not null, ref text not null, title text,
  params text, channel text, printed_at text not null, printed_by text, printed_name text, reprint integer not null default 0)`);
db.exec('create index if not exists print_events_at on print_events(printed_at)');
db.exec('create index if not exists print_events_ref on print_events(kind, ref)');

/** A company setting as the till sees it: the value the office set, else the office's default for that key,
 *  else the fallback the caller names. Read on every call, never cached, so a value changed at 10am applies
 *  to the 10:05 sale. */
export function setting(key: string, fallback: string): string {
  try {
    const row = db.prepare('select value from settings where key=?').get(key) as any;
    if (row) {
      const text = String(row.value ?? '').trim();
      // jsonb strings arrive quoted; numbers and booleans do not.
      return text.replace(/^"(.*)"$/, '$1');
    }
    // No value has arrived. The office's definition still says what the default is, and that default counts
    // only once the definition itself has synced: a till that has never heard of a key does not invent one.
    const def = db.prepare('select default_value from setting_definitions where key=?').get(key) as any;
    if (def && def.default_value !== null && def.default_value !== undefined) {
      return String(def.default_value).trim().replace(/^"(.*)"$/, '$1');
    }
    return fallback;
  } catch { return fallback; }
}
db.exec('create index if not exists supplier_returns_document on supplier_returns(document_no)');
db.exec(`create table if not exists stock_counts(id text primary key, counted_at text not null, reason text not null, cashier_id text, cashier_name text)`);
db.exec(`create table if not exists stock_count_lines(id text primary key, count_id text not null, variant_id text not null, expected_quantity integer not null, counted_quantity integer not null)`);
ensureColumn('sales', 'shift_id', 'text');
ensureColumn('cash_movements', 'shift_id', 'text');
// A drop or a payout is money leaving a drawer: the till's own copy must say who took it out.
ensureColumn('cash_movements', 'cashier_id', 'text');
ensureColumn('cash_movements', 'cashier_name', 'text');
ensureColumn('outbox', 'last_error', 'text');
ensureColumn('outbox', 'next_attempt_at', 'text');
ensureColumn('shifts', 'expected_cash_minor', 'integer');
ensureColumn('shifts', 'variance_minor', 'integer');
ensureColumn('attendance', 'reason', 'text');
ensureColumn('staff_sessions', 'email', 'text');
ensureColumn('staff_sessions', 'branch_id', 'text');
ensureColumn('staff_sessions', 'company_id', 'text');
ensureColumn('staff_sessions', 'access_token', 'text');
ensureColumn('staff_sessions', 'refresh_token', 'text');
ensureColumn('staff_sessions', 'access_expires_at', 'text');
// A sale taken above the downloaded offline quota: allowed, flagged, and reported to the cloud on sync.
ensureColumn('sales', 'over_quota', 'integer not null default 0');

// A void is a correction, not a deletion: the invoice stays where it is, marked, and this table is the
// record of who cancelled it and why. The audit then shows the mistake and the correction side by side.
db.exec(`create table if not exists sale_voids(id text primary key, sale_id text not null unique, reason text not null, created_at text not null, cashier_id text, cashier_name text)`);

/**
 * How many movements are still waiting for the website, written beside the database so the uninstaller can read it
 * without opening SQLite. The uninstaller offers to delete this folder; it has to be able to say what would be lost.
 */
export const pendingCountPath = path.join(root, 'pending-count.txt');
export function writePendingCountFile(): void {
  try {
    // Two queues hold unsent work: `outbox` carries the till's own events (sales, returns, shifts) and `cloud_outbox`
    // the transfers and requests queued against the website. Counting one of them told a shop "nothing pending" while
    // its invoices were still on the PC, and the uninstaller then offered to delete them. Every status but `synced`
    // counts: an event that keeps failing is `blocked`, one the server refused outright is `rejected`, and both are
    // still work that has not reached the cloud.
    const row = db.prepare("select (select count(*) from outbox where status in ('pending','failed','blocked','rejected')) + (select count(*) from cloud_outbox where status='pending') n").get() as any;
    fs.writeFileSync(pendingCountPath, String(Number(row?.n) || 0));
  } catch { /* no number is better than a wrong one */ }
}

export function addOutbox(eventType: string, payload: unknown) {
  const id = crypto.randomUUID();
  db.prepare('insert into outbox(id,device_id,event_type,payload,created_at) values(?,?,?,?,?)')
    .run(id, process.env.BRANCH_DEVICE_ID || 'device-local', eventType, JSON.stringify(payload), new Date().toISOString());
  // Send it now instead of waiting for the next poll: a sale is worth one immediate push.
  signalSync();
  return id;
}
