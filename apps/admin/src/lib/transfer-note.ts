/**
 * Transfer note (إذن تحويل) printed by the sending branch and signed by the receiving branch.
 * Same visual language as the receipt: monochrome, Arabic first, the transfer number big enough
 * to match the paper against the screen when the goods arrive.
 */
export type TransferNoteLine = { sku?: string | null; name?: string | null; size?: string | null; color?: string | null; sent?: number | null; received?: number | null };
export type TransferNote = {
  documentNo: string;
  createdAt?: string | null;
  from?: string | null;
  to?: string | null;
  status?: string | null;
  note?: string | null;
  lines: TransferNoteLine[];
};

export const TRANSFER_STATUS_AR: Record<string, string> = {
  draft: 'مسودة', approved: 'معتمد', preparing: 'قيد التجهيز', in_transit: 'قيد التوصيل',
  partially_received: 'استلام جزئي', completed: 'مستلم', cancelled: 'مرفوض',
};
const statusAr = (v?: string | null) => TRANSFER_STATUS_AR[String(v || '')] || String(v || '—');

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const num = (v: unknown) => new Intl.NumberFormat('ar-EG').format(Number(v || 0));
const date = (v: unknown) => v ? new Intl.DateTimeFormat('ar-EG', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(String(v))) : '—';

export function transferNoteHtml(note: TransferNote, companyName = 'إذن تحويل مخزني'): string {
  const totalSent = note.lines.reduce((sum, line) => sum + Number(line.sent || 0), 0);
  const rows = note.lines.map((line, index) => `<tr>
      <td class="c">${num(index + 1)}</td>
      <td class="c mono">${esc(line.sku || '—')}</td>
      <td>${esc(line.name || '—')}</td>
      <td class="c">${esc(line.size || '—')}</td>
      <td class="c">${esc(line.color || '—')}</td>
      <td class="c b">${num(line.sent)}</td>
      <td class="c">${line.received == null ? '' : num(line.received)}</td>
      <td class="check"></td>
    </tr>`).join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(note.documentNo)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #111; margin: 0; font-size: 12px; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 8px; }
  .head h1 { font-size: 18px; margin: 0 0 4px; }
  .head .sub { font-size: 11px; color: #444; }
  .no { text-align: left; min-width: 190px; white-space: nowrap; }
  .no b { font-size: 20px; letter-spacing: .5px; direction: ltr; display: block; font-family: Consolas, monospace; }
  .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 12px 0; }
  .party { border: 1px solid #bbb; border-radius: 6px; padding: 8px 10px; }
  .party span { display: block; font-size: 10px; color: #555; margin-bottom: 2px; }
  .party b { font-size: 14px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #999; padding: 5px 6px; font-size: 11px; }
  th { background: #f0f0f0; }
  .c { text-align: center; } .b { font-weight: 700; } .mono { font-family: Consolas, monospace; direction: ltr; }
  .check { width: 40px; }
  .status { display: inline-block; margin-top: 4px; border: 1px solid #111; border-radius: 4px; padding: 1px 6px; font-size: 11px; font-weight: 700; }
  tfoot td { font-weight: 700; background: #f7f7f7; }
  .signs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 22px; }
  .sign { border-top: 1px solid #111; padding-top: 6px; font-size: 11px; }
  .sign span { color: #555; }
  .foot { margin-top: 14px; font-size: 10px; color: #444; display: flex; justify-content: space-between; }
  .note { margin-top: 10px; font-size: 11px; }
</style></head><body>
  <div class="head">
    <div><h1>${esc(companyName)}</h1><div class="sub">إذن تحويل بين المواقع — يُرافق البضاعة ويُوقَّع عند الاستلام</div></div>
    <div class="no"><span class="sub" style="white-space:nowrap">رقم التحويل</span><b>${esc(note.documentNo)}</b><span class="sub">${esc(date(note.createdAt))}</span><span class="status">الحالة: ${esc(statusAr(note.status))}</span></div>
  </div>
  <div class="parties">
    <div class="party"><span>من (الموقع المرسل)</span><b>${esc(note.from || '—')}</b></div>
    <div class="party"><span>إلى (الموقع المستلم)</span><b>${esc(note.to || '—')}</b></div>
  </div>
  <table>
    <thead><tr><th class="c">#</th><th class="c">الكود</th><th>الصنف</th><th class="c">المقاس</th><th class="c">اللون</th><th class="c">الكمية المرسلة</th><th class="c">المستلمة</th><th class="c">✓</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="8" class="c">لا توجد أصناف</td></tr>'}</tbody>
    <tfoot><tr><td colspan="5">الإجمالي</td><td class="c">${num(totalSent)}</td><td class="c"></td><td></td></tr></tfoot>
  </table>
  ${note.note ? `<div class="note"><b>ملاحظات:</b> ${esc(note.note)}</div>` : ''}
  <div class="signs">
    <div class="sign">توقيع أمين المخزن المُسلِّم<br><span>&nbsp;</span></div>
    <div class="sign">توقيع مندوب النقل<br><span>&nbsp;</span></div>
    <div class="sign">توقيع المستلم (الفرع)<br><span>الاسم: ..............................</span></div>
  </div>
  <div class="foot"><span>الكمية المستلمة تُكتب بخط اليد عند الفحص، وتُسجَّل على النظام بنفس رقم التحويل.</span><span>${esc(note.documentNo)}</span></div>
</body></html>`;
}

/** The same note as the small receipt paper the branches already print on (80mm). */
export function transferNoteReceiptHtml(note: TransferNote, companyName = 'إذن تحويل مخزني'): string {
  const totalSent = note.lines.reduce((sum, line) => sum + Number(line.sent || 0), 0);
  const rows = note.lines.map((line) => `<tr>
      <td class="l"><span class="mono">${esc(line.sku || '—')}</span><br><span class="sm">${esc(line.name || '')}${line.size ? ' · ' + esc(line.size) : ''}${line.color ? ' · ' + esc(line.color) : ''}</span></td>
      <td class="c b">${num(line.sent)}</td>
      <td class="c">${line.received == null ? '____' : num(line.received)}</td>
    </tr>`).join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(note.documentNo)}</title>
<style>
  @page { size: 80mm auto; margin: 3mm; }
  * { box-sizing: border-box; }
  body { width: 74mm; margin: 0; font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #000; font-size: 11px; }
  h1 { font-size: 14px; margin: 0 0 2px; text-align: center; }
  .sub { text-align: center; font-size: 10px; color: #333; }
  .no { text-align: center; font-family: Consolas, monospace; font-size: 15px; font-weight: 700; margin: 6px 0 2px; }
  .status { text-align: center; font-size: 11px; font-weight: 700; border: 1px solid #000; border-radius: 4px; padding: 1px 6px; display: inline-block; margin: 4px auto 0; }
  .center { text-align: center; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th, td { border-bottom: 1px dashed #999; padding: 3px 2px; font-size: 10px; vertical-align: top; }
  th { border-bottom: 1px solid #000; }
  .c { text-align: center; } .l { text-align: right; } .b { font-weight: 700; }
  .mono { font-family: Consolas, monospace; direction: ltr; display: inline-block; }
  .sm { font-size: 9px; color: #333; }
  .parties { margin-top: 6px; font-size: 10px; }
  .parties div { display: flex; justify-content: space-between; gap: 6px; }
  .sign { margin-top: 12px; font-size: 10px; }
  .sign div { border-top: 1px solid #000; padding-top: 3px; margin-top: 12px; }
  .foot { margin-top: 8px; font-size: 9px; text-align: center; color: #333; }
</style></head><body>
  <h1>${esc(companyName)}</h1>
  <div class="sub">إذن تحويل — يُرافق البضاعة ويُوقَّع عند الاستلام</div>
  <div class="no">${esc(note.documentNo)}</div>
  <div class="center"><span class="status">${esc(statusAr(note.status))}</span></div>
  <div class="parties">
    <div><span>من:</span><b>${esc(note.from || '—')}</b></div>
    <div><span>إلى:</span><b>${esc(note.to || '—')}</b></div>
    <div><span>التاريخ:</span><span>${esc(date(note.createdAt))}</span></div>
  </div>
  <table><thead><tr><th class="l">الصنف</th><th class="c">مرسل</th><th class="c">مستلم</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="3" class="c">لا توجد أصناف</td></tr>'}</tbody>
  <tfoot><tr><td class="l b">الإجمالي</td><td class="c b">${num(totalSent)}</td><td class="c"></td></tr></tfoot></table>
  ${note.note ? `<div class="parties"><div><span>ملاحظات:</span><span>${esc(note.note)}</span></div></div>` : ''}
  <div class="sign"><div>توقيع المُسلِّم</div><div>توقيع المستلم (الفرع)</div></div>
  <div class="foot">الكمية المستلمة تُكتب عند الفحص وتُسجَّل بنفس رقم التحويل</div>
</body></html>`;
}

export type TransferNoteFormat = 'a4' | 'receipt';

export function printTransferNote(note: TransferNote, companyName?: string, format: TransferNoteFormat = 'a4') {
  const frame = window.open('', '_blank', format === 'receipt' ? 'width=420,height=900' : 'width=900,height=1000');
  if (!frame) return false;
  frame.document.write(format === 'receipt' ? transferNoteReceiptHtml(note, companyName) : transferNoteHtml(note, companyName));
  frame.document.close();
  frame.focus();
  setTimeout(() => { frame.print(); }, 250);
  return true;
}
