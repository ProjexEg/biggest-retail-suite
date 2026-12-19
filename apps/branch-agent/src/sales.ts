import * as clock from './clock.js';
import { db, addOutbox, getBranchLocationId, setting } from './db.js';
import { noteSaleForBackup } from './backup.js';
import crypto from 'node:crypto';

export type SaleInput = {
  invoiceNo: string;
  customerId?: string;
  lines: { variantId: string; quantity: number; unitPriceMinor: number; discountMinor?: number }[];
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
  const aggregated = new Map<string, { quantity: number; unitPriceMinor: number; discountMinor: number }>();
  for (const line of input.lines) {
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 || !Number.isSafeInteger(line.unitPriceMinor) || line.unitPriceMinor < 0) throw new Error('كمية أو سعر غير صحيح');
    const discount = Number(line.discountMinor || 0);
    if (!Number.isSafeInteger(discount) || discount < 0) throw new Error('قيمة الخصم غير صحيحة');
    // Identical lines are merged; the same variant at two prices stays two lines, because one of them may
    // be discounted and each is refunded at its own price later.
    const key = `${line.variantId}|${line.unitPriceMinor}|${discount}`;
    const existing = aggregated.get(key);
    aggregated.set(key, { quantity: (existing?.quantity || 0) + line.quantity, unitPriceMinor: line.unitPriceMinor, discountMinor: discount });
  }
  const lines = [...aggregated.entries()].map(([key, value]) => ({ variantId: key.split('|')[0], ...value }));
  // The quantity downloaded from head office ("offline quota") is a guide, not a wall: the stock on the
  // branch's own shelf decides whether a sale can happen. A sale above the quota is allowed and flagged,
  // so the branch keeps trading through an offline day and the cloud sees exactly which lines went over.
  let overQuota = false;
  let overQuotaUnits = 0;
  const listPrices = new Map<string, number | null>();
  const comparePrices = new Map<string, number | null>();
  // How many of each variant the sale has rung up so far, so two lines of one size answer to one shelf.
  const rungByVariant = new Map<string, number>();
  const perVariant = new Map<string, number>();
  for (const line of lines) perVariant.set(line.variantId, (perVariant.get(line.variantId) || 0) + line.quantity);
  for (const line of lines) {
    const wanted = perVariant.get(line.variantId) || line.quantity;
    const stock = db.prepare(`select b.on_hand,b.reserved,b.offline_quota,v.active,
        coalesce(v.price_minor,p.price_minor) as list_price,p.compare_at_minor as compare_at
        from stock_balances b
        join variants v on v.id=b.variant_id
        left join products p on p.id=v.product_id
       where b.variant_id=? and b.location_id=?`)
      .get(line.variantId, getBranchLocationId()) as any;
    if (!stock || !stock.active) throw new Error('الصنف غير موجود أو موقوف في هذا الفرع');
    // The price belongs to the branch's own price list, not to whatever the screen sent: a till that can
    // name its own price can sell a 1,200 shirt for 1. The charged price must be the list price minus the
    // line's own declared discount, and the discount cannot exceed the price. Only a variant with no list
    // price at all is sold exactly as asked.
    const listPrice = stock.list_price === null || stock.list_price === undefined ? null : Number(stock.list_price);
    if (listPrice !== null) {
      if (line.discountMinor > listPrice) throw new Error('الخصم أكبر من سعر الصنف');
      // The office's cap on what a cashier may knock off. Deliberately one-sided: a setting that has ARRIVED is
      // enforced exactly, and a setting that has never arrived imposes no cap at all. Refusing a sale because a
      // setting never synced would leave the cashier stuck in front of a customer, which is worse than a discount
      // that was allowed. The office ships 10; the till only enforces 10 once it has been told.
      const capText = setting('pos.max_discount_percent', '').trim();
      if (capText !== '' && line.discountMinor > 0 && listPrice > 0) {
        const cap = Number(capText);
        const percent = (line.discountMinor / listPrice) * 100;
        if (Number.isFinite(cap) && cap >= 0 && percent > cap + 1e-9) {
          // The refusal names the rule and the limit, so the cashier can tell which setting stopped the sale
          // without guessing and without reading a machine code.
          throw Object.assign(new Error(`الخصم ${percent.toFixed(0)}% أكبر من الحد المسموح ${cap}% (pos.max_discount_percent) — قلّل الخصم أو خُد موافقة المدير.`), { code: 'DISCOUNT_ABOVE_LIMIT', key: 'pos.max_discount_percent', limit: cap });
        }
      }
      const expected = listPrice - line.discountMinor;
      if (expected !== line.unitPriceMinor) {
        throw new Error(`السعر لا يطابق قائمة أسعار الفرع (${(listPrice / 100).toLocaleString('en-US')} ج.م) ناقص الخصم المعلن`);
      }
    } else if (line.discountMinor > 0) {
      throw new Error('الصنف مالوش سعر في قائمة الفرع، فمفيش خصم عليه');
    }
    listPrices.set(line.variantId, listPrice);
    // The price the piece carried before the shop's offer, recorded exactly as the till's own catalogue had it at ring-up.
    // Nothing is conditioned here: whether it is worth printing is the renderer's decision, and a record quietly trimmed
    // at write time is one nobody can audit afterwards.
    comparePrices.set(line.variantId, stock.compare_at === null || stock.compare_at === undefined ? null : Number(stock.compare_at));
    // Per variant, not per line: the same size rung up twice as two lines (a second price, a second scan) passed each
    // check on its own and sold more than the shelf or the quota held.
    const alreadyRung = rungByVariant.get(line.variantId) || 0;
    if (Number(stock.on_hand) - Number(stock.reserved) < alreadyRung + line.quantity) throw new Error('الكمية غير كافية في مخزون الفرع');
    rungByVariant.set(line.variantId, alreadyRung + line.quantity);
    const quotaLeft = Math.max(0, Number(stock.offline_quota || 0));
    const beyondQuota = alreadyRung + line.quantity - quotaLeft;
    if (beyondQuota > 0) { overQuota = true; overQuotaUnits += beyondQuota; }
    total += line.quantity * line.unitPriceMinor;
  }
  if (!Number.isSafeInteger(total)) throw new Error('قيمة الفاتورة أكبر من الحد الآمن');
  const payments = input.payments?.length ? input.payments : [{ method: 'cash' as const, amountMinor: input.paidMinor }];
  if (payments.some((p) => !Number.isSafeInteger(p.amountMinor) || p.amountMinor < 0)) throw new Error('بيانات وسيلة الدفع غير صحيحة');
  const paymentTotal = payments.reduce((sum, item) => sum + item.amountMinor, 0);
  if (paymentTotal !== input.paidMinor || input.paidMinor > total) throw new Error('إجمالي وسائل الدفع لا يطابق المبلغ المدفوع أو يتجاوز قيمة الفاتورة');
  if (input.paidMinor < total) throw new Error('الفاتورة غير مسددة بالكامل؛ لا يمكن ترحيل البيع بهذه الإعدادات');
  if (input.customerId && !db.prepare('select id from customers where id=?').get(input.customerId)) throw new Error('العميل غير موجود محليًا');

  // The invoice number the till minted identifies the sale, so a genuine retry - a timeout, a double tap on the save
  // button - answers with the sale that already exists instead of reaching the unique index as a raw database error.
  //
  // But two invoices can draw the same number by chance: BG-YYMMDD plus five random digits is only 80,000 values a
  // day, and at a few hundred invoices a day a collision is likely. A second, different sale must never be answered
  // with the first one's row: that is money taken, stock moved and no record of it. So a number that is already taken
  // by a different sale is replaced with a free one, and if no free one can be found the sale is refused out loud.
  let invoiceNo = String(input.invoiceNo);
  const takenBy = db.prepare('select id,total_minor,paid_minor,occurred_at from sales where invoice_no=?').get(invoiceNo) as any;
  if (takenBy) {
    const storedLines = db.prepare('select variant_id,quantity,unit_price_minor,discount_minor from sale_lines where sale_id=?').all(takenBy.id) as any[];
    const asKey = (l: any) => `${l.variantId || l.variant_id}|${l.quantity}|${l.unitPriceMinor ?? l.unit_price_minor}|${l.discountMinor ?? l.discount_minor ?? 0}`;
    const wanted = lines.map(asKey).sort().join(';');
    const stored = storedLines.map(asKey).sort().join(';');
    if (Number(takenBy.total_minor) === total && Number(takenBy.paid_minor) === input.paidMinor && wanted === stored) {
      return { saleId: takenBy.id, invoiceNo, totalMinor: Number(takenBy.total_minor), paidMinor: Number(takenBy.paid_minor),
        occurredAt: takenBy.occurred_at, overQuota: false, overQuotaUnits: 0, duplicate: true };
    }
    // A different sale wearing a number that is already used: mint a fresh one in the same shape, bounded.
    const dash = invoiceNo.lastIndexOf('-');
    const prefix = dash > 0 ? invoiceNo.slice(0, dash + 1) : `${invoiceNo}-`;
    let free = '';
    for (let attempt = 0; attempt < 50 && !free; attempt++) {
      const candidate = `${prefix}${Math.floor(10000 + Math.random() * 89999)}`;
      if (!db.prepare('select 1 from sales where invoice_no=?').get(candidate)) free = candidate;
    }
    if (!free) throw Object.assign(new Error('رقم الفاتورة مستخدم ومفيش رقم فاضي — البيع ما اتسجلش، جرّب تاني.'), { code: 'INVOICE_NUMBER_UNAVAILABLE' });
    invoiceNo = free;
  }

  const saleId = crypto.randomUUID();
  const now = clock.nowIso();
  const shiftRow = db.prepare('select id,cashier_name,cashier_id from shifts where closed_at is null order by opened_at desc limit 1').get() as any;
  const shiftId = shiftRow?.id || null;
  const cashierName = input.cashier?.name || (shiftRow && shiftRow.cashier_name) || process.env.BRANCH_CASHIER_NAME || null;
  const cashierId = input.cashier?.id || (shiftRow && shiftRow.cashier_id) || process.env.BRANCH_CASHIER_ID || null;
  db.prepare('insert into sales(id,invoice_no,customer_id,total_minor,paid_minor,status,training,occurred_at,cashier_name,cashier_id,over_quota,shift_id) values(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(saleId, invoiceNo, input.customerId || null, total, input.paidMinor, 'posted', 0, now, cashierName, cashierId, overQuota ? 1 : 0, shiftId);
  const insertLine = db.prepare('insert into sale_lines(id,sale_id,variant_id,quantity,unit_price_minor,list_price_minor,discount_minor,compare_at_minor) values(?,?,?,?,?,?,?,?)');
  const insertPayment = db.prepare('insert into sale_payments(id,sale_id,method,amount_minor,reference) values(?,?,?,?,?)');
  const move = db.prepare('insert into stock_ledger(id,variant_id,location_id,delta,kind,reference_id,created_at) values(?,?,?,?,?,?,?)');
  // The quota can only fall to zero; selling past it must not push it negative and confuse the next pull.
  const update = db.prepare('update stock_balances set on_hand=on_hand-?,offline_quota=max(0,offline_quota-?) where variant_id=? and location_id=?');
  for (const line of lines) {
    insertLine.run(crypto.randomUUID(), saleId, line.variantId, line.quantity, line.unitPriceMinor,
      listPrices.get(line.variantId) ?? null, line.discountMinor || 0, comparePrices.get(line.variantId) ?? null);
    move.run(crypto.randomUUID(), line.variantId, getBranchLocationId(), -line.quantity, 'sale', saleId, now);
    update.run(line.quantity, line.quantity, line.variantId, getBranchLocationId());
  }
  for (const payment of payments) insertPayment.run(crypto.randomUUID(), saleId, payment.method, payment.amountMinor, payment.reference || null);
  // Cash into the drawer, recorded the way the cloud records its cashbox movement.
  const movement = db.prepare('insert into cash_movements(id,kind,amount_minor,reference_type,reference_id,created_at,shift_id) values(?,?,?,?,?,?,?)');
  for (const payment of payments) {
    // Without the shift the drawer's takings never reach that shift's report: the close-of-shift expected cash was
    // short by every cash sale, because the refunds carried a shift id and the sales did not.
    if (payment.method === 'cash') movement.run(crypto.randomUUID(), 'sale', Number(payment.amountMinor), 'sale', saleId, now, shiftId);
  }
  // A test hook, and only a test hook: it proves what a kill in the middle of writing a sale leaves
  // behind. Nothing in a shop sets it.
  if (process.env.BRANCH_TEST_CRASH_POINT === 'sale.during_write') process.kill(process.pid, 'SIGKILL');
  addOutbox('sale.posted', {
    saleId, invoiceNo, totalMinor: total, paidMinor: input.paidMinor, customerId: input.customerId || null,
    lines: lines.map((line) => ({ ...line, listPriceMinor: listPrices.get(line.variantId) ?? null, compareAtMinor: comparePrices.get(line.variantId) ?? null })),
    payments, occurredAt: now, cashierName, cashierId, overQuota, overQuotaUnits,
  });
  noteSaleForBackup();
  return { saleId, invoiceNo, totalMinor: total, paidMinor: input.paidMinor, occurredAt: now, overQuota, overQuotaUnits };
});

export const createReturn = db.transaction((input: { saleId: string; documentNo: string; reason: string; lines: { variantId: string; quantity: number; saleLineId?: string }[]; cashier?: { id?: string; name?: string } }) => {
  // A retry must land on the same return, not a second one: the document number the till minted the first
  // time is the identity of this return, so a second attempt with it returns what already exists.
  const documentNo = String(input.documentNo || '').trim();
  const existingReturn = documentNo
    ? db.prepare('select id,refund_minor,created_at,original_sale_id from returns where document_no=?').get(documentNo) as any
    : null;
  if (existingReturn) {
    // The number identifies this return only together with the invoice it belongs to. Answering a retry of one return
    // with another sale's return handed the cashier a document for money that never moved on this invoice.
    if (existingReturn.original_sale_id && input.saleId && existingReturn.original_sale_id !== input.saleId) {
      throw Object.assign(new Error('رقم المرتجع ده مسجّل على فاتورة تانية — راجع الرقم قبل ما تسجّل.'), { code: 'RETURN_NUMBER_UNAVAILABLE' });
    }
    return { returnId: existingReturn.id, refundMinor: Number(existingReturn.refund_minor), occurredAt: existingReturn.created_at, duplicate: true };
  }
  const sale = db.prepare('select * from sales where id=?').get(input.saleId) as any;
  if (!sale) throw Object.assign(new Error('الفاتورة الأصلية غير موجودة'), { code: 'SALE_NOT_FOUND' });
  // A training sale never moved money and a voided one is not a sale any more: neither can be returned.
  if (Number(sale.training) === 1) throw Object.assign(new Error('فاتورة تدريبية: لا يمكن تسجيل مرتجع عليها'), { code: 'TRAINING_SALE' });
  if (String(sale.status) !== 'posted') throw Object.assign(new Error('الفاتورة ملغاة: لا يمكن تسجيل مرتجع عليها'), { code: 'SALE_VOIDED' });
  if (!input.lines.length || input.lines.length > 100 || input.reason.trim().length < 3) throw Object.assign(new Error('بيانات المرتجع غير مكتملة'), { code: 'INVALID_RETURN' });
  // A refund with no cashbox to land in is money the office cannot record. The cloud refuses such a return when
  // the till pushes it, but by then the customer has walked out with the cash, so the counter refuses it up
  // front with the same sentence the office uses. Only a till that has heard from the server may say there is no
  // cashbox: before the first successful sync, silence is not evidence, and the return goes through as before.
  const heardFromServer = Boolean(db.prepare("select 1 from sync_state where key='last_success'").get())
    || Boolean((db.prepare("select value from sync_state where key='bootstrapped'").get() as any)?.value === '1');
  if (heardFromServer) {
    // A company-wide account (the super admin) has no branch of its own: the cashbox it refunds from is the one at
    // the place the till works from, which the context already resolved. Reading `branch_id = ''` here counted no
    // cashbox at all and refused the return with CASHBOX_REQUIRED — a refusal, not an empty screen.
    const contextBranchId = (() => {
      try {
        const row = (db.prepare("select value from meta where key='branch_context'").get() as any)?.value;
        return row ? String(JSON.parse(row)?.branch?.id || '') : '';
      } catch { return ''; }
    })();
    const branchId = (db.prepare("select value from meta where key='branch_id'").get() as any)?.value || process.env.BRANCH_ID || contextBranchId || '';
    const active = Number((db.prepare('select count(*) as n from cashboxes where active=1 and (branch_id is null or branch_id=?)').get(branchId) as any)?.n || 0);
    if (active === 0) throw Object.assign(new Error('الفرع ليس له خزينة مفعّلة — المرتجع لم يُسجَّل والفلوس مرجعتش.'), { code: 'CASHBOX_REQUIRED' });
  }
  const returnId = crypto.randomUUID();
  const now = clock.nowIso();
  let refund = 0;
  const normalized: Array<{ variantId: string; quantity: number; refundMinor: number; saleLineId?: string }> = [];
  // The console's rule, to the letter (supabase/migrations/0078 and 0080, post_sale_return): the refund is the
  // paid share of the units returned. The share is the invoice's collected-over-invoiced ratio, and the units
  // are taken from the invoice's own lines in the order they were written, so a variant sold twice at two
  // prices refunds each unit at the price of the line it came from. Whatever is left of the collected money
  // caps the running total. Same invoice, same request: same answer on both sides.
  const gross = db.prepare('select coalesce(sum(quantity * unit_price_minor),0) as total from sale_lines where sale_id=?')
    .get(input.saleId) as any;
  const paid = Number(sale.paid_minor);
  const ratio = Number(gross.total) > 0 ? paid / Number(gross.total) : 1;
  const refundedSoFar = db.prepare('select coalesce(sum(refund_minor),0) as total from returns where original_sale_id=?')
    .get(input.saleId) as any;
  let paidLeft = Math.max(paid - Number(refundedSoFar.total), 0);
  for (const line of input.lines) {
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) throw Object.assign(new Error('كمية المرتجع غير صحيحة'), { code: 'INVALID_QUANTITY' });
    const soldLines = db.prepare('select id,quantity,unit_price_minor from sale_lines where sale_id=? and variant_id=? order by id')
      .all(input.saleId, line.variantId) as any[];
    const sold = soldLines.reduce((n, l) => n + Number(l.quantity), 0);
    const already = db.prepare('select coalesce(sum(rl.quantity),0) as quantity from return_lines rl join returns r on r.id=rl.return_id where r.original_sale_id=? and rl.variant_id=?')
      .get(input.saleId, line.variantId) as any;
    if (!sold || Number(already.quantity) + line.quantity > sold) throw Object.assign(new Error('كمية المرتجع أكبر من الكمية المباعة المتبقية'), { code: 'RETURN_QUANTITY_EXCEEDED' });
    // Units already returned are consumed from the front of those lines, so a second return continues where
    // the first one stopped instead of starting again at the first line.
    let skip = Number(already.quantity);
    let need = line.quantity;
    let share = 0;
    let fromLine: string | undefined;
    let linesTouched = 0;
    for (const l of soldLines) {
      if (need <= 0) break;
      const available = Math.max(Number(l.quantity) - Math.min(skip, Number(l.quantity)), 0);
      skip = Math.max(skip - Number(l.quantity), 0);
      const use = Math.min(available, need);
      if (use > 0) {
        share += use * Number(l.unit_price_minor);
        need -= use;
        fromLine = l.id;
        linesTouched += 1;
      }
    }
    if (need > 0) throw Object.assign(new Error('كمية المرتجع أكبر من الكمية المباعة المتبقية'), { code: 'RETURN_QUANTITY_EXCEEDED' });
    // A caller that names the invoice line must name the one these units actually come from.
    if (line.saleLineId && line.saleLineId !== fromLine) throw Object.assign(new Error('سطر الفاتورة المحدد ليس السطر التالي للإرجاع'), { code: 'WRONG_SALE_LINE' });
    const value = Math.min(Math.round(share * ratio), paidLeft);
    paidLeft -= value;
    refund += value;
    normalized.push({ variantId: line.variantId, quantity: line.quantity, refundMinor: value, saleLineId: linesTouched === 1 ? fromLine : undefined });
  }
  // Who handed the money back, not who sold the piece: the person signed in at the counter right now.
  const returnShift = db.prepare('select cashier_name,cashier_id from shifts where closed_at is null order by opened_at desc limit 1').get() as any;
  const returnCashierName = input.cashier?.name || (returnShift && returnShift.cashier_name) || process.env.BRANCH_CASHIER_NAME || null;
  const returnCashierId = input.cashier?.id || (returnShift && returnShift.cashier_id) || process.env.BRANCH_CASHIER_ID || null;
  db.prepare('insert into returns(id,original_sale_id,document_no,reason,refund_minor,created_at,cashier_id,cashier_name) values(?,?,?,?,?,?,?,?)')
    .run(returnId, input.saleId, input.documentNo, input.reason.trim(), refund, now, returnCashierId, returnCashierName);
  const insert = db.prepare('insert into return_lines(id,return_id,variant_id,quantity,refund_minor,sale_line_id) values(?,?,?,?,?,?)');
  const move = db.prepare('insert into stock_ledger(id,variant_id,location_id,delta,kind,reference_id,created_at) values(?,?,?,?,?,?,?)');
  for (const line of normalized) {
    const stock = db.prepare('select variant_id from stock_balances where variant_id=? and location_id=?').get(line.variantId, getBranchLocationId());
    if (!stock) throw new Error('رصيد الصنف غير موجود في مخزن الفرع');
    insert.run(crypto.randomUUID(), returnId, line.variantId, line.quantity, line.refundMinor, line.saleLineId || null);
    // The unit comes back to the shelf, and to the quota only as far as the allocation goes: the quota is what head
    // office said this branch may sell, and a branch cannot hand itself more of it by ringing a return. A shelf that
    // was already past its allocation stays where it is instead of climbing.
    db.prepare(`update stock_balances
        set on_hand=on_hand+?,
            offline_quota=min(offline_quota+?, coalesce(offline_quota_allocated, offline_quota))
      where variant_id=? and location_id=?`)
      .run(line.quantity, line.quantity, line.variantId, getBranchLocationId());
    move.run(crypto.randomUUID(), line.variantId, getBranchLocationId(), line.quantity, 'return', returnId, now);
  }
  // Money out of the drawer: a refund is a cash movement, the same as a sale's cash is one in.
  // A sale paid part cash and part card gives back each part the way it came. Only the cash share leaves
  // the drawer; booking the whole refund as cash would tell the cashier they are short by the card half.
  const cashPaid = db.prepare("select coalesce(sum(amount_minor),0) total from sale_payments where sale_id=? and method='cash'").get(input.saleId) as any;
  const cashShare = paid > 0 ? Math.round(refund * Number(cashPaid.total) / paid) : refund;
  const openShift = db.prepare('select id from shifts where closed_at is null order by opened_at desc limit 1').get() as any;
  // A drawer cannot give back money it does not hold. A refund taken in a fresh shift opened with nothing in it
  // would push the expectation below zero, and the cashier would find out at the close with no way back. Refuse
  // it here instead, and say what the drawer actually holds.
  if (cashShare > 0 && openShift) {
    const opening = db.prepare('select opening_cash_minor from shifts where id=?').get(openShift.id) as any;
    const cashIn = db.prepare(`select coalesce(sum(p.amount_minor),0) total from sale_payments p join sales s on s.id=p.sale_id
      where p.method='cash' and s.status<>'void' and s.shift_id=?`).get(openShift.id) as any;
    const out = db.prepare(`select coalesce(sum(amount_minor),0) total from cash_movements
      where shift_id=? and kind in ('refund','expense','drop','payout')`).get(openShift.id) as any;
    const topups = db.prepare(`select coalesce(sum(amount_minor),0) total from cash_movements where shift_id=? and kind='topup'`).get(openShift.id) as any;
    const drawer = Number(opening?.opening_cash_minor || 0) + Number(cashIn.total) - Number(out.total) + Number(topups.total);
    if (cashShare > drawer) {
      throw Object.assign(new Error(`الدرج فيه ${(drawer / 100).toFixed(2)} ج.م بس، والمرتجع محتاج ${(cashShare / 100).toFixed(2)} ج.م كاش. زوّد الدرج أو افتح وردية بالعُهدة.`), { code: 'INSUFFICIENT_DRAWER' });
    }
  }
  if (cashShare > 0) {
    db.prepare('insert into cash_movements(id,kind,amount_minor,reference_type,reference_id,created_at,shift_id) values(?,?,?,?,?,?,?)')
      .run(crypto.randomUUID(), 'refund', cashShare, 'return', returnId, now, openShift?.id || null);
  }
  db.prepare('update returns set refund_cash_minor=? where id=?').run(cashShare, returnId);
  addOutbox('return.posted', { returnId, saleId: input.saleId, documentNo: input.documentNo, reason: input.reason.trim(), refundMinor: refund, refundCashMinor: cashShare, lines: normalized, occurredAt: now, cashierName: returnCashierName, cashierId: returnCashierId });
  return { returnId, refundMinor: refund, occurredAt: now };
});
