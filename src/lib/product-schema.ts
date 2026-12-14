/**
 * The fields of a product file (src/content/products/<slug>.md).
 * One source of truth: src/content.config.ts (the build) and integrations/product-tool (the local
 * product form) both call `productSchema`. They differ only in how a category or media id is checked.
 */
import { z } from 'astro/zod';

export const PRODUCT_TAGS = ['new', 'best-seller'] as const;

export const optionChoice = z.object({
  label: z.string().min(1).max(60),
  /** Added to the base price. */
  price: z.number().nonnegative().default(0),
});

export const optionGroup = z.object({
  name: z.string().min(1).max(40),
  /** single = radio (first choice is the default), multiple = checkboxes. */
  type: z.enum(['single', 'multiple']),
  choices: z.array(optionChoice).min(1).max(12),
});

/**
 * @param categoryRef checks one category id
 * @param mediaRef checks one photo id (the product photos)
 * @param refs checks for video ids and poster ids. Both default to `mediaRef`.
 */
export function productSchema<
  C extends z.ZodType,
  M extends z.ZodType,
  V extends z.ZodType = M,
  P extends z.ZodType = M,
>(categoryRef: C, mediaRef: M, refs: { video?: V; poster?: P } = {}) {
  const videoRef = (refs.video ?? mediaRef) as V;
  const posterRef = (refs.poster ?? mediaRef) as P;
  return z.object({
    name: z.string().min(1).max(80),
    /** Shown as "From $X". Missing = "Request a quote". */
    price: z.number().positive().optional(),
    categories: z.array(categoryRef).min(1),
    tags: z.array(z.enum(PRODUCT_TAGS)).default([]),
    /** Media ids of photos. The first image is the main photo. */
    images: z.array(mediaRef).min(1),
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
    videos: z.array(z.object({ media: videoRef, poster: posterRef.optional() })).default([]),
    /** Variations that change the price. */
    options: z.array(optionGroup).max(6).default([]),
  });
}
