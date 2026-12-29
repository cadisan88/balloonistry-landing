/**
 * Local-only media upload page. Served by `astro dev` at /__media-tool and never built:
 * the `astro:server:setup` hook does not run for `astro build`.
 * Runs in the Node dev process (the Worker runtime cannot spawn processes).
 */
import { execFile, spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdtemp, open, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { AstroIntegration } from 'astro';
import sharp from 'sharp';
import {
  checkRequest,
  contentType,
  headerValue,
  isSameOriginFetch,
  readJson,
  send,
  sendError,
} from '../shared/http.ts';
import {
  browseBodySchema,
  browseCommand,
  buildArgv,
  checkPath,
  dropFileName,
  fetchBodySchema,
  findEntry,
  MAX_DROP_BYTES,
  mediaListResponse,
  parseBrowseOutput,
  parseMediaBinding,
  parseRange,
  pathBodySchema,
  previewKind,
  previewPathSchema,
  thumbnailKey,
  tidyWranglerError,
  VIDEO_CONTENT_TYPES,
  type AddOptions,
  type MediaBinding,
} from './server.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const here = fileURLToPath(new URL('./', import.meta.url));
const PREFIX = '/__media-tool';

const STATIC_FILES: Record<string, { file: string; type: string }> = {
  '/': { file: join(here, 'index.html'), type: 'text/html; charset=utf-8' },
  '/app.js': { file: join(here, 'app.js'), type: 'text/javascript; charset=utf-8' },
  '/id.js': { file: join(here, 'id.js'), type: 'text/javascript; charset=utf-8' },
  '/style.css': { file: join(here, 'style.css'), type: 'text/css; charset=utf-8' },
  '/tokens.css': { file: join(root, 'src/styles/tokens.css'), type: 'text/css; charset=utf-8' },
};

const run = promisify(execFile);
const wranglerBin = join(root, 'node_modules/wrangler/bin/wrangler.js');

let busy = false;
let browsing = false;
let fetching = false;

/** Runs the media script and streams its output. Always ends the response. */
function runJob(res: ServerResponse, file: string, options: AddOptions): void {
  busy = true;
  res.writeHead(200, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  const write = (text: string): void => {
    if (!res.writableEnded && !res.destroyed) res.write(text);
  };
  write(`$ npm run media -- add <file> ${options.id}\n`);
  const child = spawn(process.execPath, buildArgv(file, options), {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', (data: Buffer) => write(data.toString('utf8')));
  child.stderr.on('data', (data: Buffer) => write(data.toString('utf8')));
  const finish = (line: string): void => {
    busy = false;
    write(line);
    if (!res.writableEnded) res.end();
  };
  child.on('error', (error) => finish(`\n[exit error] FAILED: ${error.message}\n`));
  child.on('close', (code) =>
    finish(code === 0 ? '\n[exit 0] OK\n' : `\n[exit ${String(code)}] FAILED\n`),
  );
}

async function handleAdd(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (busy) return sendError(res, 409, 'Another upload is running. Wait for it to finish.');
  if (contentType(req) !== 'application/json') {
    return sendError(res, 415, 'Send application/json.');
  }
  let body: unknown;
  try {
    body = await readJson(req);
  } catch {
    return sendError(res, 400, 'The body is not valid JSON.');
  }
  const parsed = pathBodySchema.safeParse(body);
  if (!parsed.success) return sendError(res, 400, parsed.error.issues[0]?.message ?? 'Bad input.');
  const problem = await checkPath(parsed.data.path, { stat });
  if (problem) return sendError(res, 400, problem);
  const { path, ...options } = parsed.data;
  if (busy) return sendError(res, 409, 'Another upload is running. Wait for it to finish.');
  console.log(`[media-tool] add ${options.id}`);
  runJob(res, path, options);
}

/** Opens the native file dialog on this computer and returns the chosen path. */
async function handleBrowse(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (browsing) return sendError(res, 409, 'A file dialog is already open.');
  if (contentType(req) !== 'application/json') {
    return sendError(res, 415, 'Send application/json.');
  }
  let body: unknown;
  try {
    body = await readJson(req);
  } catch {
    return sendError(res, 400, 'The body is not valid JSON.');
  }
  if (!browseBodySchema.safeParse(body).success) return sendError(res, 400, 'Send {}.');
  const platform = process.platform;
  const spec = browseCommand(platform);
  if (!spec) return sendError(res, 501, 'No file dialog is available on this system.');
  if (browsing) return sendError(res, 409, 'A file dialog is already open.');

  browsing = true;
  const child = spawn(spec.command, spec.args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: false,
  });
  let stdout = '';
  let stderr = '';
  let settled = false;
  child.stdout.on('data', (data: Buffer) => {
    stdout += data.toString('utf8');
  });
  child.stderr.on('data', (data: Buffer) => {
    stderr += data.toString('utf8');
  });
  // The page was closed or reloaded: close the dialog too.
  res.on('close', () => {
    if (!settled) child.kill();
  });
  const settle = (result: { status: number; body: unknown }): void => {
    if (settled) return;
    settled = true;
    browsing = false;
    if (res.destroyed) return;
    send(res, result.status, 'application/json; charset=utf-8', JSON.stringify(result.body));
  };
  child.on('error', (error: NodeJS.ErrnoException) => {
    settle(
      error.code === 'ENOENT'
        ? { status: 501, body: { error: `"${spec.command}" is not installed.` } }
        : { status: 500, body: { error: 'Could not open the file dialog.' } },
    );
  });
  child.on('close', (code) => {
    const result = parseBrowseOutput(platform, code, stdout, stderr);
    if ('error' in result) return settle({ status: 500, body: result });
    if (result.path === null) return settle({ status: 200, body: { path: null } });
    const path = result.path;
    void checkPath(path, { stat }).then((problem) => {
      settle(problem ? { status: 400, body: { error: problem } } : { status: 200, body: { path } });
    });
  });
}

/** The temporary folder of the last dropped file (removed when the next one comes). */
let dropDir: string | undefined;

/**
 * Saves a file dropped on the page into a temporary folder and returns its path.
 * Browsers never tell a page where a dropped file lives, so the bytes are sent instead.
 */
async function handleDrop(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (busy) return sendError(res, 409, 'An upload is running. Wait for it to finish.');
  if (contentType(req) !== 'application/octet-stream') {
    return sendError(res, 415, 'Send application/octet-stream.');
  }
  const name = dropFileName(headerValue(req.headers['x-file-name']));
  if (!name) return sendError(res, 400, 'Unsupported file type or missing file name.');
  const length = Number(headerValue(req.headers['content-length']) ?? '0');
  if (length > MAX_DROP_BYTES) return sendError(res, 413, 'The file is larger than 500 MB.');

  if (dropDir) await rm(dropDir, { recursive: true, force: true });
  const dir = await mkdtemp(join(tmpdir(), 'balloonistry-drop-'));
  dropDir = dir;
  const file = join(dir, name);
  const handle = await open(file, 'w');
  let size = 0;
  try {
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_DROP_BYTES) throw new Error('too large');
      await handle.write(chunk);
    }
  } catch {
    await handle.close();
    await rm(dir, { recursive: true, force: true });
    if (dropDir === dir) dropDir = undefined;
    return sendError(res, 413, 'The file is larger than 500 MB or the upload stopped.');
  }
  await handle.close();
  if (size === 0) return sendError(res, 400, 'The file is empty.');
  console.log('[media-tool] dropped file saved');
  send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ path: file }));
}

/** The MEDIA binding of wrangler.jsonc, read on every call (the file may change while dev runs). */
async function readBinding(): Promise<MediaBinding> {
  return parseMediaBinding(await readFile(join(root, 'wrangler.jsonc'), 'utf8'));
}

/**
 * Copies the thumbnail of a photo from the real bucket (read only) into the local R2 copy.
 * The key is computed here from media.json: the client only sends an id.
 */
async function handleFetchThumbnail(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (fetching) return sendError(res, 409, 'A download is already running.');
  if (contentType(req) !== 'application/json') {
    return sendError(res, 415, 'Send application/json.');
  }
  let body: unknown;
  try {
    body = await readJson(req);
  } catch {
    return sendError(res, 400, 'The body is not valid JSON.');
  }
  const parsed = fetchBodySchema.safeParse(body);
  if (!parsed.success) return sendError(res, 400, parsed.error.issues[0]?.message ?? 'Bad input.');

  let binding: MediaBinding;
  let key: string | undefined;
  try {
    binding = await readBinding();
    const text = await readFile(join(root, 'src/content/media.json'), 'utf8');
    key = thumbnailKey(findEntry(text, parsed.data.id));
  } catch {
    return sendError(res, 500, 'Could not read wrangler.jsonc or src/content/media.json.');
  }
  if (binding.remote) {
    return sendError(res, 409, 'The MEDIA binding is remote: there is no local copy to fill.');
  }
  if (!key) return sendError(res, 404, 'No photo with this id.');
  if (!binding.bucket) return sendError(res, 500, 'No bucket_name for MEDIA in wrangler.jsonc.');
  if (fetching) return sendError(res, 409, 'A download is already running.');

  fetching = true;
  try {
    const tmp = await mkdtemp(join(tmpdir(), 'balloonistry-thumb-'));
    try {
      const file = join(tmp, 'thumbnail.webp');
      const object = `${binding.bucket}/${key}`;
      console.log(`[media-tool] download thumbnail ${key}`);
      const options = { cwd: root, timeout: 120_000, windowsHide: true };
      await run(
        process.execPath,
        [wranglerBin, 'r2', 'object', 'get', object, '--remote', '--file', file],
        options,
      );
      await run(
        process.execPath,
        [
          wranglerBin,
          'r2',
          'object',
          'put',
          object,
          '--file',
          file,
          '--content-type',
          'image/webp',
          '--local',
        ],
        options,
      );
      send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ ok: true }));
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  } catch (error) {
    const output = error as { stderr?: string; stdout?: string; message?: string };
    const text = tidyWranglerError(`${output.stderr ?? ''}\n${output.stdout ?? ''}`);
    sendError(
      res,
      502,
      text === 'Download failed.' ? (output.message ?? text).slice(0, 300) : text,
    );
  } finally {
    fetching = false;
  }
}

/** Shows a file of this computer in the page: a small WebP for photos, the bytes for videos. */
async function handlePreview(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!isSameOriginFetch(headerValue(req.headers['sec-fetch-site']))) {
    return sendError(res, 403, 'Only this page may load previews.');
  }
  const parsed = previewPathSchema.safeParse(url.searchParams.get('path'));
  if (!parsed.success) return sendError(res, 400, 'Send ?path=<absolute path>.');
  const path = parsed.data;
  const problem = await checkPath(path, { stat });
  if (problem) return sendError(res, 400, problem);

  const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
  if (previewKind(path) === 'image') {
    try {
      const bytes = await sharp(path, { failOn: 'none' })
        .rotate()
        .resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
      res.writeHead(200, { ...headers, 'content-type': 'image/webp' });
      res.end(bytes);
    } catch {
      sendError(res, 415, 'This file could not be read as a photo.');
    }
    return;
  }

  const ext = extname(path).slice(1).toLowerCase() as keyof typeof VIDEO_CONTENT_TYPES;
  const size = (await stat(path)).size;
  const range = parseRange(headerValue(req.headers.range), size);
  const base = { ...headers, 'content-type': VIDEO_CONTENT_TYPES[ext], 'accept-ranges': 'bytes' };
  if (range === 'unsatisfiable') {
    res.writeHead(416, { ...base, 'content-range': `bytes */${String(size)}` });
    res.end();
    return;
  }
  if (range) {
    res.writeHead(206, {
      ...base,
      'content-range': `bytes ${String(range.start)}-${String(range.end)}/${String(size)}`,
      'content-length': String(range.end - range.start + 1),
    });
  } else {
    res.writeHead(200, { ...base, 'content-length': String(size) });
  }
  const stream = range
    ? createReadStream(path, { start: range.start, end: range.end })
    : createReadStream(path);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const refusal = checkRequest({
    remoteAddress: req.socket.remoteAddress,
    host: req.headers.host,
    origin: req.headers.origin,
    method: req.method,
  });
  if (refusal) return sendError(res, 403, refusal);

  const url = new URL(req.url ?? '/', 'http://localhost');
  const route = `${req.method ?? ''} ${url.pathname}`;

  if (route === 'GET /api/media') {
    try {
      const text = await readFile(join(root, 'src/content/media.json'), 'utf8');
      const { remote } = await readBinding();
      return send(
        res,
        200,
        'application/json; charset=utf-8',
        JSON.stringify(mediaListResponse(text, remote)),
      );
    } catch {
      return sendError(res, 500, 'Could not read src/content/media.json or wrangler.jsonc.');
    }
  }
  if (route === 'POST /api/add') return handleAdd(req, res);
  if (route === 'POST /api/browse') return handleBrowse(req, res);
  if (route === 'POST /api/drop') return handleDrop(req, res);
  if (route === 'POST /api/fetch-thumbnail') return handleFetchThumbnail(req, res);
  if (route === 'GET /api/preview') return handlePreview(req, res, url);

  const asset = req.method === 'GET' ? STATIC_FILES[url.pathname] : undefined;
  if (asset) return send(res, 200, asset.type, await readFile(asset.file, 'utf8'));
  sendError(res, 404, 'Not found.');
}

export default function mediaTool(): AstroIntegration {
  return {
    name: 'media-tool',
    hooks: {
      'astro:server:setup': ({ server, logger }) => {
        server.middlewares.use(PREFIX, (req, res) => {
          handle(req, res).catch(() => {
            if (!res.headersSent) sendError(res, 500, 'Unexpected error.');
            else res.end();
          });
        });
        const port = server.config.server.port ?? 4321;
        logger.info(`Media upload tool (local only): http://localhost:${String(port)}${PREFIX}`);
      },
    },
  };
}
