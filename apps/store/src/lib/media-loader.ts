import variants from './image-variants.json';

// Pictures come from the shop's own bucket on Cloudflare, and Cloudflare serves them with a year of cache.
// They used to be pulled through Vercel's image optimiser anyway, which re-cut every one of them per size and
// per request: one catalogue page asked for well over a hundred transformations, and that quota was the first
// thing to fill up. The sizes the shop needs are made once and kept next to the original, so the browser asks
// the bucket for a file that already exists.
//
// Nothing here is a fallback to the optimiser: a picture with no prepared size is served as it is, because the
// point of this loader is that the optimiser is never called.

const MEDIA_BASE = 'https://pub-d2261e5d24b44836b200c522409791d7.r2.dev/';
const WIDTHS = [400, 800, 1200] as const;
type Size = (typeof WIDTHS)[number];
const PREPARED = variants as Record<string, Record<string, string>>;

/** The prepared sizes for one stored picture, or null when it has none. */
export function preparedSizes(src: string): Record<string, string> | null {
  if (!src.startsWith(MEDIA_BASE)) return null;
  const key = src.slice(MEDIA_BASE.length).split('?')[0];
  const entry = PREPARED[key];
  return entry && entry['800'] ? entry : null;
}

/** The smallest prepared size that still covers the width asked for. */
export function sizeFor(width: number): Size {
  for (const size of WIDTHS) if (width <= size) return size;
  return WIDTHS[WIDTHS.length - 1];
}

export default function mediaLoader({ src, width }: { src: string; width: number; quality?: number }): string {
  const entry = preparedSizes(src);
  if (!entry) return src;
  return entry[String(sizeFor(width))] || src;
}
