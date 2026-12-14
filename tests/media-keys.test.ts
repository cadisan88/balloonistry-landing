import { describe, expect, it } from 'vitest';
import {
  imageKey,
  imageUrl,
  mediaUrl,
  ogKey,
  ogUrl,
  pickWidth,
  srcset,
  videoKey,
  widthsUpTo,
} from '../src/lib/media-keys';
import { MediaKey } from '../src/lib/media';
import {
  IMAGE_WIDTHS,
  allKeys,
  imageFiles,
  planWidths,
  upsertEntry,
  parseAddArgs,
  serializeManifest,
} from '../scripts/media-plan';

const entry = {
  id: 'products/centerpiece-01',
  kind: 'image' as const,
  hash: '72a23932',
  width: 1000,
  height: 1200,
  widths: [160, 320, 480, 720, 960],
  og: true,
};

describe('media keys', () => {
  it('builds the key shapes', () => {
    expect(imageKey('a/b-1', 'abcd1234', 320, 'avif')).toBe('a/b-1.abcd1234.w320.avif');
    expect(ogKey('a/b-1', 'abcd1234')).toBe('a/b-1.abcd1234.og.jpg');
    expect(videoKey('a/b-1', 'abcd1234', 'mp4')).toBe('a/b-1.abcd1234.mp4');
    expect(mediaUrl('x.webp')).toBe('/media/x.webp');
  });

  it('builds a srcset, optionally capped', () => {
    expect(srcset(entry, 'webp', 480)).toBe(
      '/media/products/centerpiece-01.72a23932.w160.webp 160w, /media/products/centerpiece-01.72a23932.w320.webp 320w, /media/products/centerpiece-01.72a23932.w480.webp 480w',
    );
    // Cap below the smallest width: still one candidate
    expect(srcset(entry, 'avif', 100)).toBe(
      '/media/products/centerpiece-01.72a23932.w160.avif 160w',
    );
    expect(widthsUpTo(entry)).toEqual(entry.widths);
  });

  it('picks the smallest width that is large enough, else the largest', () => {
    expect(pickWidth(entry, 300)).toBe(320);
    expect(pickWidth(entry, 320)).toBe(320);
    expect(pickWidth(entry, 5000)).toBe(960);
    expect(pickWidth(entry, 1)).toBe(160);
    expect(imageUrl(entry, 1600)).toBe('/media/products/centerpiece-01.72a23932.w960.webp');
    expect(ogUrl(entry)).toBe('/media/products/centerpiece-01.72a23932.og.jpg');
  });

  it('makes only keys that the media route serves', () => {
    const video = {
      id: 'products/arch-clip',
      kind: 'video' as const,
      hash: 'deadbeef',
      ext: 'webm' as const,
      contentType: 'video/webm',
    };
    const keys = [
      ...allKeys(entry),
      ...allKeys(video),
      ...allKeys({ ...entry, widths: planWidths(100), og: false }),
    ];
    expect(keys.length).toBeGreaterThan(10);
    for (const key of keys) expect(MediaKey.safeParse(key).success, key).toBe(true);
  });
});

describe('upload plan', () => {
  it('uses the standard widths up to the original', () => {
    expect(planWidths(5000)).toEqual(IMAGE_WIDTHS);
    expect(planWidths(1000)).toEqual([160, 320, 480, 720, 960]);
    expect(planWidths(100)).toEqual([100]);
  });

  it('lists AVIF and WebP per width plus the preview JPEG', () => {
    const files = imageFiles(entry);
    expect(files).toHaveLength(5 * 2 + 1);
    expect(files.at(-1)?.key).toBe('products/centerpiece-01.72a23932.og.jpg');
    expect(imageFiles({ ...entry, og: false })).toHaveLength(10);
  });

  it('appends new entries and moves a replaced entry to the end (upload order)', () => {
    const rows = upsertEntry([{ id: 'b' }, { id: 'a', x: 1 }, { id: 'c' }], {
      id: 'a',
      x: 2,
    } as { id: string });
    expect(rows.map((row) => row.id)).toEqual(['b', 'c', 'a']);
    expect(rows.at(-1)).toMatchObject({ x: 2 });
    expect(upsertEntry([{ id: 'b' }], { id: 'a' }).map((row) => row.id)).toEqual(['b', 'a']);
  });

  it('writes number lists on one line with a final newline', () => {
    const text = serializeManifest([entry]);
    expect(text).toContain('"widths": [160, 320, 480, 720, 960]');
    expect(text.endsWith('}\n]\n')).toBe(true);
  });

  it('parses add arguments', () => {
    expect(parseAddArgs(['add', 'a.jpg', 'x/y', '--local-only'])).toMatchObject({
      file: 'a.jpg',
      id: 'x/y',
      localOnly: true,
      og: true,
      force: false,
    });
    expect(parseAddArgs(['add', 'a.jpg', 'x/y', '--no-og', '--force'])).toMatchObject({
      og: false,
      force: true,
    });
    expect(typeof parseAddArgs(['add', 'a.jpg'])).toBe('string');
    expect(typeof parseAddArgs(['sync'])).toBe('string');
    expect(typeof parseAddArgs(['add', 'a', 'b', '--wat'])).toBe('string');
  });
});
