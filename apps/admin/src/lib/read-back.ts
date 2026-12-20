/**
 * Reading a row back after a write.
 *
 * Every screen in this console that changes something has to answer one question before it says «تم»: does the row
 * now hold what the write asked for? A PostgREST update or delete that matches no row returns no error, so the
 * call coming back clean says nothing at all; and an RPC that updates without a `if not found then raise` is just
 * as quiet. This is the one read the screens share.
 */

export type ReadBack = { row: Record<string, any> | null; error: string | null };

/** The row (or the absence of one) that a write left behind, matched on the columns given. */
export async function readBack(
  db: any,
  table: string,
  match: Record<string, string | number | boolean>,
  columns = '*',
  order?: { column: string; ascending?: boolean },
): Promise<ReadBack> {
  try {
    let query = db.from(table).select(columns);
    for (const [column, value] of Object.entries(match)) query = query.eq(column, value);
    if (order) query = query.order(order.column, { ascending: order.ascending !== false });
    const { data, error } = await query.maybeSingle();
    if (error) return { row: null, error: String(error.message || error) };
    return { row: (data ?? null) as Record<string, any> | null, error: null };
  } catch (reason) {
    return { row: null, error: reason instanceof Error ? reason.message : String(reason) };
  }
}

/** A row that is not there is not a save that happened, and it is not a delete that happened either. */
export const MISSING_ROW = 'الصف مش موجود بعد العملية. حدّث الصفحة وتحقق قبل إعادة المحاولة.';

/** What the screen says when the read itself failed: the write may have landed, but it cannot be confirmed. */
export const UNCONFIRMED = 'تم إرسال الطلب، لكن تعذر التأكد من الصف بعد العملية. حدّث الصفحة وتحقق قبل التكرار.';
