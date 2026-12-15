import { db, addOutbox, getBranchLocationId } from './db.js';
import { noteSaleForBackup } from './backup.js';
import crypto from 'node:crypto';

export type SaleInput = {
  invoiceNo: string;
  customerId?: string;
  lines: { variantId: string; quantity: number; unitPriceMinor: number }[];
  paidMinor: number;
  payments?: { method: 'cash'|'card'|'instapay'|'wallet'|'other'; amountMinor: number; reference?: string }[];
  /** The signed-in person, so the invoice names who took it. */
  cashier?: { id?: string; name?: string };
};

export const createSale = db.transaction((input: SaleInput) => {
  if (!input.lines.length) throw new Error('الفاتورة فارغة');
  if (input.lines.length > 100) throw new Error('عدد الأصناف أكبر من المسموح');
  if (!Number.isSafeInteger(input.paidMinor) || input.paidMinor < 0) throw new Error('قيمة الدفع غير صحيحة');
  let total = 0;
  const aggregated = new Map<string, { quantity: number; unitPriceMinor: number }>();
  for (const line of input.lines) {
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 || !Number.isSafeInteger(line.unitPriceMinor) || line.unitPriceMinor < 0) throw new Error('كمية أو سعر غير صحيح');
    const existing = aggregated.get(line.variantId);
    if (existing && existing.unitPriceMinor !== line.unitPriceMinor) throw new Error('الصنف مكرر بسعرين مختلفين');
    aggregated.set(line.variantId, { quantity: (existing?.quantity || 0) + line.quantity, unitPriceMinor: line.unitPriceMinor });
  }
  const lines = [...aggregated.entries()].map(([variantId, value]) => ({ variantId, ...value }));
  // The quantity downloaded from head office ("offline quota") is a guide, not a wall: the stock on the
  // branch's own shelf decides whether a sale can happen. A sale above the quota is allowed and flagged,
  // so the branch keeps trading through an offline day and the cloud sees exactly which lines went over.
  let overQuota = false;
  let overQuotaUnits = 0;
  for (const line of lines) {
    const stock = db.prepare('select b.on_hand,b.reserved,b.offline_quota,v.active from stock_balances b join variants v on v.id=b.variant_id where b.variant_id=? and b.location_id=?')
      .get(line.variantId, getBranchLocationId()) as any;
    if (!stock || !stock.active) throw new Error('الصنف غير موجود أو موقوف في هذا الفرع');
    if (stock.on_hand - stock.reserved < line.quantity) throw new Error('الكمية غير كافية في مخزون الفرع');
    const quotaLeft = Math.max(0, Number(stock.offline_quota || 0));
    if (line.quantity > quotaLeft) { overQuota = true; overQuotaUnits += line.quantity - quotaLeft; }
    total += line.quantity * line.unitPriceMinor;
  }
  if (!Number.isSafeInteger(total)) throw new Error('قيمة الفاتورة أكبر من الحد الآمن');
  const payments = input.payments?.length ? input.payments : [{ method: 'cash' as const, amountMinor: input.paidMinor }];
  if (payments.some((p) => !Number.isSafeInteger(p.amountMinor) || p.amountMinor < 0)) throw new Error('بيانات وسيلة الدفع غير صحيحة');
  const paymentTotal = payments.reduce((sum, item) => sum + item.amountMinor, 0);
  if (paymentTotal !== input.paidMinor || input.paidMinor > total) throw new Error('إجمالي وسائل الدفع لا يطابق المبلغ المدفوع أو يتجاوز قيمة الفاتورة');
  if (input.paidMinor < total) throw new Error('الفاتورة غير مسددة بالكامل؛ لا يمكن ترحيل البيع بهذه الإعدادات');
  if (input.customerId && !db.prepare('select id from customers where id=?').get(input.customerId)) throw new Error('العميل غير موجود محليًا');

  const saleId = crypto.randomUUID();
  const now = new Date().toISOString();
  const shiftRow = db.prepare('select cashier_name,cashier_id from shifts where closed_at is null order by opened_at desc limit 1').get() as any;
  const cashierName = input.cashier?.name || (shiftRow && shiftRow.cashier_name) || process.env.BRANCH_CASHIER_NAME || null;
  const cashierId = input.cashier?.id || (shiftRow && shiftRow.cashier_id) || process.env.BRANCH_CASHIER_ID || null;
  db.prepare('insert into sales(id,invoice_no,customer_id,total_minor,paid_minor,status,training,occurred_at,cashier_name,cashier_id,over_quota) values(?,?,?,?,?,?,?,?,?,?,?)')
    .run(saleId, input.invoiceNo, input.customerId || null, total, input.paidMinor, 'posted', 0, now, cashierName, cashierId, overQuota ? 1 : 0);
  const insertLine = db.prepare('insert into sale_lines(id,sale_id,variant_id,quantity,unit_price_minor) values(?,?,?,?,?)');
  const insertPayment = db.prepare('insert into sale_payments(id,sale_id,method,amount_minor,reference) values(?,?,?,?,?)');
  const move = db.prepare('insert into stock_ledger(id,variant_id,location_id,delta,kind,reference_id,created_at) values(?,?,?,?,?,?,?)');
  // The quota can only fall to zero; selling past it must not push it negative and confuse the next pull.
  const update = db.prepare('update stock_balances set on_hand=on_hand-?,offline_quota=max(0,offline_quota-?) where variant_id=? and location_id=?');
  for (const line of lines) {
    insertLine.run(crypto.randomUUID(), saleId, line.variantId, line.quantity, line.unitPriceMinor);
    move.run(crypto.randomUUID(), line.variantId, getBranchLocationId(), -line.quantity, 'sale', saleId, now);
    update.run(line.quantity, line.quantity, line.variantId, getBranchLocationId());
  }
  for (const payment of payments) insertPayment.run(crypto.randomUUID(), saleId, payment.method, payment.amountMinor, payment.reference || null);
  addOutbox('sale.posted', {
    saleId, invoiceNo: input.invoiceNo, totalMinor: total, paidMinor: input.paidMinor, customerId: input.customerId || null,
    lines, payments, occurredAt: now, cashierName, cashierId, overQuota, overQuotaUnits,
  });
  noteSaleForBackup();
  return { saleId, totalMinor: total, paidMinor: input.paidMinor, occurredAt: now, overQuota, overQuotaUnits };
});

export const createReturn = db.transaction((input: { saleId: string; documentNo: string; reason: string; lines: { variantId: string; quantity: number }[] }) => {
  const sale = db.prepare('select * from sales where id=?').get(input.saleId) as any;
  if (!sale) throw new Error('الفاتورة الأصلية غير موجودة');
  if (!input.lines.length || input.lines.length > 100 || input.reason.trim().length < 3) throw new Error('بيانات المرتجع غير مكتملة');
  const returnId = crypto.randomUUID();
  const now = new Date().toISOString();
  let refund = 0;
  const normalized: Array<{ variantId: string; quantity: number; refundMinor: number }> = [];
  for (const line of input.lines) {
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) throw new Error('كمية المرتجع غير صحيحة');
    const sold = db.prepare('select coalesce(sum(quantity),0) as quantity, min(unit_price_minor) as price from sale_lines where sale_id=? and variant_id=?').get(input.saleId, line.variantId) as any;
    const already = db.prepare('select coalesce(sum(rl.quantity),0) as quantity from return_lines rl join returns r on r.id=rl.return_id where r.original_sale_id=? and rl.variant_id=?').get(input.saleId, line.variantId) as any;
    if (!sold.quantity || Number(already.quantity) + line.quantity > Number(sold.quantity)) throw new Error('كمية المرتجع أكبر من الكمية المباعة المتبقية');
    const value = Number(sold.price) * line.quantity;
    refund += value;
    normalized.push({ variantId: line.variantId, quantity: line.quantity, refundMinor: value });
  }
  db.prepare('insert into returns(id,original_sale_id,document_no,reason,refund_minor,created_at) values(?,?,?,?,?,?)')
    .run(returnId, input.saleId, input.documentNo, input.reason.trim(), refund, now);
  const insert = db.prepare('insert into return_lines(id,return_id,variant_id,quantity,refund_minor) values(?,?,?,?,?)');
  const move = db.prepare('insert into stock_ledger(id,variant_id,location_id,delta,kind,reference_id,created_at) values(?,?,?,?,?,?,?)');
  for (const line of normalized) {
    const stock = db.prepare('select variant_id from stock_balances where variant_id=? and location_id=?').get(line.variantId, getBranchLocationId());
    if (!stock) throw new Error('رصيد الصنف غير موجود في مخزن الفرع');
    insert.run(crypto.randomUUID(), returnId, line.variantId, line.quantity, line.refundMinor);
    db.prepare('update stock_balances set on_hand=on_hand+?,offline_quota=offline_quota+? where variant_id=? and location_id=?')
      .run(line.quantity, line.quantity, line.variantId, getBranchLocationId());
    move.run(crypto.randomUUID(), line.variantId, getBranchLocationId(), line.quantity, 'return', returnId, now);
  }
  addOutbox('return.posted', { returnId, saleId: input.saleId, documentNo: input.documentNo, reason: input.reason.trim(), refundMinor: refund, lines: normalized, occurredAt: now });
  return { returnId, refundMinor: refund, occurredAt: now };
});
