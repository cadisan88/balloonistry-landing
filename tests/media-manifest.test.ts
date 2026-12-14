import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mediaEntry, mediaManifest } from '../src/lib/media-manifest';

const image = {
  id: 'products/a-1',
  kind: 'image',
  hash: 'abcdef12',
  width: 800,
  height: 600,
  widths: [160, 320],
  og: true,
};
const video = {
  id: 'products/clip',
  kind: 'video',
  hash: 'abcdef12',
  ext: 'mp4',
  contentType: 'video/mp4',
};

describe('media manifest schema', () => {
  it('accepts a photo and a video', () => {
    expect(mediaEntry.safeParse(image).success).toBe(true);
    expect(mediaEntry.safeParse({ ...video, width: 640, height: 360 }).success).toBe(true);
  });

  it('rejects bad ids', () => {
    for (const id of ['Products/A', 'a//b', '/a', 'a/', 'a b', 'a.b', '-a', '']) {
      expect(mediaEntry.safeParse({ ...image, id }).success, id).toBe(false);
    }
  });

  it('rejects bad hashes, kinds, extensions and widths', () => {
    expect(mediaEntry.safeParse({ ...image, hash: 'xyz' }).success).toBe(false);
    expect(mediaEntry.safeParse({ ...image, kind: 'audio' }).success).toBe(false);
    expect(mediaEntry.safeParse({ ...video, ext: 'mov' }).success).toBe(false);
    expect(mediaEntry.safeParse({ ...image, widths: [320, 160] }).success).toBe(false);
    expect(mediaEntry.safeParse({ ...image, widths: [] }).success).toBe(false);
    expect(mediaEntry.safeParse({ ...video, width: undefined, ext: undefined }).success).toBe(
      false,
    );
  });

  it('accepts the real manifest, with unique ids', () => {
    const rows = mediaManifest.parse(
      JSON.parse(readFileSync(resolve(__dirname, '../src/content/media.json'), 'utf8')),
    );
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  });
});
