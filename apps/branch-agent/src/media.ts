// The pictures of the products, kept on the shop's own disk.
//
// The website builds every image address as NEXT_PUBLIC_R2_PUBLIC_URL + the stored key. The till has no such address
// and no copy of the pictures, so this is the smallest thing that makes the products screen show a product instead of
// a note pointing elsewhere:
//
//   * on demand, not a mirror: a picture is fetched the first time a person actually looks at it, never in bulk;
//   * a ceiling that evicts instead of growing: the cache is a budget, and the least recently used picture is the one
//     that goes, with a product's cover protected before its other pictures;
//   * nothing outside its own folder is ever deleted, and nothing is fetched when the disk is short;
//   * every failure is a value, not an exception the screen has to guess at: offline, no address, too big, no room.
//
// The index is a small JSON file beside the pictures, rewritten atomically: a cache that forgets what it holds would
// evict at random, and random eviction on a shop's machine is how a screen ends up re-downloading the same picture.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { databasePath } from './db.js';
import { mediaUrl as configuredMediaUrl, userAgent } from './config.js';

const root = path.dirname(databasePath);
const mediaRoot = path.join(root, 'media');
const indexPath = path.join(mediaRoot, 'index.json');

/** A single picture larger than this is refused: a 12 MB product shot is a mistake, not a product. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** Below this much free space the cache stops fetching, keeps serving, and says so. */
export const MIN_FREE_BYTES = 500 * 1024 * 1024;
/** The ceiling, in megabytes, unless settings say otherwise. */
export const DEFAULT_CEILING_MB = 400;

type Entry = { file: string; bytes: number; at: number; cover: boolean };
type Index = Record<string, Entry>;

function ceilingBytes(): number {
  const raw = Number(process.env.BRANCH_MEDIA_CACHE_MB || '');
  const megabytes = Number.isFinite(raw) && raw >= 20 ? raw : DEFAULT_CEILING_MB;
  return megabytes * 1024 * 1024;
}

function readIndex(): Index {
  try { return JSON.parse(fs.readFileSync(indexPath, 'utf8')) as Index; } catch { return {}; }
}

let index: Index | null = null;
function current(): Index {
  if (!index) index = readIndex();
  return index;
}

function writeIndex(): void {
  if (!index) return;
  try {
    fs.mkdirSync(mediaRoot, { recursive: true });
    const temporary = `${indexPath}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(index));
    fs.renameSync(temporary, indexPath);
  } catch { /* a cache that cannot write its index still serves what it has */ }
}

/** A file name that is stable for one stored key and safe on Windows: a hash, never the key itself. */
function fileNameFor(key: string): string {
  const extension = (path.extname(key).toLowerCase().match(/^\.[a-z0-9]{1,5}$/) || ['.img'])[0];
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 32) + extension;
}

export type MediaResult =
  | { ok: true; file: string; bytes: number; contentType: string }
  | { ok: false; reason: 'NOT_CONFIGURED' | 'OFFLINE' | 'TOO_BIG' | 'NO_ROOM' | 'NOT_FOUND'; message: string };

const CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
};

function freeBytes(): number {
  try { const stat = fs.statfsSync(mediaRoot); return Number(stat.bavail) * Number(stat.bsize); } catch { return Number.MAX_SAFE_INTEGER; }
}

/** Evict the least recently used pictures until the cache fits, covers last, and never anything else on the disk. */
function enforceCeiling(): { evicted: number; bytes: number } {
  const entries = current();
  const limit = ceilingBytes();
  let total = Object.values(entries).reduce((sum, entry) => sum + Number(entry.bytes || 0), 0);
  let evicted = 0;
  if (total <= limit) return { evicted, bytes: total };
  const order = Object.entries(entries).sort((a, b) => {
    // A product's cover is the one picture a screen needs: it goes last.
    if (a[1].cover !== b[1].cover) return a[1].cover ? 1 : -1;
    return Number(a[1].at || 0) - Number(b[1].at || 0);
  });
  for (const [key, entry] of order) {
    if (total <= limit) break;
    try { fs.rmSync(path.join(mediaRoot, entry.file), { force: true }); } catch { /* already gone */ }
    total -= Number(entry.bytes || 0);
    delete entries[key];
    evicted += 1;
  }
  writeIndex();
  return { evicted, bytes: total };
}

export function cacheStats(): { files: number; bytes: number; ceilingBytes: number; freeBytes: number } {
  const entries = Object.values(current());
  return {
    files: entries.length,
    bytes: entries.reduce((sum, entry) => sum + Number(entry.bytes || 0), 0),
    ceilingBytes: ceilingBytes(),
    freeBytes: freeBytes(),
  };
}

/**
 * The picture for one stored key, downloaded the first time it is asked for.
 *
 * `cover` is remembered so eviction protects the picture a list screen shows; asking for a key that is already cached
 * only touches its access time, so a picture a person keeps looking at stays.
 */
export async function ensurePicture(key: string, options: { cover?: boolean; signal?: AbortSignal } = {}): Promise<MediaResult> {
  const stored = String(key || '').replace(/^\/+/, '').slice(0, 400);
  if (!stored) return { ok: false, reason: 'NOT_FOUND', message: 'مفيش صورة' };
  const base = configuredMediaUrl();
  if (!base) return { ok: false, reason: 'NOT_CONFIGURED', message: 'عنوان صور المنتجات مش مضبوط على الجهاز ده' };
  const entries = current();
  const file = fileNameFor(stored);
  const target = path.join(mediaRoot, file);
  const contentType = CONTENT_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';

  const known = entries[stored];
  if (known && fs.existsSync(target)) {
    known.at = Date.now();
    if (options.cover) known.cover = true;
    writeIndex();
    try { const now = new Date(); fs.utimesSync(target, now, now); } catch { /* access time is a hint, not the truth */ }
    return { ok: true, file: target, bytes: known.bytes, contentType };
  }
  if (freeBytes() < MIN_FREE_BYTES) {
    return { ok: false, reason: 'NO_ROOM', message: 'مساحة القرص قليلة — الصور مش هتتنزّل لحد ما المساحة تتظبط' };
  }
  try {
    // The key is a storage path, not a URL: a space or a # in a file name used to truncate the request and the picture
    // came out broken. Each segment is encoded and the slashes are kept.
    const encoded = stored.split('/').map((segment) => encodeURIComponent(segment)).join('/');
    const response = await fetch(`${base}/${encoded}`, {
      headers: { 'user-agent': userAgent(), accept: 'image/*' },
      signal: options.signal ?? AbortSignal.timeout(15_000),
    });
    if (!response.ok) return { ok: false, reason: response.status === 404 ? 'NOT_FOUND' : 'OFFLINE', message: `تعذر تنزيل الصورة (${response.status})` };
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared && declared > MAX_IMAGE_BYTES) return { ok: false, reason: 'TOO_BIG', message: 'الصورة أكبر من الحد المسموح' };
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > MAX_IMAGE_BYTES) return { ok: false, reason: 'TOO_BIG', message: 'الصورة أكبر من الحد المسموح' };
    fs.mkdirSync(mediaRoot, { recursive: true });
    const temporary = `${target}.part`;
    fs.writeFileSync(temporary, buffer);
    fs.renameSync(temporary, target);
    entries[stored] = { file, bytes: buffer.byteLength, at: Date.now(), cover: options.cover === true };
    writeIndex();
    enforceCeiling();
    return { ok: true, file: target, bytes: buffer.byteLength, contentType };
  } catch (error) {
    const offline = /fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network|timed out|aborted/i.test(String((error as Error)?.message || ''));
    return { ok: false, reason: offline ? 'OFFLINE' : 'NOT_FOUND', message: offline ? 'محتاج إنترنت لتنزيل الصور' : 'تعذر تنزيل الصورة' };
  }
}

/** Forget one picture, for the case where the office replaced it under the same key. */
export function forgetPicture(key: string): void {
  const entries = current();
  const entry = entries[String(key || '')];
  if (!entry) return;
  try { fs.rmSync(path.join(mediaRoot, entry.file), { force: true }); } catch { /* already gone */ }
  delete entries[String(key || '')];
  writeIndex();
}
