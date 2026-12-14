/**
 * R2 key names and URLs for photos and videos. Pure functions, shared by the site and by
 * scripts/media.ts. Every key must pass `MediaKey` in src/lib/media.ts (tests/media-keys.test.ts).
 */

export type ImageFormat = 'avif' | 'webp';
export type VideoExt = 'mp4' | 'webm';

/** Sizes of the manifest entry of a photo (see src/content/media.json). */
export interface ImageMedia {
  id: string;
  kind: 'image';
  /** First 8 hex characters of the SHA-256 of the original file. */
  hash: string;
  width: number;
  height: number;
  /** Widths of the files in R2, ascending. */
  widths: number[];
  /** true = a 1200x1200 JPEG for link previews exists. */
  og: boolean;
}

export interface VideoMedia {
  id: string;
  kind: 'video';
  hash: string;
  ext: VideoExt;
  contentType: string;
  width?: number | undefined;
  height?: number | undefined;
}

/** Link preview size (Open Graph), in pixels. */
export const OG_SIZE = 1200;

export function imageKey(id: string, hash: string, width: number, format: ImageFormat): string {
  return `${id}.${hash}.w${width}.${format}`;
}

export function ogKey(id: string, hash: string): string {
  return `${id}.${hash}.og.jpg`;
}

export function videoKey(id: string, hash: string, ext: VideoExt): string {
  return `${id}.${hash}.${ext}`;
}

export function mediaUrl(key: string): string {
  return `/media/${key}`;
}

/** Widths up to `maxWidth` (all of them by default). Never empty: falls back to the smallest. */
export function widthsUpTo(entry: Pick<ImageMedia, 'widths'>, maxWidth?: number): number[] {
  const [smallest] = entry.widths;
  if (smallest === undefined) throw new Error('A photo needs at least one width.');
  if (maxWidth === undefined) return entry.widths;
  const kept = entry.widths.filter((width) => width <= maxWidth);
  return kept.length > 0 ? kept : [smallest];
}

/** The `srcset` value of one format: `/media/<key> <width>w, ...`. */
export function srcset(
  entry: Pick<ImageMedia, 'id' | 'hash' | 'widths'>,
  format: ImageFormat,
  maxWidth?: number,
): string {
  return widthsUpTo(entry, maxWidth)
    .map((width) => `${mediaUrl(imageKey(entry.id, entry.hash, width, format))} ${width}w`)
    .join(', ');
}

/** The smallest width that is at least `target`, or the largest one. */
export function pickWidth(entry: Pick<ImageMedia, 'widths'>, target: number): number {
  const widths = widthsUpTo(entry);
  return widths.find((width) => width >= target) ?? widths.at(-1) ?? target;
}

/** URL of one photo file at the width closest to `target` (see `pickWidth`). */
export function imageUrl(
  entry: Pick<ImageMedia, 'id' | 'hash' | 'widths'>,
  target: number,
  format: ImageFormat = 'webp',
): string {
  return mediaUrl(imageKey(entry.id, entry.hash, pickWidth(entry, target), format));
}

export function ogUrl(entry: Pick<ImageMedia, 'id' | 'hash'>): string {
  return mediaUrl(ogKey(entry.id, entry.hash));
}

export function videoUrl(entry: Pick<VideoMedia, 'id' | 'hash' | 'ext'>): string {
  return mediaUrl(videoKey(entry.id, entry.hash, entry.ext));
}
