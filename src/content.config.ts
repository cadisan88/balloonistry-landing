/**
 * Content collections. See docs/CONTENT_MODEL.md.
 * The file name, without the extension, is the entry id and the URL slug.
 * A mistake in a content file (wrong category, missing photo, bad price) fails the build.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { defineCollection, reference } from 'astro:content';
import { file, glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { FAQ_GROUPS } from './lib/faq';
import { mediaEntry } from './lib/media-manifest';
import { productSchema } from './lib/product-schema';

const CATEGORIES_DIR = './src/content/categories';

/**
 * A reference to a category file that must exist.
 * Astro only logs a warning for an unknown reference, so this check makes the build fail.
 */
const categoryReference = reference('categories').refine(
  (ref) => existsSync(`${CATEGORIES_DIR}/${typeof ref === 'string' ? ref : ref.id}.json`),
  { error: `Unknown category. Use the file name of a category in ${CATEGORIES_DIR}.` },
);

const MEDIA_FILE = './src/content/media.json';

let mediaCache: { mtime: number; ids: Set<string> } | undefined;

/**
 * Ids in the media manifest. Read again whenever the file changes, so `npm run dev` sees
 * media added while it runs. An unreadable file gives an empty list (the media collection
 * reports it).
 */
function mediaIds(): Set<string> {
  try {
    const mtime = statSync(MEDIA_FILE).mtimeMs;
    if (mediaCache?.mtime === mtime) return mediaCache.ids;
    const rows: unknown = JSON.parse(readFileSync(MEDIA_FILE, 'utf8'));
    const ids = Array.isArray(rows) ? rows.map((row: { id?: unknown }) => String(row.id)) : [];
    mediaCache = { mtime, ids: new Set(ids) };
    return mediaCache.ids;
  } catch {
    return new Set();
  }
}

/**
 * A reference to a photo or video of the media manifest (src/content/media.json).
 * Astro only logs a warning for an unknown reference, so this check makes the build fail.
 */
const mediaReference = reference('media').refine(
  (ref) => mediaIds().has(typeof ref === 'string' ? ref : ref.id),
  {
    error: `Unknown media id. Add the file with "npm run media -- add" first (see ${MEDIA_FILE}).`,
  },
);

/** Photos and videos in the private R2 bucket. See docs/ARCHITECTURE.md section 6. */
const media = defineCollection({
  loader: file(MEDIA_FILE),
  schema: mediaEntry,
});

const categories = defineCollection({
  loader: glob({ pattern: '*.json', base: CATEGORIES_DIR }),
  schema: z.object({
    name: z.string().min(1).max(60),
    description: z.string().max(300).optional(),
    /** Tile photo: a media id. */
    image: mediaReference.optional(),
    order: z.number().int().default(100),
    /** false = hidden everywhere (seasonal). */
    visible: z.boolean().default(true),
  }),
});

const products = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/products' }),
  // The fields are in src/lib/product-schema.ts (shared with the local product tool).
  // `images` entries are ids or { id, alt }. Changing the shape needs an edit here so Astro drops its cache.
  schema: productSchema(categoryReference, mediaReference),
});

const faq = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/faq' }),
  schema: z.object({
    question: z.string().min(1),
    group: z.enum(FAQ_GROUPS),
    order: z.number().int().default(100),
  }),
});

const pages = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/pages' }),
  schema: z.object({
    title: z.string().min(1),
    description: z.string().min(1),
  }),
});

const policies = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/policies' }),
  schema: z.object({
    title: z.string().min(1),
    updated: z.coerce.date(),
  }),
});

const testimonials = defineCollection({
  loader: file('./src/content/testimonials.json'),
  schema: z.object({
    /** Customer name. */
    name: z.string().min(1),
    city: z.string().min(1).optional(),
    /** The review text. */
    message: z.string().min(1),
    /** Media id of the photo. */
    image: mediaReference,
    /** Shown first in the carousel. */
    featured: z.boolean().default(false),
  }),
});

/** One photo of a gallery. The order of the file is the order on the page. */
const galleryPhoto = z.object({
  /** Describes what the photo shows. */
  alt: z.string().min(1),
  /** Media id of the photo. */
  image: mediaReference,
  /** Optional crop on the full gallery page: width divided by height, e.g. 0.75. */
  ratio: z.number().positive().optional(),
});

const eventsGallery = defineCollection({
  loader: file('./src/content/events-gallery.json'),
  schema: galleryPhoto,
});

const corporateGallery = defineCollection({
  loader: file('./src/content/corporate-gallery.json'),
  schema: galleryPhoto,
});

/** Text shared by every product page. */
const productInfo = defineCollection({
  loader: file('./src/content/product-info.json'),
  schema: z.object({
    shipping: z.string().min(1),
    returns: z.string().min(1),
  }),
});

export const collections = {
  media,
  categories,
  products,
  faq,
  pages,
  policies,
  testimonials,
  eventsGallery,
  corporateGallery,
  productInfo,
};
