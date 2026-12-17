'use client';

// One pattern for everything that comes out of a printer: log the print, then print. A screen that prints anything -
// invoice, receipt, label, order sheet, purchase order, return slip, transfer, report - calls this instead of
// window.print() directly, so every copy is recorded with who, when and what, and a reprint is the same document with
// the same number rather than a new one.

export type PrintKind = 'invoice' | 'receipt' | 'label' | 'order_sheet' | 'purchase_order' | 'return_slip' | 'transfer' | 'report' | 'other';

export type PrintRecord = { printed_at: string; printed_by_name: string; copy_no: number };

/** Log first, print second: a copy that the printer swallowed still says it was attempted by this account at this time. */
export async function printDocument(db: any, kind: PrintKind, reference: string, meta: Record<string, unknown> = {}): Promise<void> {
  if (!db || !reference) { window.print(); return; }
  await db.rpc('log_print', { p_kind: kind, p_reference: reference, p_meta: meta });
  window.print();
}

/** How many times this document has been printed, and by whom the last time. */
export async function printCount(db: any, kind: PrintKind, reference: string): Promise<number> {
  if (!db || !reference) return 0;
  const { data } = await db.rpc('print_count', { p_kind: kind, p_reference: reference });
  return typeof data === 'number' ? data : 0;
}

export async function printHistory(db: any, kind: PrintKind, reference: string, limit = 20): Promise<PrintRecord[]> {
  if (!db || !reference) return [];
  const { data } = await db.rpc('print_history', { p_kind: kind, p_reference: reference, p_limit: limit });
  return Array.isArray(data) ? data : [];
}

export const PRINT_LABEL: Record<PrintKind, string> = {
  invoice: 'الفاتورة', receipt: 'الإيصال', label: 'الملصق', order_sheet: 'ورقة الطلب',
  purchase_order: 'أمر الشراء', return_slip: 'إشعار المرتجع', transfer: 'إذن التحويل', report: 'التقرير', other: 'المستند',
};

/** The sentence a screen shows next to its print action, so a copy is never mistaken for the first print. */
export const printCountText = (kind: PrintKind, count: number) => count > 0 ? `طُبعت ${PRINT_LABEL[kind]} ${count} مرة` : '';
