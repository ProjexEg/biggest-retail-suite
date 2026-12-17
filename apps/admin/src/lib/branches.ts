/**
 * The online store is a branch row so that online orders have a home in the reports (0133). It has no till, no
 * drawer and no staff, so it must not be offered where a person is picking a place to work: opening a shift,
 * recording attendance, allocating offline stock. It stays everywhere it is a reporting dimension.
 */
export const isOnlineBranch = (b: { code?: string | null; kind?: string | null } | null | undefined) =>
  String(b?.kind || '').toLowerCase() === 'online' || String(b?.code || '').toUpperCase() === 'ONLINE';

export const withoutOnlineBranch = <T extends { code?: string | null; kind?: string | null }>(branches: T[]) =>
  branches.filter((b) => !isOnlineBranch(b));
