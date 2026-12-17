/**
 * Tell the storefront that the catalog changed. The store caches product and collection pages for a few
 * seconds and re-renders them from a tagged catalog fetch; without this call an edit here shows up when that
 * window happens to expire, and the visitor who lands right after it still gets the old page while it rebuilds.
 *
 * The store proves the caller may edit the storefront before it clears anything, so this sends the person's own
 * session token. It returns false rather than throwing: the edit is already saved, and the caller tells the
 * person the shop may lag instead of pretending the save failed.
 */
export async function revalidateStore(db: any, companyId: string): Promise<boolean> {
  if (!companyId) return false;
  const base = (process.env.NEXT_PUBLIC_STORE_URL || 'https://biggest-store.vercel.app').replace(/\/$/, '');
  try {
    const { data } = await db.auth.getSession();
    const token = data?.session?.access_token || '';
    if (!token) return false;
    const response = await fetch(`${base}/api/revalidate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ companyId }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
