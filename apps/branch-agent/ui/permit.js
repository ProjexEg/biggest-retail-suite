/* The transfer permit (إذن تحويل) on A4 — the paper that travels with the goods, so the receiving
   branch can tick each line against what actually arrived. Same typography as the invoice. */
window.PERMIT = (function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Same date as the invoice and the roll: Latin digits, day first, twelve hours with ص/م (see invoice.js).
  const date = (v) => {
    const d = new Date(String(v || ''));
    if (!v || Number.isNaN(d.getTime())) return '—';
    const p = (n) => String(n).padStart(2, '0');
    const h = d.getHours();
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} · ${((h + 11) % 12) + 1}:${p(d.getMinutes())} ${h < 12 ? 'ص' : 'م'}`;
  };
  const num = (v) => Number(v || 0).toLocaleString('en-US');
  // Same embedded logo as the invoice, so every A4 sheet from the till is one shop's paper.
  const LOGO = (typeof window !== 'undefined' && window.BRAND_LOGO) || '';
  const logo = () => (LOGO ? `<img class="brand-logo" src="${LOGO}" alt="BIGGEST">` : '');
  // The logo carries the wordmark; a name is printed only when the sheet belongs to another company.
  const name = (companyName) => {
    const value = String(companyName || 'BIGGEST').trim();
    return /^biggest$/i.test(value) ? '' : `<h1>${esc(value)}</h1>`;
  };
  const STATUS = { draft: 'مسودة', approved: 'معتمد', preparing: 'قيد التجهيز', in_transit: 'في الطريق', partially_received: 'استلام جزئي', completed: 'مكتمل', cancelled: 'ملغي', refused: 'مرفوض' };

  function html(transfer, companyName) {
    const lines = transfer.transfer_lines || [];
    const rows = lines.map((line, index) => `<tr>
      <td class="c">${index + 1}</td>
      <td class="mono">${esc(line.variants?.sku || '—')}</td>
      <td>${esc(line.variants?.models?.name || '—')}</td>
      <td class="c">${esc(line.variants?.size || '—')}</td>
      <td class="c">${esc(line.variants?.color_name || '—')}</td>
      <td class="c b">${num(line.quantity_sent)}</td>
      <td class="c">${num(line.quantity_received)}</td>
      <td class="c"></td>
    </tr>`).join('');
    const pieces = lines.reduce((sum, line) => sum + Number(line.quantity_sent || 0), 0);
    return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(transfer.document_no || '')}</title><style>
  @page { size: A4 portrait; margin: 16mm 14mm; } * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #111; margin: 0; padding: 2mm 2mm 0; font-size: 12px; line-height: 1.5; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #111; padding-bottom: 8px; }
  .head h1 { font-size: 18px; margin: 0 0 4px; } .sub { font-size: 11px; color: #444; }
  .brand-logo { height: 14mm; width: auto; max-width: 60mm; display: block; margin: 0 0 2mm; object-fit: contain; }
  .no { text-align: left; min-width: 190px; white-space: nowrap; } .no b { display: block; font-size: 20px; font-family: Consolas, monospace; direction: ltr; }
  .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 12px 0; }
  .party { border: 1px solid #bbb; border-radius: 6px; padding: 10px 12px; min-height: 58px; } .party span { display: block; font-size: 10px; color: #555; } .party b { font-size: 14px; }
  table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #999; padding: 6px; font-size: 11px; } th { background: #f0f0f0; }
  .c { text-align: center; } .b { font-weight: 700; } .mono { font-family: Consolas, monospace; direction: ltr; }
  .sign { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 34px; }
  .sign div { border-top: 1px solid #111; padding-top: 6px; font-size: 11px; color: #333; text-align: center; }
  .foot { margin-top: 16px; font-size: 10px; color: #444; }
  </style></head><body>
  <div class="head"><div>${logo()}${name(companyName)}<div class="sub">إذن تحويل مخزون بين المخازن</div></div>
    <div class="no"><span class="sub">رقم الإذن</span><b>${esc(transfer.document_no || '—')}</b><span class="sub">${esc(date(transfer.created_at))}</span></div></div>
  <div class="parties">
    <div class="party"><span>من</span><b>${esc(transfer.from?.name || '—')}</b></div>
    <div class="party"><span>إلى</span><b>${esc(transfer.to?.name || '—')}</b></div>
  </div>
  <table><thead><tr><th>#</th><th>الكود</th><th>الصنف</th><th>المقاس</th><th>اللون</th><th>المرسل</th><th>المستلم</th><th>ملاحظة الاستلام</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="8" class="c">لا أسطر</td></tr>'}</tbody></table>
  <div class="foot">إجمالي القطع المرسلة: <b>${num(pieces)}</b> · عدد الأسطر: ${num(lines.length)} · الحالة: ${esc(STATUS[transfer.status] || transfer.status || '—')}</div>
  <div class="sign"><div>توقيع المسلِّم</div><div>توقيع المستلم</div></div>
  </body></html>`;
  }
  return { html };
})();
