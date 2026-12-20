/* The same invoice papers the website prints: A4 for the customer file and the 80mm receipt.
   One source for both so the till and the website can never disagree about what a document says. */
window.INVOICE = (function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (minor) => {
    const value = Number(minor || 0) / 100;
    const text = value.toLocaleString('en-US', { minimumFractionDigits: value % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
    return `<span class="money" dir="rtl">${text} ج.م</span>`;
  };
  // The same date the roll and the till's other papers print: Latin digits, day first, twelve hours with ص/م. The long
  // ar-EG form gave Arabic-Indic digits («١٨ ديسمبر ٢٠٢٦ في ٧:٤٢ م») on the A4 sheet beside a receipt reading
  // «18/12/2026 · 7:42 م» — two clocks and two numeral systems on one sale.
  const date = (v) => {
    const d = new Date(String(v || ''));
    if (!v || Number.isNaN(d.getTime())) return '—';
    const p = (n) => String(n).padStart(2, '0');
    const h = d.getHours();
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} · ${((h + 11) % 12) + 1}:${p(d.getMinutes())} ${h < 12 ? 'ص' : 'م'}`;
  };

  // The one logo the shop already prints on the receipt, embedded as a data URI: the paper is written to a temporary
  // folder with no assets beside it, so a file path would come out blank on a real printout and in a print-to-PDF.
  const LOGO = (typeof window !== 'undefined' && window.BRAND_LOGO) || '';
  const logo = () => (LOGO ? `<img class="brand-logo" src="${LOGO}" alt="BIGGEST">` : '');
  // The logo carries the BIGGEST wordmark, so the name is only printed again when the paper belongs to another company.
  const name = (companyName) => {
    const value = String(companyName || 'BIGGEST').trim();
    return /^biggest$/i.test(value) ? '' : `<h1>${esc(value)}</h1>`;
  };

  /**
   * An offer in this system is a price change, not a discount column: the product's price moved down and the price it
   * used to be is kept beside it as the compare-at price. So the offer per unit is compare-at minus the list price the
   * line was sold at, and the cashier's own discount is separate, already taken off the charged price.
   */
  const compareAt = (line) => {
    const before = Number(line.compareAtMinor ?? line.compare_at_minor ?? 0);
    const list = Number(line.listPriceMinor ?? line.list_price_minor ?? 0);
    return before > list ? before : 0;
  };
  const listOf = (line) => Number(line.listPriceMinor ?? line.list_price_minor ?? line.unitPriceMinor ?? line.unit_price_minor ?? 0);
  const chargedOf = (line) => Number(line.unitPriceMinor ?? line.unit_price_minor ?? 0);
  /** What the pieces cost before any discount at all: the compare-at price where the line carries one, else the list. */
  const beforeUnit = (line) => compareAt(line) || listOf(line);
  const totalsOf = (lines) => lines.reduce((sum, line) => {
    const quantity = Number(line.quantity || 0);
    return {
      before: sum.before + beforeUnit(line) * quantity,
      charged: sum.charged + chargedOf(line) * quantity,
    };
  }, { before: 0, charged: 0 });

  function html(inv, companyName) {
    // A line on offer shows the price before the offer struck through, above the price it was sold at.
    const priceCell = (l) => (compareAt(l) > 0
      ? `<td class="c"><s class="was">${money(compareAt(l))}</s><br><b>${money(l.unitPriceMinor)}</b></td>`
      : `<td class="c">${money(l.unitPriceMinor)}</td>`);
    const rows = inv.lines.map((l, i) => `<tr><td class="c">${i + 1}</td><td class="mono">${esc(l.sku || '—')}</td><td>${esc(l.name || '—')}</td><td class="c">${esc(l.size || '—')}</td><td class="c">${esc(l.color || '—')}</td><td class="c">${Number(l.quantity || 0)}</td>${priceCell(l)}<td class="c b">${money(Number(l.unitPriceMinor || 0) * Number(l.quantity || 0))}</td></tr>`).join('');
    // One discount on the paper, as the shop keeps one: what the pieces cost before it, the discount itself - the
    // offer and the cashier's own both inside it - and then the total.
    // Same rule as the console: the block must add up on its own. The old line subtracted only the offer, so a sale with
    // a cashier's discount printed a discount short by exactly that discount.
    const sums = totalsOf(inv.lines);
    const before = Math.max(sums.before, Number(inv.totalMinor || 0));
    const oneDiscount = Math.max(0, before - Number(inv.totalMinor || 0));
    return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(inv.invoiceNo)}</title><style>
  @page { size: A4 portrait; margin: 16mm 14mm; } * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #111; margin: 0; padding: 2mm 2mm 0; font-size: 12px; line-height: 1.5; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #111; padding-bottom: 8px; }
  .head h1 { font-size: 18px; margin: 0 0 4px; } .sub { font-size: 11px; color: #444; }
  .brand-logo { height: 14mm; width: auto; max-width: 60mm; display: block; margin: 0 0 2mm; object-fit: contain; }
  .no { text-align: left; min-width: 190px; white-space: nowrap; } .no b { display: block; font-size: 20px; font-family: Consolas, monospace; direction: ltr; }
  .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 12px 0; }
  .party { border: 1px solid #bbb; border-radius: 6px; padding: 10px 12px; min-height: 58px; } .party span { display: block; font-size: 10px; color: #555; } .party b { font-size: 14px; }
  table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #999; padding: 5px 6px; font-size: 11px; } th { background: #f0f0f0; }
  .c { text-align: center; } .b { font-weight: 700; }
  .money { white-space: nowrap; unicode-bidi: isolate; } .mono { font-family: Consolas, monospace; direction: ltr; unicode-bidi: isolate; }
  .was { color: #777; font-size: 9px; }
  td.c { white-space: nowrap; }
  .totals { margin-top: 14px; margin-right: auto; margin-left: 0; width: 340px; border: 1px solid #ccc; border-radius: 6px; padding: 8px 12px; background: #fcfcfc; break-inside: avoid; page-break-inside: avoid; } .totals div { display: flex; justify-content: space-between; gap: 16px; padding: 6px 0; white-space: nowrap; }
  .totals div + div { border-top: 1px dashed #ddd; }
  .totals .grand { border-top: 2px solid #111; border-bottom: 2px solid #111; font-size: 14px; font-weight: 700; padding: 8px 0; }
  .foot { margin-top: 16px; font-size: 10px; color: #444; }
  </style></head><body>
  <div class="head"><div>${logo()}${name(companyName)}<div class="sub">فاتورة مبيعات</div></div>
    <div class="no"><span class="sub">رقم الفاتورة</span><b>${esc(inv.invoiceNo)}</b><span class="sub">${esc(date(inv.at))}</span></div></div>
  <div class="parties"><div class="party"><span>الفرع</span><b>${esc(inv.branch || '—')}</b>${inv.cashier ? `<span>الكاشير: ${esc(inv.cashier)}</span>` : ''}</div>
    <div class="party"><span>العميل</span><b>${esc(inv.customer || 'عميل نقدي')}</b>${inv.phoneLast4 ? `<span>هاتف ينتهي بـ ${esc(inv.phoneLast4)}</span>` : ''}</div></div>
  <table><thead><tr><th class="c">#</th><th class="c">الكود</th><th>الصنف</th><th class="c">المقاس</th><th class="c">اللون</th><th class="c">الكمية</th><th class="c">السعر</th><th class="c">الإجمالي</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="8" class="c">لا توجد أصناف</td></tr>'}</tbody></table>
  <div class="totals"><div><span>قبل الخصم</span><span>${money(before)}</span></div>
    <div><span>الخصم</span><span>${money(oneDiscount)}</span></div>
    <div class="grand"><span>الإجمالي</span><span>${money(inv.totalMinor)}</span></div>
    <div><span>المدفوع</span><span>${money(inv.paidMinor)}</span></div></div>
  <div class="foot">الفاتورة مرحّلة ولا تُعدَّل؛ أي تصحيح يتم بمرتجع مرتبط بهذه الفاتورة.${windowLine(inv)}</div>
  </body></html>`;
  }

  // The return window the office set, from the same setting the screen and the roll read, on the last line of the footer.
  function windowLine(inv) {
    const days = Number(inv && inv.returnWindowDays);
    return Number.isFinite(days) && days >= 0 ? '<br>الاستبدال والاسترجاع خلال ' + days + ' يومًا من الاستلام بالفاتورة' : '';
  }

  function receiptHtml(inv, companyName) {
    // On the roll an offer is a plain line under the name, not struck text: 9px struck type is unreadable on thermal.
    const rows = inv.lines.map((l) => `<tr><td class="l"><span class="mono">${esc(l.sku || '')}</span><br><span class="sm">${esc(l.name || '')}${l.size ? ` · مقاس <span dir="ltr">${esc(l.size)}</span>` : ''}${l.color ? ' · ' + esc(l.color) : ''}</span>${compareAt(l) > 0 ? `<br><span class="sm">قبل العرض ${money(compareAt(l))}</span>` : ''}</td><td class="c">${Number(l.quantity || 0)}</td><td class="c">${money(Number(l.unitPriceMinor || 0) * Number(l.quantity || 0))}${Number(l.discountMinor || 0) > 0 ? `<br><span class="sm">خصم ${money(l.discountMinor)}</span>` : ''}</td></tr>`).join('');
    const sums = totalsOf(inv.lines);
    const before = Math.max(sums.before, Number(inv.totalMinor || 0));
    const oneDiscount = Math.max(0, before - Number(inv.totalMinor || 0));
    return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(inv.invoiceNo)}</title><style>
  @page { size: 80mm auto; margin: 3mm; } * { box-sizing: border-box; }
  body { width: 74mm; margin: 0; font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #000; font-size: 11px; }
  h1 { font-size: 14px; margin: 0; text-align: center; } .sub { text-align: center; font-size: 10px; color: #333; }
  .brand-logo { height: 12mm; width: auto; max-width: 46mm; display: block; margin: 0 auto 2mm; object-fit: contain; }
  .no { text-align: center; font-family: Consolas, monospace; font-weight: 700; font-size: 14px; margin: 4px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; } td { padding: 3px 0; border-bottom: 1px dashed #999; vertical-align: top; font-size: 10px; }
  .l { text-align: right; } .c { text-align: center; white-space: nowrap; } .sm { color: #333; }
  .mono { font-family: Consolas, monospace; direction: ltr; display: inline-block; }
  .tot { display: flex; justify-content: space-between; font-size: 13px; font-weight: 700; margin-top: 8px; border-top: 1px solid #000; padding-top: 6px; }
  .foot { text-align: center; font-size: 10px; margin-top: 8px; }
  </style></head><body>
  ${logo()}${name(companyName)}<div class="sub">فاتورة بيع</div>
  <div class="no">${esc(inv.invoiceNo)}</div><div class="sub">${esc(date(inv.at))}</div>
  <div class="sub">${esc(inv.branch || '')}</div>${inv.cashier ? `<div class="sub">الكاشير: ${esc(inv.cashier)}</div>` : ''}
  <table>${rows}</table>
  ${oneDiscount > 0 ? `<div class="sub">قبل الخصم: ${money(before)} · الخصم: ${money(oneDiscount)}</div>` : ''}
  <div class="tot"><span>الإجمالي</span><span>${money(inv.totalMinor)}</span></div>
  <div class="foot">${inv.customer ? esc(inv.customer) : 'عميل نقدي'} · شكرًا لتعاملكم معنا${windowLine(inv)}</div>
  </body></html>`;
  }

  return { html, receiptHtml };
})();
