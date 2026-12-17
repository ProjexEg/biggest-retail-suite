/**
 * Server-side read of a collection's ratings, used for the first paint so the average is in the
 * HTML rather than appearing a moment later. Same rules as the API route: hidden ratings never
 * reach a customer, and an empty collection shows no average at all.
 */
export type RatingItem = { rating: number; comment: string | null; display_name: string | null; created_at: string };
export type RatingsData = { count: number; average: number; items: RatingItem[] };

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY || '';

export async function getCollectionRatings(slug: string): Promise<RatingsData> {
  const empty: RatingsData = { count: 0, average: 0, items: [] };
  if (!SUPABASE_URL || !SUPABASE_SECRET || !slug) return empty;
  const headers = { apikey: SUPABASE_SECRET, Authorization: `Bearer ${SUPABASE_SECRET}` };
  try {
    const categoryResponse = await fetch(`${SUPABASE_URL}/rest/v1/categories?select=id&slug=eq.${encodeURIComponent(slug)}&active=eq.true&storefront_visible=eq.true&limit=1`, { headers, next: { revalidate: 60, tags: ['ratings'] } });
    if (!categoryResponse.ok) return empty;
    const [category] = (await categoryResponse.json()) as Array<{ id: string }>;
    if (!category) return empty;
    const listResponse = await fetch(`${SUPABASE_URL}/rest/v1/collection_ratings?select=rating,comment,display_name,created_at&category_id=eq.${category.id}&hidden=eq.false&order=created_at.desc&limit=30`, { headers, next: { revalidate: 60, tags: ['ratings'] } });
    if (!listResponse.ok) return empty;
    const items = (await listResponse.json()) as RatingItem[];
    const count = items.length;
    const average = count ? Math.round((items.reduce((sum, item) => sum + item.rating, 0) / count) * 10) / 10 : 0;
    return { count, average, items };
  } catch { return empty; }
}
