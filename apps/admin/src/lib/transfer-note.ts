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
  tfoot td { font-weight: 700; background: #f7f7f7; }
  .signs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 22px; }
  .sign { border-top: 1px solid #111; padding-top: 6px; font-size: 11px; }
  .sign span { color: #555; }
  .foot { margin-top: 14px; font-size: 10px; color: #444; display: flex; justify-content: space-between; }
  .note { margin-top: 10px; font-size: 11px; }
</style></head><body>
  <div class="head">
    <div><h1>${esc(companyName)}</h1><div class="sub">إذن تحويل بين المواقع — يُرافق البضاعة ويُوقَّع عند الاستلام</div></div>
    <div class="no"><span class="sub" style="white-space:nowrap">رقم التحويل</span><b>${esc(note.documentNo)}</b><span class="sub">${esc(date(note.createdAt))}</span></div>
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

export function printTransferNote(note: TransferNote, companyName?: string) {
  const frame = window.open('', '_blank', 'width=900,height=1000');
  if (!frame) return false;
  frame.document.write(transferNoteHtml(note, companyName));
  frame.document.close();
  frame.focus();
  setTimeout(() => { frame.print(); }, 250);
  return true;
}
