// Offline provisioning: opening a brand-new branch PC with no internet at all.
//
// A fresh install knows nothing - no branch, no device token, no catalogue, no stock - and the first
// sign-in normally needs the cloud. This module is the way out: an online PC exports a bundle (its branch
// identity, device token, catalogue, prices, customers and stock), the bundle travels on a USB stick with
// the installer, and the new PC imports it and can open a shift and sell immediately, offline.
//
// The bundle carries no staff password and no session: a person still signs in with their own account,
// which works offline once the bundle is in place because the device is already provisioned.
import fs from 'node:fs';
import { db } from './db.js';

export type ProvisionBundle = {
  format: 'biggest-branch-provision';
  version: 1;
  exportedAt: string;
  branch: { branchId: string; locationId: string; deviceId: string; deviceToken: string };
  products: Array<{ id: string; model_code: string; name: string; price_minor: number; active: number; updated_at: string }>;
  variants: Array<{ id: string; product_id: string; sku: string; size: string; color: string; barcode: string | null; active: number; price_minor: number | null }>;
  customers: Array<{ id: string; name: string; phone_normalized: string; phone_last4: string; updated_at: string }>;
  stock: Array<{ variant_id: string; on_hand: number; offline_quota: number }>;
};

const meta = (key: string) => (db.prepare('select value from meta where key=?').get(key) as any)?.value || '';

export function buildBundle(): ProvisionBundle {
  const branchId = meta('branch_id');
  const locationId = meta('branch_location_id');
  const deviceId = meta('device_id');
  const deviceToken = meta('device_token');
  if (!branchId || !locationId || !deviceId || !deviceToken) throw new Error('هذا الجهاز غير مهيأ بالكامل بعد؛ اتصل بالنت مرة واحدة على الأقل قبل تصدير حزمة التهيئة.');
  const products = db.prepare('select id,model_code,name,price_minor,active,updated_at from products').all() as any[];
  const variants = db.prepare('select id,product_id,sku,size,color,barcode,active,price_minor from variants').all() as any[];
  const customers = db.prepare('select id,name,phone_normalized,phone_last4,updated_at from customers').all() as any[];
  const stock = db.prepare('select variant_id,on_hand,offline_quota from stock_balances where location_id=?').all(locationId) as any[];
  return {
    format: 'biggest-branch-provision', version: 1, exportedAt: new Date().toISOString(),
    branch: { branchId, locationId, deviceId, deviceToken }, products, variants, customers, stock,
  };
}

export function exportBundle(file: string): { file: string; counts: Record<string, number> } {
  const bundle = buildBundle();
  fs.mkdirSync(file.replace(/[\\/][^\\/]+$/, '') || '.', { recursive: true });
  fs.writeFileSync(file, JSON.stringify(bundle, null, 2));
  return {
    file,
    counts: { products: bundle.products.length, variants: bundle.variants.length, customers: bundle.customers.length, stock: bundle.stock.length },
  };
}

function requireString(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`حزمة التهيئة ناقصة: ${what}`);
  return value;
}

export function importBundle(raw: unknown): { counts: Record<string, number> } {
  const bundle = raw as ProvisionBundle;
  if (!bundle || bundle.format !== 'biggest-branch-provision') throw new Error('الملف ليس حزمة تهيئة فرع.');
  if (bundle.version !== 1) throw new Error(`نسخة الحزمة غير معروفة: ${String(bundle.version)}`);
  const branchId = requireString(bundle.branch?.branchId, 'branchId');
  const locationId = requireString(bundle.branch?.locationId, 'locationId');
  const deviceId = requireString(bundle.branch?.deviceId, 'deviceId');
  const deviceToken = requireString(bundle.branch?.deviceToken, 'deviceToken');
  if (!Array.isArray(bundle.products) || !Array.isArray(bundle.variants)) throw new Error('الحزمة لا تحتوي على أصناف.');

  const product = db.prepare(`insert into products(id,model_code,name,price_minor,active,updated_at) values(?,?,?,?,?,?)
    on conflict(id) do update set model_code=excluded.model_code,name=excluded.name,price_minor=excluded.price_minor,active=excluded.active,updated_at=excluded.updated_at`);
  const variant = db.prepare(`insert into variants(id,product_id,sku,size,color,barcode,active,price_minor) values(?,?,?,?,?,?,?,?)
    on conflict(id) do update set product_id=excluded.product_id,sku=excluded.sku,size=excluded.size,color=excluded.color,barcode=excluded.barcode,active=excluded.active,price_minor=excluded.price_minor`);
  const customer = db.prepare(`insert into customers(id,name,phone_normalized,phone_last4,updated_at) values(?,?,?,?,?)
    on conflict(id) do update set name=excluded.name,phone_normalized=excluded.phone_normalized,phone_last4=excluded.phone_last4,updated_at=excluded.updated_at`);
  // A bundle is a starting point, not a correction. Imported onto a PC that has already been selling, it used to write
  // the exporting branch shelf over this one - so the import wiped real stock. A variant this machine has never held
  // takes the bundle numbers; one it already holds keeps its own shelf and only takes the quota.
  const stock = db.prepare(`insert into stock_balances(variant_id,location_id,on_hand,reserved,offline_quota,offline_quota_allocated) values(?,?,?,0,?,?)
    on conflict(variant_id,location_id) do update set offline_quota=excluded.offline_quota, offline_quota_allocated=excluded.offline_quota_allocated`);
  const setMeta = db.prepare('insert into meta(key,value) values(?,?) on conflict(key) do update set value=excluded.value');

  const tx = db.transaction(() => {
    setMeta.run('branch_id', branchId);
    setMeta.run('branch_location_id', locationId);
    // The bundle's device id and token belong to the PC that exported it. This machine must not take them
    // over: two tills sharing one device identity would look like one till to the server, and their sales
    // and attendance would merge. It gets its own identity at first contact instead, and until then it is
    // enrolled-pending - which does not stop it selling, because everything it needs is already here.
    setMeta.run('device_id', '');
    setMeta.run('device_token', '');
    setMeta.run('device_enrolment', 'pending');
    setMeta.run('device_enrolment_source', `bundle:${deviceId}`);
    setMeta.run('provisioned_from_bundle', bundle.exportedAt || new Date().toISOString());
    for (const row of bundle.products) product.run(row.id, row.model_code, row.name, Number(row.price_minor || 0), row.active ? 1 : 0, row.updated_at || new Date().toISOString());
    for (const row of bundle.variants) variant.run(row.id, row.product_id, row.sku, row.size, row.color, row.barcode || null, row.active ? 1 : 0, row.price_minor === null || row.price_minor === undefined ? null : Number(row.price_minor));
    for (const row of bundle.customers || []) customer.run(row.id, row.name, row.phone_normalized, row.phone_last4, row.updated_at || new Date().toISOString());
    // The bundle's quota is what was left on the exporting till, so it is also the most this one may restore to.
    for (const row of bundle.stock || []) stock.run(row.variant_id, locationId, Number(row.on_hand || 0), Number(row.offline_quota || 0), Number(row.offline_quota || 0));
    // The catalogue is here, so the sync must not think this PC still needs its first download.
    db.prepare("insert into sync_state(key,value) values('bootstrapped','1') on conflict(key) do update set value='1'").run();
    db.prepare("insert into sync_state(key,value) values('bootstrap_at',?) on conflict(key) do update set value=excluded.value").run(new Date().toISOString());
  });
  tx();
  return { counts: { products: bundle.products.length, variants: bundle.variants.length, customers: (bundle.customers || []).length, stock: (bundle.stock || []).length } };
}

export function importBundleFile(file: string) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return importBundle(raw);
}
