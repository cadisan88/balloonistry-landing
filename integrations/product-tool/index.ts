/**
 * Local-only product form. Served by `astro dev` at /__product-tool and never built:
 * the `astro:server:setup` hook does not run for `astro build`.
 * Runs in the Node dev process and writes src/content/products/<slug>.md.
 */
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';
import { parseMediaBinding, reversedManifest } from '../media-tool/server.ts';
import { checkRequest, contentType, readJson, send, sendError, sendJson } from '../shared/http.ts';
import {
  PRODUCT_TAGS,
  loadCategories,
  loadProducts,
  mediaRows,
  saveProduct,
  type ToolContext,
} from './server.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const here = fileURLToPath(new URL('./', import.meta.url));
const PREFIX = '/__product-tool';

const PRODUCTS_DIR = join(root, 'src/content/products');
const CATEGORIES_DIR = join(root, 'src/content/categories');
const MEDIA_FILE = join(root, 'src/content/media.json');

const STATIC_FILES: Record<string, { file: string; type: string }> = {
  '/': { file: join(here, 'index.html'), type: 'text/html; charset=utf-8' },
  '/app.js': { file: join(here, 'app.js'), type: 'text/javascript; charset=utf-8' },
  '/slug.js': { file: join(here, 'slug.js'), type: 'text/javascript; charset=utf-8' },
  '/style.css': { file: join(here, 'style.css'), type: 'text/css; charset=utf-8' },
  '/tokens.css': { file: join(root, 'src/styles/tokens.css'), type: 'text/css; charset=utf-8' },
};

/** Categories, media and the MEDIA binding, read on every request (the files change while dev runs). */
async function readContext() {
  const [categories, mediaText, wrangler] = await Promise.all([
    loadCategories(CATEGORIES_DIR),
    readFile(MEDIA_FILE, 'utf8'),
    readFile(join(root, 'wrangler.jsonc'), 'utf8'),
  ]);
  return {
    categories,
    media: reversedManifest(mediaText),
    remote: parseMediaBinding(wrangler).remote,
  };
}

async function handleData(res: ServerResponse): Promise<void> {
  try {
    const { categories, media, remote } = await readContext();
    sendJson(res, 200, {
      remote,
      categories,
      tags: PRODUCT_TAGS,
      media: mediaRows(media),
      products: await loadProducts(PRODUCTS_DIR),
    });
  } catch {
    sendError(res, 500, 'Could not read the content files or wrangler.jsonc.');
  }
}

async function handleSave(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (contentType(req) !== 'application/json') return sendError(res, 415, 'Send application/json.');
  let body: unknown;
  try {
    body = await readJson(req, 256 * 1024);
  } catch {
    return sendError(res, 400, 'The body is not valid JSON.');
  }
  let context: ToolContext;
  try {
    const { categories, media } = await readContext();
    context = { categories: new Set(categories.map((row) => row.id)), media };
  } catch {
    return sendError(res, 500, 'Could not read the content files.');
  }
  const result = await saveProduct(PRODUCTS_DIR, body, context);
  // Never log the content of the form. The slug is public (it is the URL).
  if (result.status === 200) console.log(`[product-tool] saved ${result.body.slug}`);
  sendJson(res, result.status, result.body);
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

  if (route === 'GET /api/data') return handleData(res);
  if (route === 'POST /api/save') return handleSave(req, res);

  const asset = req.method === 'GET' ? STATIC_FILES[url.pathname] : undefined;
  if (asset) return send(res, 200, asset.type, await readFile(asset.file, 'utf8'));
  sendError(res, 404, 'Not found.');
}

export default function productTool(): AstroIntegration {
  return {
    name: 'product-tool',
    hooks: {
      'astro:server:setup': ({ server, logger }) => {
        server.middlewares.use(PREFIX, (req, res) => {
          handle(req, res).catch(() => {
            if (!res.headersSent) sendError(res, 500, 'Unexpected error.');
            else res.end();
          });
        });
        const port = server.config.server.port ?? 4321;
        logger.info(`Product tool (local only): http://localhost:${String(port)}${PREFIX}`);
      },
    },
  };
}
