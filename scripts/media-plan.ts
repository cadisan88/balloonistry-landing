/**
 * Pure helpers of scripts/media.ts: which files to make and upload for one photo or video.
 * Kept apart from the script so tests can import them.
 * Only erasable TypeScript syntax here (Node runs these files directly).
 */
import { createHash } from 'node:crypto';
import {
  imageKey,
  ogKey,
  videoKey,
  type ImageFormat,
  type ImageMedia,
  type VideoExt,
  type VideoMedia,
} from '../src/lib/media-keys.ts';

/** Widths made for every photo, when the original is at least that wide. */
export const IMAGE_WIDTHS = [160, 320, 480, 720, 960, 1200, 1600];

export const AVIF_QUALITY = 50;
export const WEBP_QUALITY = 75;
export const OG_QUALITY = 80;

export const VIDEO_TYPES: Record<VideoExt, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
};

export const IMAGE_TYPES: Record<ImageFormat | 'jpg', string> = {
  avif: 'image/avif',
  webp: 'image/webp',
  jpg: 'image/jpeg',
};

/** First 8 hex characters of the SHA-256 of the bytes. */
export function hashBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 8);
}

/** The widths to make for a photo. Never wider than the original, and never empty. */
export function planWidths(originalWidth: number): number[] {
  const widths = IMAGE_WIDTHS.filter((width) => width <= originalWidth);
  return widths.length > 0 ? widths : [originalWidth];
}

/** One file of a photo: its R2 key, and what to make. */
export interface PlannedFile {
  key: string;
  contentType: string;
  /** How to make it. `og` is the 1200x1200 cover JPEG. */
  variant: { type: 'resize'; width: number; format: ImageFormat } | { type: 'og' };
}

/** Every R2 object of a photo entry. */
export function imageFiles(entry: ImageMedia): PlannedFile[] {
  const files: PlannedFile[] = entry.widths.flatMap((width) =>
    (['avif', 'webp'] as const).map((format): PlannedFile => ({
      key: imageKey(entry.id, entry.hash, width, format),
      contentType: IMAGE_TYPES[format],
      variant: { type: 'resize', width, format },
    })),
  );
  if (entry.og) {
    files.push({
      key: ogKey(entry.id, entry.hash),
      contentType: IMAGE_TYPES.jpg,
      variant: { type: 'og' },
    });
  }
  return files;
}

/** The R2 key of a video entry. */
export function videoFileKey(entry: Pick<VideoMedia, 'id' | 'hash' | 'ext'>): string {
  return videoKey(entry.id, entry.hash, entry.ext);
}

/** Every R2 key of an entry, for the upload list. */
export function allKeys(entry: ImageMedia | VideoMedia): string[] {
  return entry.kind === 'image' ? imageFiles(entry).map((file) => file.key) : [videoFileKey(entry)];
}

/**
 * The manifest with `entry` added or replaced. The entry goes to the end, so the file is in
 * upload order: the last entry is the newest (the media tool lists it first).
 */
export function upsertEntry<T extends { id: string }>(manifest: T[], entry: T): T[] {
  return [...manifest.filter((row) => row.id !== entry.id), entry];
}

export interface AddArgs {
  file: string;
  id: string;
  localOnly: boolean;
  force: boolean;
  og: boolean;
}

/** Parses `add <file> <id> [--local-only] [--force] [--no-og]`. Returns an error message on bad input. */
export function parseAddArgs(argv: string[]): AddArgs | string {
  const flags = new Set(argv.filter((arg) => arg.startsWith('--')));
  const positional = argv.filter((arg) => !arg.startsWith('--'));
  const unknown = [...flags].filter(
    (flag) => !['--local-only', '--force', '--no-og'].includes(flag),
  );
  if (unknown.length > 0) return `Unknown option: ${unknown.join(', ')}`;
  const [command, file, id, ...rest] = positional;
  if (command !== 'add') return 'Unknown command. Use: add <file> <id>';
  if (!file || !id || rest.length > 0)
    return 'Usage: npm run media -- add <file> <id> [--local-only] [--force] [--no-og]';
  return {
    file,
    id,
    localOnly: flags.has('--local-only'),
    force: flags.has('--force'),
    og: !flags.has('--no-og'),
  };
}

/** The manifest file text: 2-space JSON, number lists on one line (as Prettier writes them), newline at the end. */
export function serializeManifest(manifest: unknown): string {
  const text = JSON.stringify(manifest, null, 2).replace(
    /\[\s*([\d,\s]+?)\s*\]/g,
    (_all, list: string) =>
      `[${list
        .split(',')
        .map((n) => n.trim())
        .join(', ')}]`,
  );
  return `${text}\n`;
}
