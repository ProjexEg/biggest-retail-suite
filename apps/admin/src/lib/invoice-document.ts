import { dateTimeText } from './dates';
import { BRAND_LOGO_DATA_URI, BRAND_LOGO_WIDTH, BRAND_LOGO_HEIGHT } from './brand-logo';

/**
 * Invoice in the two papers the shops actually use: A4 for the customer file and the 80mm receipt
 * the POS already prints. Same numbers, same order, one source so they can never disagree.
 */
export type InvoiceLine = { name?: string | null; sku?: string | null; size?: string | null; color?: string | null; quantity?: number | null; unitPriceMinor?: number | null; discountMinor?: number | null; /** the shop's own offer: the price this line had before the discount, as it was at sale time */ compareAtMinor?: number | null };
export type Invoice = {
  invoiceNo: string; at?: string | null; branch?: string | null; customer?: string | null; phoneLast4?: string | null;
  /** branch details come from the storefront branch list, which is the only place they are recorded */
  branchAddress?: string | null; branchPhone?: string | null;
  /** payment methods on the sale, e.g. نقدي or بطاقة */
  paymentMethod?: string | null;
  /** who rang the sale, recorded on the sale itself: the receipt names the cashier, as the shop's design asks */
  cashier?: string | null;
  subtotalMinor: number; discountMinor: number; taxMinor?: number; totalMinor: number; paidMinor: number; lines: InvoiceLine[];
  /** the office's return window in days, printed on the last line of the footer from the one admin setting */
  returnWindowDays?: number | null;
};

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const money = (minor: unknown) => {
  const value = Number(minor || 0) / 100;
  const text = value.toLocaleString('en-US', { minimumFractionDigits: value % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
  // Western digits with the currency kept on the same line: what the store shows customers, and no bidi surprises.
  return `<span class="money" dir="rtl">${text} ج.م</span>`;
};
const date = (v: unknown) => dateTimeText(v);
/** A branch line is printed only when it has something to say: a stored blank must not become a line of spaces. */
const filled = (v: unknown) => String(v ?? '').trim();
/** The return window the office set, on the last line of the footer of both papers. Absent when the setting is not known. */
const windowLine = (inv: Invoice): string => {
  const days = Number(inv.returnWindowDays);
  return Number.isFinite(days) && days >= 0 ? `<br>الاستبدال والاسترجاع خلال ${days} يومًا من الاستلام بالفاتورة` : '';
};
/** The cashier line both papers print. The office can turn it off in the receipt design; an old sale that carries no
 *  name prints nothing rather than an empty label. */
const cashierLine = (inv: Invoice, design?: ReceiptDesign): string =>
  design?.showCashier === false || !inv.cashier ? '' : `<span>الكاشير: <b>${esc(inv.cashier)}</b></span>`;

/** The price a line had before the shop's own offer, or 0 when it was not on offer. */
const beforePrice = (l: InvoiceLine): number => {
  const unit = Number(l.unitPriceMinor || 0);
  const before = Number(l.compareAtMinor || 0);
  return before > unit ? before : 0;
};
/**
 * The invoice has ONE discount: what the shop took off the whole sale. A product's own offer and a cashier's discount
 * are two reasons for the same subtraction, so they are added into one figure rather than printed as two rows a customer
 * has to add up himself. Every number here was written on the sale, so a reprint months later still shows what was true
 * on the day: the line prices are the ones charged, and the offer is the difference from the prices before it.
 */
const discountTotals = (inv: Invoice) => {
  // The block has to add up on its own, whatever the till sent: before - discount + tax = total. The price before
  // anything came off is the list total - each line at the price it had before the shop's own offer, or the charged
  // price when it had none - and the discount is what is left between that and what the customer paid for the goods.
  // Tax is taken out of the total first: a sale that carries tax was not discounted by the amount of that tax, so
  // measuring the discount against the taxed total either swallowed the tax into it or, when the tax was the larger
  // figure, dropped the discount altogether. The old version also added the offer to the stored subtotal, which
  // already carried the cashier's discount, and the paper contradicted itself by exactly that discount.
  const tax = Math.max(0, Number(inv.taxMinor || 0));
  const net = Math.max(0, Number(inv.totalMinor || 0) - tax);
  const listGross = inv.lines.reduce((n, l) => n + (beforePrice(l) || Number(l.unitPriceMinor || 0)) * Number(l.quantity || 0), 0);
  const before = Math.max(listGross, net);
  return { before, discount: Math.max(0, before - net), tax };
};
/** The price cell: the old price struck through above the one being charged, on the lines that carried an offer. */
const priceCell = (l: InvoiceLine): string => {
  const before = beforePrice(l);
  const off = Number(l.discountMinor || 0);
  const price = before ? `<span class="was">${money(before)}</span>${money(l.unitPriceMinor)}` : money(l.unitPriceMinor);
  // A cashier's discount comes off this line, so the row says so: the price column and the line total otherwise disagree
  // by an amount the customer cannot see anywhere on the paper.
  return off > 0 ? `${price}<span class="line-off">خصم ${money(off)}</span>` : price;
};


/** The office's receipt design. One document for every branch; the branch details still come from the sale. */
export type ReceiptDesign = { header?: string; footer?: string; logo?: boolean; weight?: 'normal' | 'medium' | 'bold'; marginMm?: number; showCashier?: boolean };

/**
 * The design is applied to the finished document rather than threaded through both templates: a header line after
 * <body>, a footer line before </body>, the weight and the side margin on the body, and the logo dropped when the
 * office turns it off. That keeps one place that knows what a design does, for A4 and for the 80mm roll alike.
 */
function applyDesign(html: string, design?: ReceiptDesign): string {
  if (!design) return html;
  const weight = design.weight === 'bold' ? 600 : design.weight === 'normal' ? 400 : 500;
  const margin = Number.isFinite(Number(design.marginMm)) ? Math.max(0, Math.min(20, Number(design.marginMm))) : 6;
  const css = `body{font-weight:${weight};padding-inline:${margin}mm}.receipt-head{font-weight:600;text-align:center;margin:0 0 6px}.receipt-foot{text-align:center;font-size:10px;color:#444;margin-top:10px}${design.logo === false ? '.brand-logo{display:none}' : ''}`;
  let out = html.replace('</style>', css + '</style>');
  if (design.header && design.header.trim()) out = out.replace('<body>', `<body><div class="receipt-head">${esc(design.header.trim())}</div>`);
  if (design.footer && design.footer.trim()) out = out.replace('</body>', `<div class="receipt-foot">${esc(design.footer.trim())}</div></body>`);
  return out;
}

export function invoiceHtml(inv: Invoice, companyName = 'BIGGEST', design?: ReceiptDesign): string {
  return applyDesign(invoiceHtmlBase(inv, companyName, design), design);
}

function invoiceHtmlBase(inv: Invoice, companyName = 'BIGGEST', design?: ReceiptDesign): string {
  const totals = discountTotals(inv);
  const rows = inv.lines.map((l, i) => `<tr><td class="c">${i + 1}</td><td class="mono">${esc(l.sku || '—')}</td><td>${esc(l.name || '—')}</td><td class="c">${esc(l.size || '—')}</td><td class="c">${esc(l.color || '—')}</td><td class="c">${Number(l.quantity || 0)}</td><td class="c price">${priceCell(l)}</td><td class="c b">${money(Number(l.unitPriceMinor || 0) * Number(l.quantity || 0) - Number(l.discountMinor || 0))}</td></tr>`).join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(inv.invoiceNo)}</title><style>
  @page { size: A4 portrait; margin: 16mm 14mm; } * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #111; margin: 0; padding: 2mm 2mm 0; font-size: 12px; line-height: 1.5; }
  /* padding trimmed so the taller mark leaves the block under the rule exactly where it was */
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 1px; }
  /* The mark is embedded in the document itself, 14mm tall and never wider than 60mm, so the paper
     carries the brand even when it prints from a frame with no site behind it. */
  .brand-logo { display: block; height: 14mm; width: auto; max-width: 60mm; object-fit: contain; margin: 0 0 4px; }
  .sub { font-size: 11px; color: #444; }
  .no { text-align: left; min-width: 190px; white-space: nowrap; } .no b { display: block; font-size: 20px; font-family: Consolas, monospace; direction: ltr; }
  .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 12px 0; }
  .party { border: 1px solid #bbb; border-radius: 6px; padding: 10px 12px; min-height: 58px; } .party span { display: block; font-size: 10px; color: #555; } .party b { font-size: 14px; }
  table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #999; padding: 5px 6px; font-size: 11px; } th { background: #f0f0f0; }
  .c { text-align: center; } .b { font-weight: 700; }
  .wrap { display: block; white-space: normal; word-break: break-word; }
  .phone { display: block; font-family: Consolas, monospace; font-size: 11px; }
  .meta { display: flex; gap: 24px; flex-wrap: wrap; margin: 0 0 10px; font-size: 11px; color: #333; }
  .money { white-space: nowrap; unicode-bidi: isolate; } .mono { font-family: Consolas, monospace; direction: ltr; }
  /* The old price sits above the charged one, so the cell needs room above and below or the struck line reads as
     clipped by the row rule on a printed page. Both lines are laid out as blocks with their own leading. */
  .was { display: block; width: max-content; margin: 0 auto 4px; font-size: 10px; line-height: 1.4; color: #5c5c56; position: relative; }
  /* The line is drawn, not asked for: the font's own strikethrough is a bar thick enough at 10px to look like the top of
     the digits has been sliced off. A hairline through the middle leaves the old price readable and unmistakably old. */
  .was::after { content: ""; position: absolute; right: 0; left: 0; top: 55%; height: 1px; background: #7c7c74; }
  .line-off { display: block; margin-top: 2px; font-size: 9.5px; color: #5c5c56; }
  td.price { padding-top: 7px; padding-bottom: 7px; vertical-align: middle; }
  td.c { white-space: nowrap; }
  .totals { margin-top: 14px; margin-right: auto; margin-left: 0; width: 340px; border: 1px solid #ccc; border-radius: 6px; padding: 8px 12px; background: #fcfcfc; } .totals div { display: flex; justify-content: space-between; gap: 16px; padding: 6px 0; white-space: nowrap; }
  .totals div + div { border-top: 1px dashed #ddd; }
  .totals .grand { border-top: 2px solid #111; border-bottom: 2px solid #111; font-size: 14px; font-weight: 700; padding: 8px 0; }
  .foot { margin-top: 16px; font-size: 10px; color: #444; }
  /* On a phone the preview has to fit the screen the owner is holding; the paper stays A4 through @page. */
  @media screen and (max-width: 620px) {
    body { padding: 0; font-size: 11px; }
    .head { flex-direction: column; gap: 6px; }
    .no { min-width: 0; text-align: right; } .no b { font-size: 17px; }
    .parties { grid-template-columns: 1fr; gap: 6px; margin: 8px 0; }
    .party { min-height: 0; padding: 8px 10px; }
    table { table-layout: fixed; }
    th, td { padding: 3px 3px; font-size: 9.5px; word-break: break-word; }
    td.c, th.c { white-space: normal; }
    .totals { width: 100%; }
  }
  </style></head><body>
  <div class="head"><div><img class="brand-logo" src="${BRAND_LOGO_DATA_URI}" alt="${esc(companyName)}" width="${BRAND_LOGO_WIDTH}" height="${BRAND_LOGO_HEIGHT}"><div class="sub">فاتورة مبيعات</div></div>
    <div class="no"><span class="sub">رقم الفاتورة</span><b>${esc(inv.invoiceNo)}</b><span class="sub">${esc(date(inv.at))}</span></div></div>
  <div class="parties"><div class="party"><span>الفرع</span><b>${esc(inv.branch || '—')}</b>${filled(inv.branchAddress) ? `<span class="wrap">${esc(filled(inv.branchAddress))}</span>` : ''}${filled(inv.branchPhone) ? `<span dir="ltr" class="phone">${esc(filled(inv.branchPhone))}</span>` : ''}</div>
    <div class="party"><span>العميل</span><b>${esc(inv.customer || 'عميل نقدي')}</b>${inv.phoneLast4 ? `<span>هاتف ينتهي بـ ${esc(inv.phoneLast4)}</span>` : ''}</div></div>
  <div class="meta"><span>الفرع: <b>${esc(inv.branch || '—')}</b></span><span>طريقة الدفع: <b>${esc(inv.paymentMethod || '—')}</b></span>${cashierLine(inv, design)}</div>
  <table><thead><tr><th class="c">#</th><th class="c">الكود</th><th>الصنف</th><th class="c">المقاس</th><th class="c">اللون</th><th class="c">الكمية</th><th class="c">السعر</th><th class="c">الإجمالي</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="8" class="c">لا توجد أصناف</td></tr>'}</tbody></table>
  <div class="totals"><div><span>الإجمالي قبل الخصم</span><span>${money(totals.before)}</span></div>
    <div><span>الخصم</span><span>${money(totals.discount)}</span></div>
    ${totals.tax > 0 ? `<div><span>الضريبة</span><span>${money(totals.tax)}</span></div>` : ''}
    <div class="grand"><span>الإجمالي</span><span>${money(inv.totalMinor)}</span></div>
    <div><span>المدفوع</span><span>${money(inv.paidMinor)}</span></div></div>
  <div class="foot">هذه الفاتورة مرحّلة ولا يمكن تعديلها. وأي تصحيح يتم بمرتجع مرتبط بها.${windowLine(inv)}</div>
  </body></html>`;
}

export function invoiceReceiptHtml(inv: Invoice, companyName = 'BIGGEST', design?: ReceiptDesign): string {
  return applyDesign(invoiceReceiptBase(inv, companyName, design), design);
}

function invoiceReceiptBase(inv: Invoice, companyName = 'BIGGEST', design?: ReceiptDesign): string {
  const totals = discountTotals(inv);
  const rows = inv.lines.map((l) => `<tr><td class="l"><span class="mono">${esc(l.sku || '')}</span><br><span class="sm">${esc(l.name || '')}${l.size ? ` · مقاس <span dir="ltr">${esc(l.size)}</span>` : ''}${l.color ? ' · ' + esc(l.color) : ''}</span>${beforePrice(l) ? `<br><span class="sm before">قبل الخصم ${money(beforePrice(l))}</span>` : ''}</td><td class="c">${Number(l.quantity || 0)}</td><td class="c">${money(Number(l.unitPriceMinor || 0) * Number(l.quantity || 0) - Number(l.discountMinor || 0))}</td></tr>`).join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(inv.invoiceNo)}</title><style>
  @page { size: 80mm auto; margin: 3mm; } * { box-sizing: border-box; }
  body { width: 74mm; margin: 0; padding: 0 1mm; font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #000; font-size: 11px; font-weight: 500; overflow-wrap: anywhere; }
  /* The mark sits centred above the branch block on the roll, embedded like the A4 one. It is capped at
     half the 74mm body so the paper's usable width and every column below stay exactly as they were. */
  .brand-logo { display: block; height: 12mm; width: auto; max-width: 50mm; margin: 0 auto 2mm; object-fit: contain; }
  .sub { text-align: center; font-size: 10px; color: #333; }
  .no { text-align: center; font-family: Consolas, monospace; font-weight: 700; font-size: 14px; margin: 4px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 4px; } th, td { border-bottom: 1px dashed #999; padding: 3px 2px; font-size: 10px; vertical-align: top; } th { border-bottom: 1px solid #000; }
  .c { text-align: center; white-space: nowrap; } .l { text-align: right; max-width: 42mm; overflow-wrap: anywhere; } .b { font-weight: 700; } .money { white-space: nowrap; unicode-bidi: isolate; } .mono { font-family: Consolas, monospace; direction: ltr; display: inline-block; } .sm { font-size: 9px; color: #333; } /* On the roll the old price is a note, not a second price: struck text at 9px on a dashed rule is unreadable. */ .before { display: block; color: #444; } td.l { padding-bottom: 4px; }
  .totals { margin-top: 6px; font-size: 11px; } .totals div { display: flex; justify-content: space-between; } .grand { font-weight: 700; font-size: 13px; border-top: 1px solid #000; margin-top: 3px; padding-top: 3px; }
  .foot { margin-top: 8px; text-align: center; font-size: 9px; color: #333; }
  /* The roll is 80mm wide on paper; on a phone the preview fills the screen instead of a fixed 420px frame. */
  @media screen and (max-width: 620px) {
    body { width: auto; max-width: 100%; padding: 0 2mm; font-size: 12px; }
    .l { max-width: none; }
    th, td { font-size: 11px; }
  }
  </style></head><body>
  <img class="brand-logo" src="${BRAND_LOGO_DATA_URI}" alt="${esc(companyName)}" width="${BRAND_LOGO_WIDTH}" height="${BRAND_LOGO_HEIGHT}"><div class="sub">${esc(inv.branch || '')}</div>
  ${filled(inv.branchAddress) ? `<div class="sub">${esc(filled(inv.branchAddress))}</div>` : ''}${filled(inv.branchPhone) ? `<div class="sub" dir="ltr">${esc(filled(inv.branchPhone))}</div>` : ''}
  <div class="no">${esc(inv.invoiceNo)}</div><div class="sub">${esc(date(inv.at))}</div>
  <div class="sub">الفرع: ${esc(inv.branch || '—')}</div>${inv.paymentMethod ? `<div class="sub">الدفع: ${esc(inv.paymentMethod)}</div>` : ''}${cashierLine(inv, design)}
  <table><thead><tr><th class="l">الصنف</th><th class="c">كمية</th><th class="c">قيمة</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="totals"><div><span>الإجمالي قبل الخصم</span><span>${money(totals.before)}</span></div><div><span>الخصم</span><span>${money(totals.discount)}</span></div>${totals.tax > 0 ? `<div><span>الضريبة</span><span>${money(totals.tax)}</span></div>` : ''}
    <div class="grand"><span>الإجمالي</span><span>${money(inv.totalMinor)}</span></div><div><span>المدفوع</span><span>${money(inv.paidMinor)}</span></div></div>
  <div class="foot">${inv.customer ? esc(inv.customer) : 'عميل نقدي'} · شكرًا لتعاملكم معنا${windowLine(inv)}</div>
  </body></html>`;
}

export type DocumentFormat = 'a4' | 'receipt';
/** Print through a hidden iframe so a blocked popup can never swallow the document. */
export function printHtml(html: string, format: DocumentFormat = 'a4') {
  const previous = document.getElementById('biggest-print-frame');
  if (previous) previous.remove();
  const frame = document.createElement('iframe');
  frame.id = 'biggest-print-frame';
  frame.setAttribute('aria-hidden', 'true');
  // The frame is the preview the phone shows, so it takes the screen width when the screen is the smaller one;
  // the printed sheet is still A4 (or 80mm) because that is what @page in the document says.
  const width = format === 'receipt' ? 'min(420px, 100vw)' : 'min(900px, 100vw)';
  const height = format === 'receipt' ? '900px' : '1000px';
  frame.style.cssText = `position:fixed;top:0;left:-10000px;border:0;width:${width};height:${height};`;
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) { frame.remove(); return false; }
  doc.open(); doc.write(html); doc.close();
  setTimeout(() => {
    try { frame.contentWindow?.focus(); frame.contentWindow?.print(); } catch { /* printing is the browser's call */ }
    setTimeout(() => frame.remove(), 60_000);
  }, 250);
  return true;
}

export function printInvoice(inv: Invoice, companyName?: string, format: DocumentFormat = 'a4', design?: ReceiptDesign) {
  return printHtml(format === 'receipt' ? invoiceReceiptHtml(inv, companyName, design) : invoiceHtml(inv, companyName, design), format);
}
