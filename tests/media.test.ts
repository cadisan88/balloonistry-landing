import { describe, expect, it, vi } from 'vitest';
import { handleMedia } from '../src/lib/media';

type Fake = Awaited<ReturnType<Parameters<typeof handleMedia>[2]['get']>>;

interface Options {
  size?: number;
  range?: R2Range;
  noBody?: boolean;
}

/** A bucket holding one object, `arch-v1.mp4`. */
function bucketWith(options: Options = {}): Pick<R2Bucket, 'get'> {
  const { size = 100, range, noBody = false } = options;
  const meta = {
    size,
    httpEtag: '"abc"',
    range,
    writeHttpMetadata: (headers: Headers) => headers.set('content-type', 'video/mp4'),
  };
  const get = (key: string): Promise<Fake> => {
    if (key !== 'arch-v1.mp4') return Promise.resolve(null);
    return Promise.resolve((noBody ? meta : { ...meta, body: 'bytes' }) as unknown as Fake);
  };
  return { get } as Pick<R2Bucket, 'get'>;
}

const url = 'https://www.balloonistry.ca/media/arch-v1.mp4';

describe('handleMedia', () => {
  it('returns 404 for invalid keys and traversal', async () => {
    for (const key of [
      undefined,
      '',
      '../secret.mp4',
      'a/../b.mp4',
      'a//b.mp4',
      'notes.txt',
      '.hidden.mp4',
    ]) {
      const res = await handleMedia(key, new Request(url), bucketWith());
      expect(res.status).toBe(404);
    }
  });

  it('returns 404 when the object does not exist', async () => {
    const res = await handleMedia('missing.mp4', new Request(url), bucketWith());
    expect(res.status).toBe(404);
  });

  it('returns 200 with the full body and headers', async () => {
    const res = await handleMedia('arch-v1.mp4', new Request(url), bucketWith());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('bytes');
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(res.headers.get('etag')).toBe('"abc"');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('content-length')).toBe('100');
  });

  it('returns 206 with content-range for an offset range', async () => {
    const request = new Request(url, { headers: { range: 'bytes=10-19' } });
    const res = await handleMedia(
      'arch-v1.mp4',
      request,
      bucketWith({ range: { offset: 10, length: 10 } }),
    );
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 10-19/100');
    expect(res.headers.get('content-length')).toBe('10');
  });

  it('returns 206 for an open-ended offset range', async () => {
    const request = new Request(url, { headers: { range: 'bytes=90-' } });
    const res = await handleMedia('arch-v1.mp4', request, bucketWith({ range: { offset: 90 } }));
    expect(res.headers.get('content-range')).toBe('bytes 90-99/100');
    expect(res.headers.get('content-length')).toBe('10');
  });

  it('returns 206 with content-range for a suffix range', async () => {
    const request = new Request(url, { headers: { range: 'bytes=-20' } });
    const res = await handleMedia('arch-v1.mp4', request, bucketWith({ range: { suffix: 20 } }));
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 80-99/100');
    expect(res.headers.get('content-length')).toBe('20');
  });

  it('returns 304 with headers when there is no body', async () => {
    const request = new Request(url, { headers: { 'if-none-match': '"abc"' } });
    const res = await handleMedia('arch-v1.mp4', request, bucketWith({ noBody: true }));
    expect(res.status).toBe(304);
    expect(res.body).toBeNull();
    expect(res.headers.get('etag')).toBe('"abc"');
  });

  it('returns 405 for POST', async () => {
    const res = await handleMedia(
      'arch-v1.mp4',
      new Request(url, { method: 'POST' }),
      bucketWith(),
    );
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD');
  });

  it('answers HEAD with the same headers and no body', async () => {
    const res = await handleMedia(
      'arch-v1.mp4',
      new Request(url, { method: 'HEAD' }),
      bucketWith(),
    );
    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
    expect(res.headers.get('content-length')).toBe('100');
  });
});

/** A Map-backed fake of the edge cache. */
function fakeCache(stored?: Response) {
  const calls = { match: 0, put: [] as Request[] };
  return {
    calls,
    cache: {
      match: (): Promise<Response | undefined> => {
        calls.match += 1;
        return Promise.resolve(stored);
      },
      put: (request: Request): Promise<void> => {
        calls.put.push(request);
        return Promise.resolve();
      },
    },
  };
}

describe('handleMedia with the edge cache', () => {
  it('returns the cached response on a hit and does not read R2', async () => {
    const get = vi.fn();
    const { cache, calls } = fakeCache(new Response('cached', { status: 200 }));
    const res = await handleMedia('arch-v1.mp4', new Request(url), { get } as never, { cache });
    expect(await res.text()).toBe('cached');
    expect(get).not.toHaveBeenCalled();
    expect(calls.put).toHaveLength(0);
  });

  it('reads R2 on a miss and stores the 200 response (awaited without waitUntil)', async () => {
    const { cache, calls } = fakeCache();
    const res = await handleMedia('arch-v1.mp4', new Request(url), bucketWith(), { cache });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('bytes');
    expect(calls.put).toHaveLength(1);
    expect(calls.put[0]?.url).toBe(url);
  });

  it('hands the cache write to waitUntil when it is given', async () => {
    const { cache, calls } = fakeCache();
    const waitUntil = vi.fn();
    await handleMedia('arch-v1.mp4', new Request(url), bucketWith(), { cache, waitUntil });
    expect(waitUntil).toHaveBeenCalledOnce();
    expect(calls.put).toHaveLength(1);
  });

  it('falls back to R2 for a range request on a miss, and does not store the 206', async () => {
    const { cache, calls } = fakeCache();
    const request = new Request(url, { headers: { range: 'bytes=10-19' } });
    const res = await handleMedia(
      'arch-v1.mp4',
      request,
      bucketWith({ range: { offset: 10, length: 10 } }),
      {
        cache,
      },
    );
    expect(calls.match).toBe(1);
    expect(res.status).toBe(206);
    expect(calls.put).toHaveLength(0);
  });

  it('does not store a 304, a 404 or a HEAD response', async () => {
    const { cache, calls } = fakeCache();
    const conditional = new Request(url, { headers: { 'if-none-match': '"abc"' } });
    await handleMedia('arch-v1.mp4', conditional, bucketWith({ noBody: true }), { cache });
    await handleMedia('missing.mp4', new Request(url), bucketWith(), { cache });
    await handleMedia('arch-v1.mp4', new Request(url, { method: 'HEAD' }), bucketWith(), { cache });
    expect(calls.put).toHaveLength(0);
  });

  it('still serves from R2 when the cache throws', async () => {
    const cache = {
      match: () => Promise.reject(new Error('down')),
      put: () => Promise.reject(new Error('down')),
    };
    const res = await handleMedia('arch-v1.mp4', new Request(url), bucketWith(), { cache });
    expect(res.status).toBe(200);
  });
});
