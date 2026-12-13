/**
 * Content collections. See docs/CONTENT_MODEL.md.
 * The file name, without the extension, is the entry id and the URL slug.
 * A mistake in a content file (wrong category, missing photo, bad price) fails the build.
 */
import { existsSync, readFileSync } from 'node:fs';
import { defineCollection, reference } from 'astro:content';
import { file, glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { FAQ_GROUPS } from './lib/faq';
import { mediaEntry } from './lib/media-manifest';

export const PRODUCT_TAGS = ['new', 'best-seller'] as const;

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

/** Ids in the media manifest, read once. An unreadable file gives an empty list (the media collection reports it). */
const mediaIds = new Set<string>(
  (() => {
    try {
      const rows: unknown = JSON.parse(readFileSync(MEDIA_FILE, 'utf8'));
      return Array.isArray(rows) ? rows.map((row: { id?: unknown }) => String(row.id)) : [];
    } catch {
      return [];
    }
  })(),
);

/**
 * A reference to a photo or video of the media manifest (src/content/media.json).
 * Astro only logs a warning for an unknown reference, so this check makes the build fail.
 */
const mediaReference = reference('media').refine(
  (ref) => mediaIds.has(typeof ref === 'string' ? ref : ref.id),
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

const optionChoice = z.object({
  label: z.string().min(1).max(60),
  /** Added to the base price. */
  price: z.number().nonnegative().default(0),
});

const optionGroup = z.object({
  name: z.string().min(1).max(40),
  /** single = radio (first choice is the default), multiple = checkboxes. */
  type: z.enum(['single', 'multiple']),
  choices: z.array(optionChoice).min(1).max(12),
});

const products = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/products' }),
  schema: z.object({
    name: z.string().min(1).max(80),
    /** Shown as "From $X". Missing = "Request a quote". */
    price: z.number().positive().optional(),
    categories: z.array(categoryReference).min(1),
    tags: z.array(z.enum(PRODUCT_TAGS)).default([]),
    /** Media ids of photos. The first image is the main photo. */
    images: z.array(mediaReference).min(1),
    /** Default: the product name. */
    imageAlt: z.string().max(150).optional(),
    /** Shown on the home page. */
    featured: z.boolean().default(false),
    /** false = hidden everywhere. */
    available: z.boolean().default(true),
    order: z.number().int().default(100),
    /** 0-100, higher = more popular. Used by "Most popular". */
    popularity: z.number().int().min(0).max(100).default(0),
    /** Date the product was added. Used by "Newest". Missing sorts last. */
    added: z.coerce.date().optional(),
    /** Bullet list in the Features section. */
    features: z.array(z.string().min(1)).default([]),
    /** Optional videos: a media id and an optional poster photo (a media id). */
    videos: z
      .array(z.object({ media: mediaReference, poster: mediaReference.optional() }))
      .default([]),
    /** Variations that change the price. */
    options: z.array(optionGroup).max(6).default([]),
  }),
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
