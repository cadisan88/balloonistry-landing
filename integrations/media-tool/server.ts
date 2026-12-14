/**
 * Pure checks of the local media tool (see integrations/media-tool/index.ts).
 * No server, no process: everything here can be unit tested.
 */
import { extname, isAbsolute } from 'node:path';
import { z } from 'astro/zod';
import { MEDIA_ID, mediaManifest, type MediaEntryData } from '../../src/lib/media-manifest.ts';
import { imageKey } from '../../src/lib/media-keys.ts';

/** File types `scripts/media.ts` accepts. */
export const ALLOWED_EXTENSIONS = [
  'jpg',
  'jpeg',
  'png',
  'webp',
  'avif',
  'tif',
  'tiff',
  'gif',
  'mp4',
  'webm',
] as const;

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** True when the connection comes from this computer. */
export function isLoopback(address: string | undefined): boolean {
  return address !== undefined && LOOPBACK.has(address);
}

const HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/;

/** The Host header must be a loopback name (a DNS rebinding site sends its own name). */
export function isAllowedHost(host: string | undefined): boolean {
  return host !== undefined && HOST.test(host);
}

/** The Origin header must be this same page origin. A missing Origin is not allowed. */
export function isSameOrigin(origin: string | undefined, host: string | undefined): boolean {
  return origin !== undefined && host !== undefined && origin === `http://${host}`;
}

/** Lowercase extension without the dot, or '' when none. */
export function extensionOf(name: string): string {
  return extname(name).slice(1).toLowerCase();
}

export function hasAllowedExtension(name: string): boolean {
  return (ALLOWED_EXTENSIONS as readonly string[]).includes(extensionOf(name));
}

const id = z.string().regex(MEDIA_ID, 'Use lowercase letters, digits, "-" and "/" only.');
const flag = z.boolean();

/** JSON body of POST /api/add. */
export const pathBodySchema = z.strictObject({
  path: z.string().min(1).max(1000),
  id,
  localOnly: flag,
  force: flag,
  og: flag,
});

export interface AddOptions {
  id: string;
  localOnly: boolean;
  force: boolean;
  og: boolean;
}

/** `node scripts/media.ts add <file> <id> [flags]` as an argv array (no shell involved). */
export function buildArgv(file: string, options: AddOptions): string[] {
  return [
    'scripts/media.ts',
    'add',
    file,
    options.id,
    ...(options.localOnly ? ['--local-only'] : []),
    ...(options.force ? ['--force'] : []),
    ...(options.og ? [] : ['--no-og']),
  ];
}

/** The file system calls `checkPath` needs. */
export interface StatFs {
  stat(path: string): Promise<{ isFile(): boolean }>;
}

/** Returns an error message, or undefined when the path is an existing supported file. */
export async function checkPath(path: string, fs: StatFs): Promise<string | undefined> {
  if (!isAbsolute(path)) return 'The path must be absolute.';
  if (!hasAllowedExtension(path)) return `Unsupported file type ".${extensionOf(path)}".`;
  try {
    if (!(await fs.stat(path)).isFile()) return 'The path is not a file.';
  } catch {
    return 'The file does not exist.';
  }
  return undefined;
}

/** The manifest text as a list, newest (last array element) first. Throws on a bad manifest. */
export function reversedManifest(text: string): MediaEntryData[] {
  return mediaManifest.parse(JSON.parse(text)).reverse();
}

export interface RequestInfo {
  remoteAddress: string | undefined;
  host: string | undefined;
  origin: string | undefined;
  method: string | undefined;
}

/** Returns an error message when the request must be refused, otherwise undefined. */
export function checkRequest(info: RequestInfo): string | undefined {
  if (!isLoopback(info.remoteAddress)) return 'Only this computer may use the media tool.';
  if (!isAllowedHost(info.host)) return 'Unexpected Host header.';
  if (info.method === 'POST' && !isSameOrigin(info.origin, info.host)) {
    return 'Unexpected Origin header.';
  }
  return undefined;
}

/** Body of POST /api/browse: no fields. */
export const browseBodySchema = z.strictObject({});

const FILTER = ALLOWED_EXTENSIONS.map((ext) => `*.${ext}`).join(';');

/** Constant Windows script: no user input ever goes into it. Prints the chosen path, or nothing. */
export const WINDOWS_BROWSE_SCRIPT = [
  'Add-Type -AssemblyName System.Windows.Forms',
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  '$f = New-Object System.Windows.Forms.Form -Property @{TopMost=$true}',
  '$d = New-Object System.Windows.Forms.OpenFileDialog',
  "$d.Title = 'Choose a photo or video'",
  `$d.Filter = 'Photos and videos|${FILTER}|All files|*.*'`,
  'if ($d.ShowDialog($f) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.FileName) }',
  '$f.Dispose()',
].join('\n');

export interface BrowseCommand {
  command: string;
  args: string[];
}

/** The native file dialog command for a platform (`process.platform`), or undefined. */
export function browseCommand(platform: string): BrowseCommand | undefined {
  switch (platform) {
    case 'win32':
      return {
        command: 'powershell.exe',
        args: ['-NoProfile', '-NonInteractive', '-STA', '-Command', WINDOWS_BROWSE_SCRIPT],
      };
    case 'darwin':
      return {
        command: 'osascript',
        args: ['-e', 'POSIX path of (choose file with prompt "Choose a photo or video")'],
      };
    case 'linux':
      return {
        command: 'zenity',
        args: ['--file-selection', '--title=Choose a photo or video'],
      };
    default:
      return undefined;
  }
}

export type BrowseResult = { path: string | null } | { error: string };

/** Turns the dialog process result into a path, null (cancelled) or an error. */
export function parseBrowseOutput(
  platform: string,
  exitCode: number | null,
  stdout: string,
  stderr: string,
): BrowseResult {
  const path = stdout.replace(/^\uFEFF/, '').trim();
  if (exitCode === 0) return { path: path === '' ? null : path };
  if (platform === 'darwin' && /User canceled/i.test(stderr)) return { path: null };
  if (platform === 'linux' && exitCode === 1) return { path: null };
  return { error: 'The file dialog failed.' };
}

// ---------------------------------------------------------------------------
// wrangler.jsonc: the MEDIA binding

/** Removes `//` and block comments (outside strings) and trailing commas from JSONC text. */
export function stripJsonc(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const char = text[i] as string;
    const next = text[i + 1];
    if (char === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (char === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (char === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
    } else {
      out += char;
      i++;
    }
  }
  // Trailing commas: a comma followed only by whitespace and a closing bracket. Strings are
  // skipped by walking the text again.
  let result = '';
  for (let k = 0; k < out.length; k++) {
    const char = out[k] as string;
    if (char === '"') {
      let j = k + 1;
      while (j < out.length && out[j] !== '"') j += out[j] === '\\' ? 2 : 1;
      result += out.slice(k, j + 1);
      k = j;
    } else if (char === ',' && /^\s*[}\]]/.test(out.slice(k + 1))) {
      continue;
    } else {
      result += char;
    }
  }
  return result;
}

const wranglerConfig = z.looseObject({
  r2_buckets: z
    .array(
      z.looseObject({
        binding: z.string(),
        bucket_name: z.string().optional(),
        remote: z.boolean().optional(),
      }),
    )
    .optional(),
});

export interface MediaBinding {
  /** true when the MEDIA binding has `"remote": true` (missing = false). */
  remote: boolean;
  bucket: string | undefined;
}

/** Reads the MEDIA R2 binding from the text of wrangler.jsonc. Throws on bad JSON. */
export function parseMediaBinding(text: string): MediaBinding {
  const config = wranglerConfig.parse(JSON.parse(stripJsonc(text)));
  const binding = config.r2_buckets?.find((item) => item.binding === 'MEDIA');
  return { remote: binding?.remote === true, bucket: binding?.bucket_name };
}

// ---------------------------------------------------------------------------
// GET /api/media

export const MAX_ENTRIES = 50;

export interface MediaListResponse {
  remote: boolean;
  total: number;
  entries: MediaEntryData[];
}

/** The manifest text as the API answer: the 50 newest entries and the total. */
export function mediaListResponse(manifestText: string, remote: boolean): MediaListResponse {
  const all = reversedManifest(manifestText);
  return { remote, total: all.length, entries: all.slice(0, MAX_ENTRIES) };
}

// ---------------------------------------------------------------------------
// POST /api/fetch-thumbnail

/** JSON body of POST /api/fetch-thumbnail. */
export const fetchBodySchema = z.strictObject({ id });

const THUMB_WIDTH = 160;

/** R2 key of the thumbnail of an image entry (w160, else the smallest width). Undefined for videos. */
export function thumbnailKey(entry: MediaEntryData | undefined): string | undefined {
  if (entry?.kind !== 'image') return undefined;
  const width = entry.widths.includes(THUMB_WIDTH) ? THUMB_WIDTH : Math.min(...entry.widths);
  return imageKey(entry.id, entry.hash, width, 'webp');
}

/** Makes wrangler's output short and readable: no colour codes, no blank lines, one message. */
export function tidyWranglerError(output: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = output.replace(/\u001b\[[0-9;]*m/g, '').replace(/\r/g, '');
  const lines = clean
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !/^[─-╿]/.test(line));
  const errors = lines.filter((line) => /error/i.test(line));
  const text = (errors.length > 0 ? errors : lines.slice(-2))
    .join(' ')
    .replace(/^.*?ERROR\]?\s*/i, '');
  return text.slice(0, 300) || 'Download failed.';
}

// ---------------------------------------------------------------------------
// GET /api/preview

/** Only a request made by a page of this same origin may read a file for a preview. */
export function isSameOriginFetch(secFetchSite: string | undefined): boolean {
  return secFetchSite === 'same-origin';
}

export const VIDEO_CONTENT_TYPES = { mp4: 'video/mp4', webm: 'video/webm' } as const;

/** 'video' for .mp4/.webm, 'image' for the other allowed extensions, else undefined. */
export function previewKind(name: string): 'image' | 'video' | undefined {
  if (!hasAllowedExtension(name)) return undefined;
  return extensionOf(name) in VIDEO_CONTENT_TYPES ? 'video' : 'image';
}

/** The `path` query value: a non-empty string of at most 1000 characters. */
export const previewPathSchema = z.string().min(1).max(1000);

export type ByteRange = { start: number; end: number };

/**
 * Parses `Range: bytes=a-b`, `bytes=a-` or `bytes=-n` for a file of `size` bytes.
 * Returns undefined when there is no usable single range (send the full file),
 * or 'unsatisfiable' when the range lies outside the file (answer 416).
 */
export function parseRange(
  header: string | undefined,
  size: number,
): ByteRange | 'unsatisfiable' | undefined {
  if (header === undefined) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) return undefined;
  const [, first = '', last = ''] = match;
  if (first === '') {
    const count = Number(last);
    if (count === 0 || size === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - count), end: size - 1 };
  }
  const start = Number(first);
  if (start >= size) return 'unsatisfiable';
  const end = last === '' ? size - 1 : Math.min(Number(last), size - 1);
  if (end < start) return undefined;
  return { start, end };
}

/** The manifest entry with this id, or undefined. Throws on a bad manifest. */
export function findEntry(text: string, entryId: string): MediaEntryData | undefined {
  return mediaManifest.parse(JSON.parse(text)).find((row) => row.id === entryId);
}
