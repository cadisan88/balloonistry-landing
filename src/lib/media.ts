import { z } from 'astro/zod';

/** An R2 object key we are willing to serve: safe characters, a known media extension, no `..` or `//`. */
export const MediaKey = z
  .string()
  .regex(/^[a-z0-9][a-z0-9/_.-]*\.(avif|webp|jpg|jpeg|png|mp4|webm)$/i)
  .refine((key) => !key.includes('..') && !key.includes('//'));

function notFound(): Response {
  return new Response('Not found', { status: 404 });
}

/** First and last byte (inclusive) of a ranged R2 read. */
function byteSpan(range: R2Range, size: number): { start: number; end: number } {
  if ('suffix' in range) return { start: Math.max(size - range.suffix, 0), end: size - 1 };
  const start = range.offset ?? 0;
  const end = range.length === undefined ? size - 1 : Math.min(start + range.length, size) - 1;
  return { start, end };
}

/** The part of the Workers edge cache (`caches.default`) that handleMedia uses. */
export interface MediaCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export interface MediaOptions {
  /** Edge cache. Without it every request reads R2 (tests, local Node). */
  cache?: MediaCache | undefined;
  /** Keeps the cache write running after the response is sent (`ctx.waitUntil`). Without it the write is awaited. */
  waitUntil?: ((promise: Promise<unknown>) => void) | undefined;
}

/** Request headers that make a response depend on a precondition or a byte range. */
const SPECIAL_HEADERS = [
  'range',
  'if-range',
  'if-none-match',
  'if-match',
  'if-modified-since',
  'if-unmodified-since',
];

/**
 * Serves one object from the media bucket. GET and HEAD only, with Range and conditional support.
 * A GET checks the edge cache first (the cache answers ranges and 304 from a stored full response).
 * Only a plain GET that gave a full 200 is stored.
 */
export async function handleMedia(
  key: string | undefined,
  request: Request,
  bucket: Pick<R2Bucket, 'get'>,
  options: MediaOptions = {},
): Promise<Response> {
  const { cache, waitUntil } = options;
  const parsed = MediaKey.safeParse(key);
  if (!parsed.success) return notFound();

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  }

  const useCache = cache !== undefined && request.method === 'GET';
  if (useCache) {
    try {
      const hit = await cache.match(request);
      if (hit) return hit;
    } catch {
      // A cache problem must not break the image: read R2 instead
    }
  }

  const response = await readFromBucket(parsed.data, request, bucket);

  const plain = !SPECIAL_HEADERS.some((name) => request.headers.has(name));
  if (useCache && plain && response.status === 200) {
    // The stored copy is keyed by URL only, so every visitor shares it
    const store = cache.put(new Request(request.url), response.clone()).catch(() => undefined);
    if (waitUntil) waitUntil(store);
    else await store;
  }
  return response;
}

async function readFromBucket(
  key: string,
  request: Request,
  bucket: Pick<R2Bucket, 'get'>,
): Promise<Response> {
  const object = await bucket.get(key, {
    range: request.headers,
    onlyIf: request.headers,
  });
  if (object === null) return notFound();

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  headers.set('accept-ranges', 'bytes');
  headers.set('cache-control', 'public, max-age=31536000, immutable');

  const head = request.method === 'HEAD';

  // No body means a precondition (If-None-Match and the like) did not hold.
  if (!('body' in object)) return new Response(null, { status: 304, headers });

  if (request.headers.has('range') && object.range) {
    const { start, end } = byteSpan(object.range, object.size);
    headers.set('content-range', `bytes ${start}-${end}/${object.size}`);
    headers.set('content-length', String(end - start + 1));
    return new Response(head ? null : object.body, { status: 206, headers });
  }

  headers.set('content-length', String(object.size));
  return new Response(head ? null : object.body, { status: 200, headers });
}
