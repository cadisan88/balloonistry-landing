/**
 * Request security and response helpers shared by the local dev tools
 * (integrations/media-tool and integrations/product-tool).
 * Pure checks first (unit tested), then small helpers for node:http.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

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

export interface RequestInfo {
  remoteAddress: string | undefined;
  host: string | undefined;
  origin: string | undefined;
  method: string | undefined;
}

/** Returns an error message when the request must be refused, otherwise undefined. */
export function checkRequest(info: RequestInfo): string | undefined {
  if (!isLoopback(info.remoteAddress)) return 'Only this computer may use this tool.';
  if (!isAllowedHost(info.host)) return 'Unexpected Host header.';
  if (info.method === 'POST' && !isSameOrigin(info.origin, info.host)) {
    return 'Unexpected Origin header.';
  }
  return undefined;
}

/** Only a request made by a page of this same origin (Sec-Fetch-Site) may read private data. */
export function isSameOriginFetch(secFetchSite: string | undefined): boolean {
  return secFetchSite === 'same-origin';
}

export function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** The media type of the request, without parameters. */
export function contentType(req: IncomingMessage): string | undefined {
  return (req.headers['content-type'] ?? '').split(';')[0]?.trim();
}

export function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(body));
}

export function sendError(res: ServerResponse, status: number, message: string): void {
  sendJson(res, status, { error: message });
}

/** Reads and parses a JSON body. Throws when it is larger than `limit` bytes or not JSON. */
export async function readJson(req: IncomingMessage, limit = 64 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new Error('The request body is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
