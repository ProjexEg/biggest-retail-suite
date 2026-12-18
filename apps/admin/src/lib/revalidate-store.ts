/**
 * Tell the storefront that the catalog changed. The store caches product and collection pages for fifteen
 * seconds and re-renders them from a tagged catalog fetch; without this call an edit shows up when that
 * window expires.
 *
 * The store proves the caller may publish storefront settings before it clears anything, and most of the
 * people who save in this console are not storefront editors: a stock keeper, a branch user, an accountant.
 * For them the store answers 403, which is not a failure — it is the shop saying "not your job, I refresh
 * in fifteen seconds anyway". So this returns three answers and the caller stays quiet on `not-allowed`:
 * a warning on every successful save trains people to ignore warnings.
 */
export type RevalidateOutcome = 'ok' | 'not-allowed' | 'failed';

export async function revalidateStore(db: any, companyId: string): Promise<RevalidateOutcome> {
  if (!companyId) return 'not-allowed';
  const base = (process.env.NEXT_PUBLIC_STORE_URL || 'https://biggest-store.vercel.app').replace(/\/$/, '');
  try {
    const { data } = await db.auth.getSession();
    const token = data?.session?.access_token || '';
    if (!token) return 'not-allowed';
    const response = await fetch(`${base}/api/revalidate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ companyId }),
    });
    if (response.ok) return 'ok';
    // 401/403 mean the shop refused this person, not that the shop is broken: the page they changed is
    // still served from a fifteen-second cache that refreshes by itself.
    if (response.status === 401 || response.status === 403) return 'not-allowed';
    return 'failed';
  } catch {
    // A dropped connection or a CORS refusal is the one case worth telling someone about, because the
    // person who can clear the cache has no other way to know it did not happen.
    return 'failed';
  }
}
