// The A4 documents the till prints besides the invoice and the transfer permit: a return slip, a purchase order and
// a report. They share one layout so the shop's paper looks like one shop's paper, and every one of them can be
// rebuilt from its own record when it has to be printed again.
window.PRINTS = (function () {
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  // The same shape the console prints: Latin digits, day first, four-digit year, twelve hours with ص/م.
  const date = (value) => {
    if (!value) return '—';
    const d = new Date(String(value));
    if (Number.isNaN(d.getTime())) return '—';
    const p = (n) => String(n).padStart(2, '0');
    const h = d.getHours();
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} · ${((h + 11) % 12) + 1}:${p(d.getMinutes())} ${h < 12 ? 'ص' : 'م'}`;
  };
  const num = (value) => Number(value || 0).toLocaleString('en-US');
  const money = (minor) => (Number(minor || 0) / 100).toFixed(2);

  // One embedded logo for every A4 sheet this file builds, the same one the invoice and the receipt print.
  const LOGO = (typeof window !== 'undefined' && window.BRAND_LOGO) || '';
  const logo = () => (LOGO ? `<img class="brand-logo" src="${LOGO}" alt="BIGGEST">` : '');
  // The logo carries the BIGGEST wordmark; the name is printed only when the sheet belongs to another company, so no
  // paper says it twice.
  const companyText = (company) => {
    const value = String(company || 'BIGGEST').trim();
    return /^biggest$/i.test(value) ? '' : value;
  };

  // The source on an order is whatever the store's utm_source said, so it arrives in English. Paper is Arabic: map the
  // ones the shop actually uses, and give anything else a plain Arabic name instead of letting the raw value print.
  const SOURCE_AR = {
    direct: 'مباشر', website: 'المتجر الإلكتروني', store: 'المتجر الإلكتروني', web: 'المتجر الإلكتروني',
    whatsapp: 'واتساب', whatsapp_business: 'واتساب', instagram: 'إنستجرام', facebook: 'فيسبوك', messenger: 'ماسنجر',
    tiktok: 'تيك توك', snapchat: 'سناب شات', google: 'جوجل', youtube: 'يوتيوب', telegram: 'تليجرام',
    branch: 'الفرع', shop: 'الفرع', pos: 'الفرع', office: 'المكتب', console: 'المكتب', phone: 'تليفون', call: 'تليفون',
    // A purchase receipt names where the goods came in from, not a campaign.
    supplier: 'مورد', warehouse: 'المخزن', purchase: 'شراء', transfer: 'تحويل', return: 'مرتجع', count: 'جرد',
  };
  function sourceLabel(source) {
    const value = String(source == null ? '' : source).trim();
    if (!value) return 'مباشر';
    const known = SOURCE_AR[value.toLowerCase()];
    if (known) return known;
    // A value already written in Arabic stays as it is; anything else gets a plain name rather than English on paper.
    return /[\u0600-\u06FF]/.test(value) ? value : 'مصدر آخر';
  }

  function docA4(options) {
    const title = options.title || 'مستند';
    const meta = options.meta || [];
    const columns = options.columns || [];
    const rows = options.rows || [];
    return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
  @page { size: A4 portrait; margin: 0 }
  * { box-sizing: border-box }
  /* The inset lives on the sheet, not on @page: a page margin is applied by the print dialog and is invisible to
     anything that renders the same HTML into a window, which is how a slip came back clipped at both edges. */
  html { background: #fff }
  body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #111; font-size: 12px; margin: 0; padding: 14mm; width: 210mm; min-height: 297mm; overflow-wrap: anywhere }
  .head { display: flex; justify-content: space-between; gap: 6mm; flex-wrap: wrap; border-bottom: 2px solid #111; padding-bottom: 8px }
  .head > div { min-width: 0 }
  .head h1 { font-size: 18px; margin: 0 0 4px }
  .brand-logo { height: 14mm; width: auto; max-width: 60mm; display: block; margin: 0 0 2mm; object-fit: contain }
  .sub { font-size: 11px; color: #444 }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 18px; margin: 12px 0 }
  .meta div { border-bottom: 1px dotted #bbb; padding: 3px 0 }
  .meta span { color: #555; font-size: 10px }
  table { width: 100%; border-collapse: collapse; margin-top: 6px }
  th, td { border: 1px solid #999; padding: 6px; font-size: 11px }
  th { background: #f0f0f0 }
  .mono { font-family: Consolas, monospace; direction: ltr; text-align: left }
  .totals { width: 42%; margin: 6px 0 0 auto; }
  .totals td { border: 1px solid #999; padding: 6px; font-size: 12px; text-align: center }
  .foot { margin-top: 16px; display: flex; justify-content: space-between; font-size: 11px; color: #333 }
</style></head><body>
  <div class="head">
    <div>${logo()}<h1>${esc(title)}</h1><div class="sub">${esc([companyText(options.company), options.subtitle].filter(Boolean).join(' · '))}</div></div>
    <div class="sub">${esc(date(new Date().toISOString()))}</div>
  </div>
  <div class="meta">${meta.map((pair) => `<div><span>${esc(pair[0])}</span><br><b${pair[2] === 'ltr' ? ' dir="ltr"' : ''}>${esc(pair[1])}</b></div>`).join('')}</div>
  <table><thead><tr>${columns.map((column) => `<th>${esc(column)}</th>`).join('')}</tr></thead>
  <tbody>${rows.length ? rows.map((row) => `<tr>${row.map((cell, index) => `<td${(options.ltrColumns || []).includes(index) ? ' class="mono"' : ''}>${esc(cell)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${columns.length || 1}">لا أسطر</td></tr>`}</tbody></table>
  ${options.totals ? `<table class="totals"><tr><td>${esc(options.totals[0])}</td><td><b>${esc(options.totals[1])}</b></td></tr></table>` : ''}
  ${options.footer ? `<div class="foot"><span>${esc(options.footer)}</span><span>${esc(companyText(options.company))}</span></div>` : ''}
</body></html>`;
  }

  function returnSlip(row, company) {
    const lines = row.return_lines || [];
    return docA4({
      title: 'إشعار مرتجع',
      company,
      subtitle: row.branches?.name || '',
      meta: [
        ['رقم المرتجع', row.document_no || '—'],
        ['الفاتورة الأصلية', row.sales?.invoice_no || '—'],
        ['التاريخ', date(row.created_at)],
        ['السبب', row.reason || '—'],
        ['الفرع', row.branches?.name || '—'],
        ['إجمالي المرتجع', money(lines.reduce((sum, line) => sum + Number(line.refund_minor || 0), 0))],
      ],
      columns: ['الصنف', 'الكود', 'المقاس', 'اللون', 'الكمية', 'قيمة المرتجع'],
      ltrColumns: [1],
      rows: lines.map((line) => [
        line.variants?.models?.name || '—', line.variants?.sku || '—', line.variants?.size || '—',
        line.variants?.color_name || '—', num(line.quantity), money(line.refund_minor),
      ]),
      footer: 'توقيع العميل ____________________        توقيع الكاشير ____________________',
    });
  }

  function purchaseOrder(row, company) {
    const lines = row.purchase_receipt_lines || [];
    return docA4({
      title: 'أمر توريد',
      company,
      subtitle: row.supplier_name || '',
      meta: [
        ['رقم التوريد', row.document_no || '—'],
        ['المورد', row.supplier_name || '—'],
        ['التاريخ', date(row.occurred_at)],
        ['المصدر', sourceLabel(row.source)],
        ['المستلم', row.cashier_name || '—'],
        ['الإجمالي', money(row.total_cost_minor)],
      ],
      columns: ['الكود', 'الكمية', 'تكلفة الوحدة', 'الإجمالي'],
      ltrColumns: [0],
      rows: lines.map((line) => [line.sku || '—', num(line.quantity), money(line.unit_cost_minor), money(Number(line.quantity || 0) * Number(line.unit_cost_minor || 0))]),
      footer: 'توقيع المورد ____________________        توقيع المستلم ____________________',
    });
  }

  /** A report is printed from the numbers on the screen, so a reprint shows the same numbers it was printed with. */
  function report(summary, company) {
    const rows = (summary && summary.rows) || [];
    return docA4({
      title: (summary && summary.title) || 'تقرير',
      company,
      subtitle: (summary && summary.subtitle) || '',
      meta: (summary && summary.meta) || [],
      columns: (summary && summary.columns) || ['البند', 'القيمة'],
      rows,
      footer: 'طُبع من برنامج الفرع',
    });
  }

  /**
   * The A4 order sheet the warehouse works from. Same fields, same columns and same order as the sheet the web admin
   * prints, so both ends of the shop hand out one paper: brand, order meta, customer block, lines with a tick box,
   * total, then the signatures.
   */
  function orderSheet(order, company) {
    const customer = (order && order.customers) || {};
    const lines = (order && order.online_order_lines) || [];
    const orderState = { pending: 'في انتظار التأكيد', confirmed: 'مؤكد', preparing: 'قيد التجهيز', shipped: 'تم الشحن', fulfilled: 'تم التسليم', cancelled: 'ملغي' };
    const payState = { unpaid: 'غير مدفوع', awaiting_verification: 'في انتظار التحقق', paid: 'مدفوع', failed: 'فشل', refunded: 'مسترد' };
    const rows = lines.map((line) => {
      const variant = (line && line.variants) || {};
      return [
        '☐',
        (variant.models && variant.models.name) || '—',
        variant.sku || '—',
        [variant.size, variant.color_name].filter(Boolean).join(' · ') || '—',
        num(line.quantity),
        money(line.unit_price_minor),
        money(Number(line.unit_price_minor || 0) * Number(line.quantity || 0)),
      ];
    });
    return docA4({
      title: 'ورقة تجهيز وشحن الطلب',
      company: company || 'BIGGEST',
      subtitle: 'ملابس رجالي — مقاسات كبيرة',
      meta: [
        ['رقم الطلب', (order && order.order_no) || '—'],
        ['تاريخ الطلب', date(order && order.created_at)],
        ['حالة الطلب', orderState[order && order.status] || (order && order.status) || '—'],
        ['حالة الدفع', payState[order && order.payment_status] || (order && order.payment_status) || '—'],
        ['الاسم', customer.name || '—'],
        ['الهاتف', customer.phone_normalized || customer.phone_last4 || '—', 'ltr'],
        ['المحافظة', customer.governorate || '—'],
        ['العنوان', customer.address || '—'],
      ],
      columns: ['تم', 'الصنف', 'الكود', 'المقاس / اللون', 'الكمية', 'السعر', 'الإجمالي'],
      rows,
      ltrColumns: [2],
      totals: ['الإجمالي', money(order && order.total_minor)],
      footer: `المصدر: ${sourceLabel(order && order.source)} · توقيع من جهّز الطلب ............ · توقيع المندوب ............`,
    });
  }

  return { docA4, returnSlip, purchaseOrder, report, orderSheet };
})();
