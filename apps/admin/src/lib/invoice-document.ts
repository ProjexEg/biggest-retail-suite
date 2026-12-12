/**
 * Invoice in the two papers the shops actually use: A4 for the customer file and the 80mm receipt
 * the POS already prints. Same numbers, same order, one source so they can never disagree.
 */
export type InvoiceLine = { name?: string | null; sku?: string | null; size?: string | null; color?: string | null; quantity?: number | null; unitPriceMinor?: number | null; discountMinor?: number | null };
export type Invoice = {
  invoiceNo: string; at?: string | null; branch?: string | null; customer?: string | null; phoneLast4?: string | null;
  subtotalMinor: number; discountMinor: number; taxMinor?: number; totalMinor: number; paidMinor: number; lines: InvoiceLine[];
};

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const money = (minor: unknown) => `${new Intl.NumberFormat('ar-EG', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Math.round(Number(minor || 0)) / 100)} ج.م`;
const date = (v: unknown) => v ? new Intl.DateTimeFormat('ar-EG', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(String(v))) : '—';

export function invoiceHtml(inv: Invoice, companyName = 'BIGGEST'): string {
  const rows = inv.lines.map((l, i) => `<tr><td class="c">${i + 1}</td><td class="mono">${esc(l.sku || '—')}</td><td>${esc(l.name || '—')}</td><td class="c">${esc(l.size || '—')}</td><td class="c">${esc(l.color || '—')}</td><td class="c">${Number(l.quantity || 0)}</td><td class="c">${money(l.unitPriceMinor)}</td><td class="c b">${money(Number(l.unitPriceMinor || 0) * Number(l.quantity || 0) - Number(l.discountMinor || 0))}</td></tr>`).join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(inv.invoiceNo)}</title><style>
  @page { size: A4 portrait; margin: 12mm; } * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #111; margin: 0; font-size: 12px; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #111; padding-bottom: 8px; }
  .head h1 { font-size: 18px; margin: 0 0 4px; } .sub { font-size: 11px; color: #444; }
  .no { text-align: left; min-width: 190px; white-space: nowrap; } .no b { display: block; font-size: 20px; font-family: Consolas, monospace; direction: ltr; }
  .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 12px 0; }
  .party { border: 1px solid #bbb; border-radius: 6px; padding: 8px 10px; } .party span { display: block; font-size: 10px; color: #555; } .party b { font-size: 14px; }
  table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #999; padding: 5px 6px; font-size: 11px; } th { background: #f0f0f0; }
  .c { text-align: center; } .b { font-weight: 700; } .mono { font-family: Consolas, monospace; direction: ltr; }
  td.c { white-space: nowrap; }
  .totals { margin-top: 10px; margin-inline-start: auto; width: 330px; } .totals div { display: flex; justify-content: space-between; gap: 12px; padding: 3px 0; border-bottom: 1px dashed #bbb; white-space: nowrap; }
  .totals .grand { border-bottom: 2px solid #111; font-size: 14px; font-weight: 700; }
  .foot { margin-top: 16px; font-size: 10px; color: #444; }
  </style></head><body>
  <div class="head"><div><h1>${esc(companyName)}</h1><div class="sub">فاتورة مبيعات</div></div>
    <div class="no"><span class="sub">رقم الفاتورة</span><b>${esc(inv.invoiceNo)}</b><span class="sub">${esc(date(inv.at))}</span></div></div>
  <div class="parties"><div class="party"><span>الفرع</span><b>${esc(inv.branch || '—')}</b></div>
    <div class="party"><span>العميل</span><b>${esc(inv.customer || 'عميل نقدي')}</b>${inv.phoneLast4 ? `<span>هاتف ينتهي بـ ${esc(inv.phoneLast4)}</span>` : ''}</div></div>
  <table><thead><tr><th class="c">#</th><th class="c">الكود</th><th>الصنف</th><th class="c">المقاس</th><th class="c">اللون</th><th class="c">الكمية</th><th class="c">السعر</th><th class="c">الإجمالي</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="8" class="c">لا توجد أصناف</td></tr>'}</tbody></table>
  <div class="totals"><div><span>الإجمالي قبل الخصم</span><span>${money(inv.subtotalMinor)}</span></div>
    <div><span>الخصم</span><span>${money(inv.discountMinor)}</span></div>
    ${inv.taxMinor ? `<div><span>الضريبة</span><span>${money(inv.taxMinor)}</span></div>` : ''}
    <div class="grand"><span>الإجمالي</span><span>${money(inv.totalMinor)}</span></div>
    <div><span>المدفوع</span><span>${money(inv.paidMinor)}</span></div></div>
  <div class="foot">الفاتورة مرحّلة ولا تُعدَّل؛ أي تصحيح يتم بمرتجع مرتبط بهذه الفاتورة.</div>
  </body></html>`;
}

export function invoiceReceiptHtml(inv: Invoice, companyName = 'BIGGEST'): string {
  const rows = inv.lines.map((l) => `<tr><td class="l"><span class="mono">${esc(l.sku || '')}</span><br><span class="sm">${esc(l.name || '')}${l.size ? ' · ' + esc(l.size) : ''}</span></td><td class="c">${Number(l.quantity || 0)}</td><td class="c">${money(Number(l.unitPriceMinor || 0) * Number(l.quantity || 0) - Number(l.discountMinor || 0))}</td></tr>`).join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(inv.invoiceNo)}</title><style>
  @page { size: 80mm auto; margin: 3mm; } * { box-sizing: border-box; }
  body { width: 74mm; margin: 0; font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #000; font-size: 11px; }
  h1 { font-size: 14px; margin: 0; text-align: center; } .sub { text-align: center; font-size: 10px; color: #333; }
  .no { text-align: center; font-family: Consolas, monospace; font-weight: 700; font-size: 14px; margin: 4px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 4px; } th, td { border-bottom: 1px dashed #999; padding: 3px 2px; font-size: 10px; vertical-align: top; } th { border-bottom: 1px solid #000; }
  .c { text-align: center; white-space: nowrap; } .l { text-align: right; } .b { font-weight: 700; } .mono { font-family: Consolas, monospace; direction: ltr; display: inline-block; } .sm { font-size: 9px; color: #333; }
  .totals { margin-top: 6px; font-size: 11px; } .totals div { display: flex; justify-content: space-between; } .grand { font-weight: 700; font-size: 13px; border-top: 1px solid #000; margin-top: 3px; padding-top: 3px; }
  .foot { margin-top: 8px; text-align: center; font-size: 9px; color: #333; }
  </style></head><body>
  <h1>${esc(companyName)}</h1><div class="sub">${esc(inv.branch || '')}</div>
  <div class="no">${esc(inv.invoiceNo)}</div><div class="sub">${esc(date(inv.at))}</div>
  <table><thead><tr><th class="l">الصنف</th><th class="c">كمية</th><th class="c">قيمة</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="totals"><div><span>الإجمالي قبل الخصم</span><span>${money(inv.subtotalMinor)}</span></div><div><span>الخصم</span><span>${money(inv.discountMinor)}</span></div>
    <div class="grand"><span>الإجمالي</span><span>${money(inv.totalMinor)}</span></div><div><span>المدفوع</span><span>${money(inv.paidMinor)}</span></div></div>
  <div class="foot">${inv.customer ? esc(inv.customer) : 'عميل نقدي'} · شكرًا لتعاملكم معنا</div>
  </body></html>`;
}

export type DocumentFormat = 'a4' | 'receipt';
export function printInvoice(inv: Invoice, companyName?: string, format: DocumentFormat = 'a4') {
  const frame = window.open('', '_blank', format === 'receipt' ? 'width=420,height=900' : 'width=900,height=1000');
  if (!frame) return false;
  frame.document.write(format === 'receipt' ? invoiceReceiptHtml(inv, companyName) : invoiceHtml(inv, companyName));
  frame.document.close(); frame.focus();
  setTimeout(() => frame.print(), 250);
  return true;
}
