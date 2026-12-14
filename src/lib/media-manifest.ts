/** The shape of src/content/media.json. Used by the `media` collection and by scripts/media.ts. */
import { z } from 'astro/zod';

/** Lowercase path-like id, for example `products/centerpiece-01`. */
export const MEDIA_ID = /^[a-z0-9]+(?:[/-][a-z0-9]+)*$/;

const base = {
  id: z.string().regex(MEDIA_ID, 'Use lowercase letters, digits, "-" and "/" only.'),
  hash: z.string().regex(/^[0-9a-f]{8}$/, 'The hash is 8 hex characters.'),
};

const imageEntry = z.object({
  ...base,
  kind: z.literal('image'),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Ascending, no duplicates. */
  widths: z
    .array(z.number().int().positive())
    .min(1)
    .refine((widths) => widths.every((width, i) => i === 0 || width > (widths[i - 1] ?? 0)), {
      error: 'Widths must be ascending.',
    }),
  og: z.boolean(),
});

const videoEntry = z.object({
  ...base,
  kind: z.literal('video'),
  ext: z.enum(['mp4', 'webm']),
  contentType: z.string().min(1),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});

export const mediaEntry = z.discriminatedUnion('kind', [imageEntry, videoEntry]);
export const mediaManifest = z.array(mediaEntry);

export type MediaEntryData = z.infer<typeof mediaEntry>;
