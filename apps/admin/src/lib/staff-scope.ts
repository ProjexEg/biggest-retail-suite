/**
 * Who a console account may see in the staff list.
 *
 * The list read `profiles_directory`, a view that answers with the whole company whatever the caller may read: a
 * branch account was handed every name, role and branch in the business, while the same account asking the
 * `profiles` table directly got its own row back. The screen now asks the same path the account's permissions
 * answer on, and this keeps a cached copy of the list from saying more than that path does.
 */
export function scopeStaff<T extends { id?: string; branch_id?: string | null }>(
  rows: T[],
  profile: { id: string; role: string } | null | undefined,
): T[] {
  if (!Array.isArray(rows)) return [];
  if (!profile || profile.role !== 'branch') return rows;
  return rows.filter((row) => Boolean(row) && row.id === profile.id);
}
