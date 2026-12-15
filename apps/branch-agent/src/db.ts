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
create table if not exists return_lines(id text primary key,return_id text not null,variant_id text not null,quantity integer not null,refund_minor integer not null);
create table if not exists outbox(id text primary key,device_id text not null,event_type text not null,payload text not null,created_at text not null,status text not null default 'pending',attempts integer not null default 0,last_error text);
create table if not exists sync_state(key text primary key,value text not null);
create table if not exists shifts(id text primary key,cashier_id text not null,opened_at text not null,closed_at text,opening_cash_minor integer not null,expected_cash_minor integer,actual_cash_minor integer,variance_minor integer);
create table if not exists attendance(id text primary key,employee_id text not null,event_type text not null,occurred_at text not null,clock_source text not null,points real not null,reason text);
create table if not exists staff_credentials(user_id text primary key,email text not null unique,display_name text,role text not null,branch_id text,password_hash text not null,salt text not null,iterations integer not null,verified_at text not null);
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
try { db.exec('alter table sales add column cashier_name text'); } catch {}
try { db.exec('alter table shifts add column cashier_name text'); } catch {}
try { db.exec('alter table sales add column cashier_id text'); } catch {}
try { db.exec('alter table shifts add column cashier_id text'); } catch {}


function ensureColumn(table: string, column: string, definition: string) {
  const columns = db.prepare(`pragma table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((item) => item.name === column)) db.exec(`alter table ${table} add column ${column} ${definition}`);
}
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

export function addOutbox(eventType: string, payload: unknown) {
  const id = crypto.randomUUID();
  db.prepare('insert into outbox(id,device_id,event_type,payload,created_at) values(?,?,?,?,?)')
    .run(id, process.env.BRANCH_DEVICE_ID || 'device-local', eventType, JSON.stringify(payload), new Date().toISOString());
  // Send it now instead of waiting for the next poll: a sale is worth one immediate push.
  signalSync();
  return id;
}
