/**
 * One door for writing a return.
 *
 * The screen picks an invoice by typing, and the invoice it writes has to be the one the person confirmed - not whatever
 * id happened to be in the form when the button was pressed. On 21 Dec ten of twenty-four returns were written against a
 * different invoice than the one that was chosen, silently: `post_sale_return` was called with the id in the form and
 * nothing compared it to the number on the screen.
 *
 * So the sale is read back first, the number the person confirmed is compared with the number the row carries, and only
 * then is the function called. Every caller goes through here - the save button, a retry, anything added later - because
 * the check belongs to the write, not to the screen.
 */
export type ReturnSaveInput = {
  saleId: string;
  /** The invoice number the person confirmed on screen. Empty means nothing was typed, and the id is taken as it is. */
  invoiceNo?: string;
  reason: string;
  docNo: string;
  lines: { variantId: string; quantity: number }[];
};

export type ReturnSaveResult = {
  invoiceNo: string;
  returnId: string;
  refundMinor: number | null;
};

export async function saveReturn(db: any, input: ReturnSaveInput): Promise<ReturnSaveResult> {
  if (!input.saleId) throw new Error('SALE_NOT_CHOSEN');
  const { data: sale, error: readError } = await db.from('sales')
    .select('id,invoice_no,total_minor,paid_minor,occurred_at')
    .eq('id', input.saleId)
    .maybeSingle();
  if (readError) throw readError;
  if (!sale) throw new Error('SALE_NOT_FOUND');
  const confirmed = String(input.invoiceNo || '').trim();
  if (confirmed && confirmed !== sale.invoice_no) throw new Error('INVOICE_CHANGED');

  const lines = (input.lines || []).filter((line) => Number(line.quantity) > 0);
  if (!lines.length) throw new Error('RETURN_LINES_REQUIRED');

  const { data: returnId, error } = await db.rpc('post_sale_return', {
    p_sale: input.saleId,
    p_document_no: input.docNo,
    p_reason: input.reason,
    p_lines: lines,
  });
  if (error) throw error;

  // Read back what was written: the message names the money, and the money is the rows' own figures.
  const { data: written, error: lineError } = await db.from('return_lines')
    .select('refund_minor')
    .eq('return_id', returnId);
  const refundMinor = lineError ? null : (written || []).reduce((sum: number, row: any) => sum + Number(row.refund_minor || 0), 0);
  return { invoiceNo: sale.invoice_no, returnId: String(returnId), refundMinor };
}
