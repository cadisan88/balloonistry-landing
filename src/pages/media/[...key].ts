/**
 * On-demand route that serves images and video from the private R2 bucket (binding MEDIA).
 * All logic lives in src/lib/media.ts. Responses are kept in the Workers edge cache.
 */
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { handleMedia, type MediaCache } from '../../lib/media';

export const prerender = false;

export const ALL: APIRoute = ({ params, request, locals }) => {
  // The edge cache does not exist in every runtime (for example Node), so check first
  // (`default` is a Workers extension that the DOM types do not know.)
  const cache =
    typeof caches === 'undefined'
      ? undefined
      : (caches as unknown as { default: MediaCache }).default;
  // The Cloudflare adapter puts the execution context in locals.cfContext
  const ctx = locals.cfContext;
  return handleMedia(params.key, request, env.MEDIA, {
    cache,
    waitUntil: ctx ? (promise) => ctx.waitUntil(promise) : undefined,
  });
};
