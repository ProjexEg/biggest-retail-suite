/**
 * What a save screen may say after a save.
 *
 * Every one of these screens used to announce success the moment the call came back without an error: the
 * storefront settings said «تم حفظ بيانات المتجر ونشرها» while the row still held the old value, a category
 * edit said «تم تحديث التصنيف» while a field had been stored as something else, and a branch save said
 * «تم تحديث بيانات الفرع» without looking at the branch. The call returning is not the same thing as the row
 * changing, so the row is the only evidence worth reporting on.
 *
 * The row comes back from PostgREST as jsonb, which reorders object keys and drops nothing: a plain string
 * comparison of two objects is useless, and the order of keys in the editor's textarea is not a fact about the
 * stored value. So the comparison is structural.
 */

/** Two values are the same stored value: same shape, same keys, same leaves, whatever order the keys arrived in. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => sameJson(item, b[index]));
  }
  if (typeof a === 'object') {
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    // A key set to undefined is a key the editor never sent; it is not a stored null.
    const keys = Object.keys(left).filter(key => left[key] !== undefined);
    const otherKeys = Object.keys(right).filter(key => right[key] !== undefined);
    if (keys.length !== otherKeys.length) return false;
    return keys.every(key => Object.prototype.hasOwnProperty.call(right, key) && sameJson(left[key], right[key]));
  }
  return false;
}

/**
 * A text box left empty is stored as null (or as ''), and both mean "not filled in yet". Comparing the two
 * literally would report a mismatch on every branch whose phone number is still blank.
 */
export const sameText = (a: unknown, b: unknown): boolean => {
  const left = a ?? '';
  const right = b ?? '';
  return typeof left === 'string' && typeof right === 'string' ? left === right : left === right;
};

/**
 * The fields the save asked for that the row did not end up holding. An absent row counts as every field
 * missing, because a save that left no row behind changed nothing at all.
 */
export function changedFields(
  expected: Record<string, unknown>,
  actual: Record<string, unknown> | null | undefined,
  equal: (a: unknown, b: unknown) => boolean = sameJson,
): string[] {
  if (!actual) return Object.keys(expected);
  return Object.keys(expected).filter(key => !equal(expected[key], actual[key]));
}

/** «الاسم، السعر» — the names a person can act on, not the column names the database uses. */
export function fieldList(fields: string[], labels: Record<string, string> = {}): string {
  return fields.map(field => labels[field] || field).join('، ');
}
