/**
 * Adds a photo or video to the R2 bucket and to the media manifest (src/content/media.json).
 *
 *   npm run media -- add <file> <id> [--local-only] [--force] [--no-og]
 *
 * Photos: makes AVIF and WebP files at several widths, plus a 1200x1200 JPEG for link previews.
 * Videos (.mp4, .webm): uploaded as they are.
 * Each file goes to the local R2 simulation (for `npm run preview`) and, unless --local-only,
 * to the real bucket (needs `wrangler login`). Reference the id in a content file afterwards.
 *
 * Node runs this file directly (type stripping), so use only erasable TypeScript syntax.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { mediaManifest, MEDIA_ID, type MediaEntryData } from '../src/lib/media-manifest.ts';
import { OG_SIZE, type ImageMedia, type VideoMedia } from '../src/lib/media-keys.ts';
import {
  AVIF_QUALITY,
  OG_QUALITY,
  VIDEO_TYPES,
  WEBP_QUALITY,
  allKeys,
  hashBytes,
  imageFiles,
  parseAddArgs,
  planWidths,
  serializeManifest,
  upsertEntry,
  videoFileKey,
} from './media-plan.ts';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const manifestPath = join(root, 'src/content/media.json');
const wranglerBin = join(root, 'node_modules/wrangler/bin/wrangler.js');

/** The bucket name lives in wrangler.jsonc only (r2_buckets, binding MEDIA). */
async function bucketName(): Promise<string> {
  const config = await readFile(join(root, 'wrangler.jsonc'), 'utf8');
  const match = /"bucket_name"\s*:\s*"([^"]+)"/.exec(config);
  if (!match?.[1]) throw new Error('No "bucket_name" found in wrangler.jsonc.');
  return match[1];
}

async function readManifest(): Promise<MediaEntryData[]> {
  return mediaManifest.parse(JSON.parse(await readFile(manifestPath, 'utf8')));
}

async function put(
  bucket: string,
  key: string,
  file: string,
  contentType: string,
  target: '--local' | '--remote',
): Promise<void> {
  // The array form (no shell) keeps odd file names harmless. Node runs wrangler's own script.
  await run(
    process.execPath,
    [
      wranglerBin,
      'r2',
      'object',
      'put',
      `${bucket}/${key}`,
      '--file',
      file,
      '--content-type',
      contentType,
      target,
    ],
    { cwd: root },
  );
}

async function upload(
  bucket: string,
  files: { key: string; path: string; contentType: string }[],
  localOnly: boolean,
): Promise<void> {
  for (const [index, file] of files.entries()) {
    console.log(`  [${index + 1}/${files.length}] ${file.key}`);
    await put(bucket, file.key, file.path, file.contentType, '--local');
    if (!localOnly) await put(bucket, file.key, file.path, file.contentType, '--remote');
  }
}

async function addImage(
  id: string,
  bytes: Buffer,
  hash: string,
  og: boolean,
  tmp: string,
): Promise<{ entry: ImageMedia; files: { key: string; path: string; contentType: string }[] }> {
  // rotate() applies the EXIF orientation. Metadata is dropped by default in the outputs.
  const source = sharp(bytes).rotate();
  const { data: oriented, info } = await source.toBuffer({ resolveWithObject: true });
  const entry: ImageMedia = {
    id,
    kind: 'image',
    hash,
    width: info.width,
    height: info.height,
    widths: planWidths(info.width),
    og,
  };

  const files: { key: string; path: string; contentType: string }[] = [];
  for (const [index, planned] of imageFiles(entry).entries()) {
    const path = join(tmp, `${index}-${planned.key.replaceAll('/', '_')}`);
    const image = sharp(oriented);
    if (planned.variant.type === 'og') {
      await image
        .resize(OG_SIZE, OG_SIZE, { fit: 'cover' })
        .jpeg({ quality: OG_QUALITY })
        .toFile(path);
    } else {
      const resized = image.resize({ width: planned.variant.width, withoutEnlargement: true });
      await (
        planned.variant.format === 'avif'
          ? resized.avif({ quality: AVIF_QUALITY })
          : resized.webp({ quality: WEBP_QUALITY })
      ).toFile(path);
    }
    files.push({ key: planned.key, path, contentType: planned.contentType });
  }
  return { entry, files };
}

async function main(): Promise<void> {
  const args = parseAddArgs(process.argv.slice(2));
  if (typeof args === 'string') {
    console.error(args);
    process.exitCode = 1;
    return;
  }
  if (!MEDIA_ID.test(args.id)) {
    throw new Error(
      `Bad id "${args.id}". Use lowercase letters, digits, "-" and "/" (for example products/arch-01).`,
    );
  }

  const manifest = await readManifest();
  if (manifest.some((row) => row.id === args.id) && !args.force) {
    throw new Error(`The id "${args.id}" exists already. Use --force to replace it.`);
  }

  const bucket = await bucketName();
  const bytes = await readFile(args.file);
  const hash = hashBytes(bytes);
  const ext = extname(args.file).slice(1).toLowerCase();
  const tmp = await mkdtemp(join(tmpdir(), 'balloonistry-media-'));

  try {
    let entry: MediaEntryData;
    let files: { key: string; path: string; contentType: string }[];

    if (ext === 'mp4' || ext === 'webm') {
      const video: VideoMedia = {
        id: args.id,
        kind: 'video',
        hash,
        ext,
        contentType: VIDEO_TYPES[ext],
      };
      entry = video;
      files = [{ key: videoFileKey(video), path: args.file, contentType: video.contentType }];
    } else if (['jpg', 'jpeg', 'png', 'webp', 'avif', 'tif', 'tiff', 'gif'].includes(ext)) {
      ({ entry, files } = await addImage(args.id, bytes, hash, args.og, tmp));
    } else {
      throw new Error(`Unsupported file type ".${ext}". Use a photo or an .mp4 / .webm video.`);
    }

    console.log(
      `Uploading ${files.length} file(s) to ${bucket}${args.localOnly ? ' (local only)' : ''}`,
    );
    await upload(bucket, files, args.localOnly);

    const next = mediaManifest.parse(upsertEntry(manifest, entry));
    await writeFile(manifestPath, serializeManifest(next));

    console.log(`Done: ${args.id} (hash ${hash}, ${allKeys(entry).length} files).`);
    console.log(`Use it in a content file as: ${args.id}`);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
