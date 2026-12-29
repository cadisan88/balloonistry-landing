import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  WINDOWS_BROWSE_SCRIPT,
  browseBodySchema,
  browseCommand,
  buildArgv,
  checkPath,
  dropFileName,
  hasAllowedExtension,
  parseBrowseOutput,
  pathBodySchema,
  reversedManifest,
  fetchBodySchema,
  findEntry,
  mediaListResponse,
  parseMediaBinding,
  parseRange,
  previewKind,
  previewPathSchema,
  stripJsonc,
  thumbnailKey,
  tidyWranglerError,
} from '../integrations/media-tool/server';
import {
  checkRequest,
  isAllowedHost,
  isLoopback,
  isSameOrigin,
  isSameOriginFetch,
} from '../integrations/shared/http';

const fs = (isFile: boolean | 'missing') => ({
  stat: async () => {
    if (isFile === 'missing') throw new Error('ENOENT');
    return { isFile: () => isFile };
  },
});

describe('request checks', () => {
  it('allows only loopback addresses', () => {
    for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect(isLoopback(ip)).toBe(true);
    for (const ip of ['192.168.1.5', '::ffff:10.0.0.1', '', undefined]) {
      expect(isLoopback(ip)).toBe(false);
    }
  });

  it('allows only local hosts', () => {
    for (const host of ['localhost:4321', '127.0.0.1:4321', '[::1]:4321', 'localhost']) {
      expect(isAllowedHost(host)).toBe(true);
    }
    for (const host of ['evil.com', 'localhost.evil.com:4321', 'evil.com:4321', '', undefined]) {
      expect(isAllowedHost(host)).toBe(false);
    }
  });

  it('needs the same origin', () => {
    expect(isSameOrigin('http://localhost:4321', 'localhost:4321')).toBe(true);
    expect(isSameOrigin(undefined, 'localhost:4321')).toBe(false);
    expect(isSameOrigin('https://evil.com', 'localhost:4321')).toBe(false);
    expect(isSameOrigin('http://localhost:9999', 'localhost:4321')).toBe(false);
    expect(isSameOrigin('null', 'localhost:4321')).toBe(false);
  });

  it('checks POST origins but not GET', () => {
    const base = { remoteAddress: '127.0.0.1', host: 'localhost:4321', origin: undefined };
    expect(checkRequest({ ...base, method: 'GET' })).toBeUndefined();
    expect(checkRequest({ ...base, method: 'POST' })).toBeDefined();
    expect(
      checkRequest({ ...base, method: 'POST', origin: 'http://localhost:4321' }),
    ).toBeUndefined();
    expect(checkRequest({ ...base, method: 'GET', host: 'evil.com' })).toBeDefined();
    expect(checkRequest({ ...base, method: 'GET', remoteAddress: '8.8.8.8' })).toBeDefined();
  });
});

describe('fields', () => {
  const ok = { path: 'C:\\a\\b.jpg', id: 'products/x-1', localOnly: true, force: false, og: true };

  it('accepts a good path body and rejects bad ids and extra fields', () => {
    expect(pathBodySchema.safeParse(ok).success).toBe(true);
    for (const id of ['Products/x', 'products/', '../x', 'a b', '', 'a;rm']) {
      expect(pathBodySchema.safeParse({ ...ok, id }).success).toBe(false);
    }
    expect(pathBodySchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(pathBodySchema.safeParse({ ...ok, force: 'yes' }).success).toBe(false);
  });

  it('checks extensions', () => {
    for (const name of ['a.JPG', 'a.png', 'a.mp4', 'a.webm', 'a.tiff']) {
      expect(hasAllowedExtension(name)).toBe(true);
    }
    for (const name of ['a.exe', 'a.svg', 'a', 'a.jpg.sh', '.jpg']) {
      expect(hasAllowedExtension(name)).toBe(false);
    }
  });
});

describe('checkPath', () => {
  const abs = process.platform === 'win32' ? 'C:\\photos\\a.jpg' : '/photos/a.jpg';

  it('accepts an existing absolute supported file', async () => {
    expect(await checkPath(abs, fs(true))).toBeUndefined();
  });
  it('rejects relative paths, bad extensions, missing files and folders', async () => {
    expect(await checkPath('photos/a.jpg', fs(true))).toBeDefined();
    expect(await checkPath(abs.replace('.jpg', '.exe'), fs(true))).toBeDefined();
    expect(await checkPath(abs, fs('missing'))).toBeDefined();
    expect(await checkPath(abs, fs(false))).toBeDefined();
  });
});

describe('dropFileName', () => {
  it('keeps a supported file name', () => {
    expect(dropFileName(encodeURIComponent('Hot air balloon 1.JPG'))).toBe('Hot air balloon 1.JPG');
  });
  it('drops folders and characters Windows refuses', () => {
    expect(dropFileName(encodeURIComponent('..\\..\\evil/a<b>.png'))).toBe('ab.png');
  });
  it('rejects missing, bad encoding, hidden and unsupported names', () => {
    expect(dropFileName(undefined)).toBeUndefined();
    expect(dropFileName('%E0%A4%A')).toBeUndefined();
    expect(dropFileName(encodeURIComponent('.jpg'))).toBeUndefined();
    expect(dropFileName(encodeURIComponent('a.exe'))).toBeUndefined();
  });
});

describe('browse', () => {
  it('accepts only an empty body', () => {
    expect(browseBodySchema.safeParse({}).success).toBe(true);
    expect(browseBodySchema.safeParse({ a: 1 }).success).toBe(false);
    expect(browseBodySchema.safeParse(null).success).toBe(false);
  });

  it('builds a command per platform', () => {
    const win = browseCommand('win32');
    expect(win?.command).toBe('powershell.exe');
    expect(win?.args).toEqual([
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-Command',
      WINDOWS_BROWSE_SCRIPT,
    ]);
    expect(WINDOWS_BROWSE_SCRIPT).toContain(
      '*.jpg;*.jpeg;*.png;*.webp;*.avif;*.tif;*.tiff;*.gif;*.mp4;*.webm',
    );
    expect(WINDOWS_BROWSE_SCRIPT).toContain('TopMost=$true');
    expect(browseCommand('darwin')?.command).toBe('osascript');
    expect(browseCommand('linux')?.command).toBe('zenity');
    expect(browseCommand('freebsd')).toBeUndefined();
  });

  it('parses the output', () => {
    expect(parseBrowseOutput('win32', 0, '\uFEFFC:\\a\\b.jpg\r\n', '')).toEqual({
      path: 'C:\\a\\b.jpg',
    });
    expect(parseBrowseOutput('win32', 0, '', '')).toEqual({ path: null });
    expect(parseBrowseOutput('darwin', 0, '/Users/a/b.jpg\n', '')).toEqual({
      path: '/Users/a/b.jpg',
    });
    expect(
      parseBrowseOutput('darwin', 1, '', '0:1: execution error: User canceled. (-128)'),
    ).toEqual({
      path: null,
    });
    expect(parseBrowseOutput('linux', 1, '', '')).toEqual({ path: null });
    expect(parseBrowseOutput('linux', 0, '/home/a/b.png\n', '')).toEqual({ path: '/home/a/b.png' });
    expect('error' in parseBrowseOutput('win32', 1, '', 'boom')).toBe(true);
    expect('error' in parseBrowseOutput('darwin', 1, '', 'other')).toBe(true);
  });
});

describe('buildArgv', () => {
  const base = { id: 'products/a', localOnly: false, force: false, og: true };
  const head = ['scripts/media.ts', 'add', '/f.jpg', 'products/a'];

  it('adds no flags by default', () => {
    expect(buildArgv('/f.jpg', base)).toEqual(head);
  });
  it('maps each flag', () => {
    expect(buildArgv('/f.jpg', { ...base, localOnly: true })).toEqual([...head, '--local-only']);
    expect(buildArgv('/f.jpg', { ...base, force: true })).toEqual([...head, '--force']);
    expect(buildArgv('/f.jpg', { ...base, og: false })).toEqual([...head, '--no-og']);
    expect(
      buildArgv('/f.jpg', { id: 'products/a', localOnly: true, force: true, og: false }),
    ).toEqual([...head, '--local-only', '--force', '--no-og']);
  });
});

describe('reversedManifest', () => {
  it('returns the newest entry first', () => {
    const entry = (id: string) => ({
      id,
      kind: 'image',
      hash: 'abcdef12',
      width: 10,
      height: 10,
      widths: [10],
      og: false,
    });
    const text = JSON.stringify([entry('a/one'), entry('a/two'), entry('a/three')]);
    expect(reversedManifest(text).map((row) => row.id)).toEqual(['a/three', 'a/two', 'a/one']);
  });
  it('rejects a bad manifest', () => {
    expect(() => reversedManifest('[{"id":"x"}]')).toThrow();
  });
});

describe('stripJsonc and parseMediaBinding', () => {
  const wrap = (binding: string) => `{ "r2_buckets": [${binding}] }`;

  it('reads remote: true and false', () => {
    expect(
      parseMediaBinding(wrap('{ "binding": "MEDIA", "bucket_name": "b", "remote": true }')),
    ).toEqual({ remote: true, bucket: 'b' });
    expect(
      parseMediaBinding(wrap('{ "binding": "MEDIA", "bucket_name": "b", "remote": false }')).remote,
    ).toBe(false);
  });
  it('treats a missing flag, a missing binding and a missing list as false', () => {
    expect(parseMediaBinding(wrap('{ "binding": "MEDIA", "bucket_name": "b" }')).remote).toBe(
      false,
    );
    expect(parseMediaBinding(wrap('{ "binding": "OTHER", "remote": true }'))).toEqual({
      remote: false,
      bucket: undefined,
    });
    expect(parseMediaBinding('{}').remote).toBe(false);
  });
  it('reads the binding named MEDIA, not the first one', () => {
    const text = wrap(
      '{ "binding": "OTHER", "remote": true }, { "binding": "MEDIA", "bucket_name": "m" }',
    );
    expect(parseMediaBinding(text)).toEqual({ remote: false, bucket: 'm' });
  });
  it('accepts comments and trailing commas, and keeps strings intact', () => {
    const text = `{
      // line comment with "quotes" and "remote": true
      "name": "a // not a comment",
      /* block
         "remote": true */
      "r2_buckets": [
        { "binding": "MEDIA", "bucket_name": "b/*x*/", "remote": true, },
      ],
    }`;
    expect(parseMediaBinding(text)).toEqual({ remote: true, bucket: 'b/*x*/' });
    expect(stripJsonc('{"a": "x,]"}')).toBe('{"a": "x,]"}');
    expect(stripJsonc('{"a": "q\\"//"}')).toBe('{"a": "q\\"//"}');
  });
  it('throws on text that is not JSON', () => {
    expect(() => parseMediaBinding('nope')).toThrow();
  });
  it('reads the real wrangler.jsonc', async () => {
    const text = await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
    expect(parseMediaBinding(text).bucket).toBeTruthy();
  });
});

describe('media list API shape', () => {
  const entry = (id: string) => ({
    id,
    kind: 'image',
    hash: 'abcdef12',
    width: 10,
    height: 10,
    widths: [10],
    og: false,
  });
  const many = (count: number) =>
    JSON.stringify(Array.from({ length: count }, (_, i) => entry(`a/n${String(i)}`)));

  it('returns the 50 newest entries and the total', () => {
    const body = mediaListResponse(many(60), false);
    expect(Object.keys(body)).toEqual(['remote', 'total', 'entries']);
    expect(body.remote).toBe(false);
    expect(body.total).toBe(60);
    expect(body.entries).toHaveLength(50);
    expect(body.entries[0]?.id).toBe('a/n59');
    expect(body.entries[49]?.id).toBe('a/n10');
  });
  it('returns everything when there are 50 or fewer', () => {
    const body = mediaListResponse(many(3), true);
    expect(body).toMatchObject({ remote: true, total: 3 });
    expect(body.entries.map((row) => row.id)).toEqual(['a/n2', 'a/n1', 'a/n0']);
  });
});

describe('fetch-thumbnail', () => {
  const image = (widths: number[]) => ({
    id: 'testimonials/review-03',
    kind: 'image' as const,
    hash: 'abcdef12',
    width: 2000,
    height: 1000,
    widths,
    og: false,
  });
  const video = {
    id: 'events/clip',
    kind: 'video' as const,
    hash: 'abcdef12',
    ext: 'mp4' as const,
    contentType: 'video/mp4',
  };

  it('accepts only { id }', () => {
    expect(fetchBodySchema.safeParse({ id: 'products/a-1' }).success).toBe(true);
    for (const body of [{}, { id: 'A' }, { id: '../x' }, { id: 'a', key: 'k' }, { id: 1 }, null]) {
      expect(fetchBodySchema.safeParse(body).success).toBe(false);
    }
  });
  it('computes the key from the manifest entry', () => {
    expect(thumbnailKey(image([160, 320, 640]))).toBe('testimonials/review-03.abcdef12.w160.webp');
    expect(thumbnailKey(image([240, 480]))).toBe('testimonials/review-03.abcdef12.w240.webp');
  });
  it('has no key for videos or unknown ids', () => {
    expect(thumbnailKey(video)).toBeUndefined();
    expect(thumbnailKey(undefined)).toBeUndefined();
  });
  it('finds an entry by id', () => {
    const text = JSON.stringify([image([160]), video]);
    expect(findEntry(text, 'events/clip')?.kind).toBe('video');
    expect(findEntry(text, 'nope/x')).toBeUndefined();
  });
  it('tidies wrangler errors', () => {
    const raw =
      '\u001b[31mX [ERROR]\u001b[0m You are not logged in. Run `wrangler login`.\n\n  More text\n';
    expect(tidyWranglerError(raw)).toBe('You are not logged in. Run `wrangler login`.');
    expect(tidyWranglerError('')).toBe('Download failed.');
  });
});

describe('preview', () => {
  it('needs Sec-Fetch-Site: same-origin', () => {
    expect(isSameOriginFetch('same-origin')).toBe(true);
    for (const value of ['cross-site', 'same-site', 'none', '', undefined]) {
      expect(isSameOriginFetch(value)).toBe(false);
    }
  });
  it('picks image or video by extension', () => {
    expect(previewKind('C:\\a\\b.JPG')).toBe('image');
    expect(previewKind('/a/b.tiff')).toBe('image');
    expect(previewKind('/a/b.mp4')).toBe('video');
    expect(previewKind('/a/b.webm')).toBe('video');
    expect(previewKind('/a/b.svg')).toBeUndefined();
    expect(previewKind('/a/b')).toBeUndefined();
  });
  it('validates the path query', async () => {
    expect(previewPathSchema.safeParse('/a/b.jpg').success).toBe(true);
    for (const value of [null, '', 'x'.repeat(1001)]) {
      expect(previewPathSchema.safeParse(value).success).toBe(false);
    }
    const abs = process.platform === 'win32' ? 'C:\\p\\a.jpg' : '/p/a.jpg';
    expect(await checkPath(abs, fs(true))).toBeUndefined();
    expect(await checkPath('a.jpg', fs(true))).toBeDefined();
    expect(await checkPath(abs.replace('.jpg', '.svg'), fs(true))).toBeDefined();
    expect(await checkPath(abs, fs('missing'))).toBeDefined();
  });
});

describe('parseRange', () => {
  it('sends the full file when there is no usable range', () => {
    expect(parseRange(undefined, 100)).toBeUndefined();
    for (const header of ['bytes=', 'bytes=-', 'items=0-5', 'bytes=0-5,10-20', 'bytes=9-3', 'x']) {
      expect(parseRange(header, 100)).toBeUndefined();
    }
  });
  it('parses closed, open and suffix ranges', () => {
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=10-', 100)).toEqual({ start: 10, end: 99 });
    expect(parseRange('bytes=-20', 100)).toEqual({ start: 80, end: 99 });
    expect(parseRange('bytes=-500', 100)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=90-500', 100)).toEqual({ start: 90, end: 99 });
  });
  it('flags ranges outside the file', () => {
    expect(parseRange('bytes=100-', 100)).toBe('unsatisfiable');
    expect(parseRange('bytes=-0', 100)).toBe('unsatisfiable');
    expect(parseRange('bytes=0-1', 0)).toBe('unsatisfiable');
  });
});

describe('id helpers', async () => {
  const { FOLDERS, NAME_PATTERN, buildId, splitId, suggestName } =
    await import('../integrations/media-tool/id.js');

  it('builds the full id', () => {
    expect(buildId('products', ' hot-air-1 ')).toBe('products/hot-air-1');
    expect(buildId('events', 'a/b')).toBe('events/a/b');
    expect(buildId('events', '')).toBe('');
  });
  it('splits at the first slash', () => {
    expect(splitId('corporate/logo-1')).toEqual({ folder: 'corporate', name: 'logo-1' });
    expect(splitId('events/a/b')).toEqual({ folder: 'events', name: 'a/b' });
    expect(splitId('misc/x')).toBeNull();
    expect(splitId('products')).toBeNull();
    expect(FOLDERS).toHaveLength(6);
  });
  it('suggests a name from a file path', () => {
    expect(suggestName('C:\\photos\\Hot Air_Balloon (1).JPG')).toBe('hot-air-balloon-1');
    expect(suggestName('/a/b/--x--.png')).toBe('x');
    expect(suggestName('')).toBe('');
  });
  it('validates names', () => {
    expect(NAME_PATTERN.test('a-b/c1')).toBe(true);
    for (const bad of ['', 'A', '-a', 'a--b', 'a/', '/a'])
      expect(NAME_PATTERN.test(bad)).toBe(false);
  });
});
