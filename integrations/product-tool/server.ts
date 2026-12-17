/**
 * Pure helpers (and the file writer) of the local product tool, see integrations/product-tool/index.ts.
 * Reads and writes src/content/products/<slug>.md. Everything here is unit tested.
 */
import { createHash, randomBytes } from 'node:crypto';
import { link, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { z } from 'astro/zod';
import { Document, isSeq, parse } from 'yaml';
import type { MediaEntryData } from '../../src/lib/media-manifest.ts';
import { PRODUCT_TAGS, productSchema } from '../../src/lib/product-schema.ts';

export { PRODUCT_TAGS };

// ---------------------------------------------------------------------------
// Slug

/** Same rule as SLUG_PATTERN in slug.js (a test checks they agree). */
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SLUG_MAX = 80;

export const slugSchema = z
  .string()
  .max(SLUG_MAX, `Use at most ${String(SLUG_MAX)} characters.`)
  .regex(SLUG, 'Use lowercase letters, digits and single "-" only.');

const PRODUCT_FILE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;

/** The absolute path of a product file. Throws when the slug is not a valid slug or would leave `dir`. */
export function productPath(dir: string, slug: string): string {
  slugSchema.parse(slug);
  const base = resolve(dir);
  const target = resolve(base, `${slug}.md`);
  if (dirname(target) !== base || !target.startsWith(base + sep)) {
    throw new Error('The slug points outside the products folder.');
  }
  return target;
}

// ---------------------------------------------------------------------------
// Reading files

/** SHA-256 of the file text. The page sends it back to detect a file that changed on disk. */
export function versionOf(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const FRONT_MATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Splits a product file into the YAML text and the Markdown body (trimmed). Throws when there is no front matter. */
export function splitFrontMatter(text: string): { front: string; body: string } {
  const match = FRONT_MATTER.exec(text.replace(/^\uFEFF/, ''));
  if (!match) throw new Error('The file does not start with a front matter block (---).');
  const body = text
    .replace(/^\uFEFF/, '')
    .slice(match[0].length)
    .replace(/\r\n/g, '\n')
    .trim();
  return { front: match[1] ?? '', body };
}

/** Parses the front matter. Throws a short message when it is not a YAML map. */
export function parseFrontMatter(text: string): { data: Record<string, unknown>; body: string } {
  const { front, body } = splitFrontMatter(text);
  let data: unknown;
  try {
    data = parse(front);
  } catch (error) {
    const first = (error instanceof Error ? error.message : 'Invalid YAML.').split('\n')[0];
    throw new Error(`The front matter is not valid YAML: ${first ?? ''}`, { cause: error });
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error('The front matter must be a list of "key: value" lines.');
  }
  return { data: data as Record<string, unknown>, body };
}

export interface ProductFile {
  slug: string;
  /** The parsed front matter as written in the file (not validated). null when the file does not parse. */
  data: Record<string, unknown> | null;
  body: string;
  version: string;
  error?: string;
}

export function parseProductFile(slug: string, text: string): ProductFile {
  const version = versionOf(text);
  try {
    return { slug, version, ...parseFrontMatter(text) };
  } catch (error) {
    return { slug, version, data: null, body: '', error: (error as Error).message };
  }
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function nameOf(file: ProductFile): string {
  const name = file.data?.['name'];
  return typeof name === 'string' && name !== '' ? name : file.slug;
}

/** Sorts by `order` (default 100), then by name, then by slug. Returns a new array. */
export function sortProducts(files: readonly ProductFile[]): ProductFile[] {
  return [...files].sort(
    (a, b) =>
      numberOr(a.data?.['order'], 100) - numberOr(b.data?.['order'], 100) ||
      nameOf(a).localeCompare(nameOf(b), 'en') ||
      a.slug.localeCompare(b.slug, 'en'),
  );
}

/** Every product file of a folder, sorted. Files with a bad front matter are listed with an `error`. */
export async function loadProducts(dir: string): Promise<ProductFile[]> {
  const names = (await readdir(dir)).filter((name) => PRODUCT_FILE.test(name));
  const files = await Promise.all(
    names.map(async (name) => {
      const slug = PRODUCT_FILE.exec(name)?.[1] ?? name;
      return parseProductFile(slug, await readFile(resolve(dir, name), 'utf8'));
    }),
  );
  return sortProducts(files);
}

// ---------------------------------------------------------------------------
// Categories

export interface CategoryRow {
  id: string;
  name: string;
  visible: boolean;
  order: number;
}

const categoryFile = z.looseObject({
  name: z.string().min(1),
  order: z.number().default(100),
  visible: z.boolean().default(true),
});

/** One category file as a row, or undefined when it is not valid JSON of the right shape. */
export function parseCategory(id: string, text: string): CategoryRow | undefined {
  try {
    const parsed = categoryFile.safeParse(JSON.parse(text));
    if (!parsed.success) return undefined;
    const { name, order, visible } = parsed.data;
    return { id, name, visible, order };
  } catch {
    return undefined;
  }
}

/** Sorted by order, then name. */
export function sortCategories(rows: readonly CategoryRow[]): CategoryRow[] {
  return [...rows].sort(
    (a, b) => a.order - b.order || a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id),
  );
}

export async function loadCategories(dir: string): Promise<CategoryRow[]> {
  const names = (await readdir(dir)).filter((name) => /^[a-z0-9-]+\.json$/.test(name));
  const rows = await Promise.all(
    names.map(async (name) =>
      parseCategory(name.slice(0, -'.json'.length), await readFile(resolve(dir, name), 'utf8')),
    ),
  );
  return sortCategories(rows.filter((row): row is CategoryRow => row !== undefined));
}

// ---------------------------------------------------------------------------
// Media list for the page

export interface MediaRow {
  id: string;
  kind: 'image' | 'video';
  hash: string;
  width?: number;
  height?: number;
  widths?: number[];
}

/** The entries of the manifest as the page needs them. Keeps the order it is given. */
export function mediaRows(entries: readonly MediaEntryData[]): MediaRow[] {
  return entries.map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    hash: entry.hash,
    ...(entry.width === undefined ? {} : { width: entry.width }),
    ...(entry.height === undefined ? {} : { height: entry.height }),
    ...(entry.kind === 'image' ? { widths: entry.widths } : {}),
  }));
}

// ---------------------------------------------------------------------------
// Validation

export interface FieldError {
  /** Dotted path in `data`, for example `images.0` or `options.1.choices.0.price`. */
  path: string;
  message: string;
}

export function toErrors(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): FieldError[] {
  return issues.map((issue) => ({
    path: issue.path.map((part) => String(part)).join('.'),
    message: issue.message,
  }));
}

export interface ToolContext {
  /** File names (without .json) in src/content/categories. */
  categories: ReadonlySet<string>;
  /** Entries of src/content/media.json. */
  media: readonly MediaEntryData[];
}

/**
 * The shared product schema (src/lib/product-schema.ts) with checks against the category files and
 * media.json: photo ids must be photos, video ids videos, poster ids photos.
 */
export function productToolSchema(context: ToolContext) {
  const kinds = new Map(context.media.map((entry) => [entry.id, entry.kind]));
  const media = (kind: 'image' | 'video') =>
    z.string().superRefine((id, ctx) => {
      const found = kinds.get(id);
      if (found === kind) return;
      ctx.addIssue({
        code: 'custom',
        message:
          found === undefined
            ? 'Unknown media id. Upload it with the media tool first.'
            : `This media id is a ${found}, not a ${kind === 'image' ? 'photo' : 'video'}.`,
      });
    });
  const category = z
    .string()
    .refine((id) => context.categories.has(id), { error: 'Unknown category.' });
  return productSchema(category, media('image'), { video: media('video'), poster: media('image') });
}

export type ProductData = z.output<ReturnType<typeof productToolSchema>>;

/** The validated fields, with `added` kept as the `YYYY-MM-DD` text. */
export type ProductInput = Omit<ProductData, 'added'> & { added?: string | undefined };

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written as YYYY-MM-DD. */
export function isDateOnly(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_ONLY.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

export type Validation = { ok: true; data: ProductInput } | { ok: false; errors: FieldError[] };

/** Validates the `data` of a save request. */
export function validateProduct(raw: unknown, context: ToolContext): Validation {
  const parsed = productToolSchema(context).safeParse(raw);
  const errors = parsed.success ? [] : toErrors(parsed.error.issues);
  const added =
    typeof raw === 'object' && raw !== null ? (raw as { added?: unknown }).added : undefined;
  if (added !== undefined && !isDateOnly(added)) {
    // The shared schema accepts any date text; the file always uses YYYY-MM-DD.
    if (!errors.some((error) => error.path === 'added')) {
      errors.push({ path: 'added', message: 'Use a date like 2026-11-15.' });
    }
  }
  if (!parsed.success || errors.length > 0) return { ok: false, errors };
  const { added: _coerced, ...rest } = parsed.data;
  void _coerced;
  return { ok: true, data: { ...rest, added: added as string | undefined } };
}

// ---------------------------------------------------------------------------
// Writing files

/** Keys the form writes, in file order. Any other key of an existing file is kept after these. */
export const KNOWN_KEYS = [
  'name',
  'price',
  'categories',
  'tags',
  'images',
  'featured',
  'available',
  'order',
  'popularity',
  'added',
  'features',
  'videos',
  'options',
] as const;

/** The keys of an existing file that the form does not know. */
export function unknownKeys(data: Record<string, unknown>): Record<string, unknown> {
  // `imageAlt` is the old single alt text: the page moves it into images[0].alt, so it is not kept
  const known = new Set<string>([...KNOWN_KEYS, 'imageAlt']);
  return Object.fromEntries(Object.entries(data).filter(([key]) => !known.has(key)));
}

/**
 * The text of a product file. Default values are left out (see CONTENT_GUIDE.md section 4).
 * `extra` holds the unknown keys of the existing file; they come after the known ones.
 */
export function serializeProduct(
  input: ProductInput,
  body: string,
  extra: Record<string, unknown> = {},
): string {
  const out: Record<string, unknown> = { name: input.name };
  if (input.price !== undefined) out['price'] = input.price;
  out['categories'] = input.categories;
  if (input.tags.length > 0) out['tags'] = input.tags;
  // A plain id when the photo has no alt text, else `{ id, alt }`
  out['images'] = input.images.map((photo) =>
    photo.alt === undefined ? photo.image : { id: photo.image, alt: photo.alt },
  );
  if (input.featured) out['featured'] = true;
  if (!input.available) out['available'] = false;
  out['order'] = input.order;
  out['popularity'] = input.popularity;
  if (input.added !== undefined) out['added'] = input.added;
  if (input.features.length > 0) out['features'] = input.features;
  if (input.videos.length > 0) {
    out['videos'] = input.videos.map((video) => ({
      media: video.media,
      ...(video.poster ? { poster: video.poster } : {}),
    }));
  }
  if (input.options.length > 0) {
    out['options'] = input.options.map((group) => ({
      name: group.name,
      type: group.type,
      choices: group.choices.map((choice) => ({ label: choice.label, price: choice.price })),
    }));
  }
  for (const [key, value] of Object.entries(extra)) out[key] = value;

  const doc = new Document(out);
  for (const key of ['categories', 'tags']) {
    const node = doc.get(key, true);
    if (isSeq(node)) node.flow = true;
  }
  const yaml = doc.toString({ lineWidth: 0, singleQuote: true, flowCollectionPadding: false });
  const text = body.replace(/\r\n/g, '\n').trim();
  return `---\n${yaml}---\n${text === '' ? '' : `\n${text}\n`}`;
}

export const saveBodySchema = z
  .strictObject({
    mode: z.enum(['create', 'update']),
    slug: slugSchema,
    /** SHA-256 of the file the page loaded. Required for update. */
    version: z
      .string()
      .regex(/^[0-9a-f]{64}$/, 'Bad version.')
      .optional(),
    data: z.record(z.string(), z.unknown()),
    body: z.string().max(20_000, 'The description is too long.'),
  })
  .refine((value) => value.mode === 'create' || value.version !== undefined, {
    path: ['version'],
    error: 'An update needs the version of the file.',
  });

export type SaveResult =
  | { status: 200; body: { ok: true; slug: string; version: string; url: string } }
  | { status: 400 | 404 | 409 | 500; body: { error: string; errors?: FieldError[] } };

function failure(status: 400 | 404 | 409 | 500, error: string, errors?: FieldError[]): SaveResult {
  return { status, body: errors ? { error, errors } : { error } };
}

function isCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code;
}

/**
 * Checks a save request and writes the file (to a temp file, then renamed over the target).
 * `input` is the parsed JSON body. Never throws for bad input.
 */
export async function saveProduct(
  dir: string,
  input: unknown,
  context: ToolContext,
): Promise<SaveResult> {
  const request = saveBodySchema.safeParse(input);
  if (!request.success) {
    return failure(400, 'The form data is not valid.', toErrors(request.error.issues));
  }
  const { mode, slug, version, body } = request.data;
  const target = productPath(dir, slug);

  let extra: Record<string, unknown> = {};
  if (mode === 'update') {
    let current: string;
    try {
      current = await readFile(target, 'utf8');
    } catch (error) {
      if (isCode(error, 'ENOENT')) return failure(404, 'This product file does not exist.');
      throw error;
    }
    if (versionOf(current) !== version) {
      return failure(409, 'The file changed on disk since you opened it. Reload.');
    }
    try {
      extra = unknownKeys(parseFrontMatter(current).data);
    } catch (error) {
      return failure(400, `The existing file cannot be read: ${(error as Error).message}`);
    }
  }

  const checked = validateProduct(request.data.data, context);
  if (!checked.ok) return failure(400, 'Fix the fields marked below.', checked.errors);

  const text = serializeProduct(checked.data, body, extra);
  const temp = resolve(dir, `.${slug}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    await writeFile(temp, text, { encoding: 'utf8', flag: 'wx' });
    if (mode === 'create') await link(temp, target);
    else await rename(temp, target);
  } catch (error) {
    if (isCode(error, 'EEXIST')) {
      return failure(409, 'A product with this slug exists already. Use Update on it.');
    }
    throw error;
  } finally {
    await rm(temp, { force: true });
  }
  return {
    status: 200,
    body: { ok: true, slug, version: versionOf(text), url: `/products/${slug}/` },
  };
}
