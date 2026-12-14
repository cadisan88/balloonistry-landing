import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PRODUCT_TAGS,
  SLUG,
  isDateOnly,
  loadProducts,
  mediaRows,
  parseCategory,
  parseFrontMatter,
  parseProductFile,
  productPath,
  saveBodySchema,
  saveProduct,
  serializeProduct,
  slugSchema,
  sortCategories,
  sortProducts,
  splitFrontMatter,
  unknownKeys,
  validateProduct,
  versionOf,
  type ProductFile,
  type ProductInput,
  type ToolContext,
} from '../integrations/product-tool/server';
import type { MediaEntryData } from '../src/lib/media-manifest';

const image = (id: string): MediaEntryData => ({
  id,
  hash: '0123abcd',
  kind: 'image',
  width: 1500,
  height: 1000,
  widths: [160, 320],
  og: true,
});
const video = (id: string): MediaEntryData => ({
  id,
  hash: '0123abcd',
  kind: 'video',
  ext: 'mp4',
  contentType: 'video/mp4',
});

const context: ToolContext = {
  categories: new Set(['balloon-bouquets', 'valentines-collection', 'structures']),
  media: [image('products/a-1'), image('products/a-2'), video('products/v-1')],
};

const full: ProductInput = {
  name: 'Pink: Heart Bouquet',
  price: 65.5,
  categories: ['balloon-bouquets', 'valentines-collection'],
  tags: ['new'],
  images: [{ image: 'products/a-1', alt: 'Pink hearts, gold ribbon' }, { image: 'products/a-2' }],
  featured: true,
  available: false,
  order: 20,
  popularity: 55,
  added: '2026-12-01',
  features: ['TODO: feature from the owner (size)', 'Plain feature'],
  videos: [{ media: 'products/v-1', poster: 'products/a-1' }, { media: 'products/v-1' }],
  options: [
    {
      name: 'Flowers',
      type: 'single',
      choices: [
        { label: 'Artificial', price: 0 },
        { label: 'Fresh', price: 15 },
      ],
    },
  ],
};

const FULL_TEXT = `---
name: 'Pink: Heart Bouquet'
price: 65.5
categories: [balloon-bouquets, valentines-collection]
tags: [new]
images:
  - id: products/a-1
    alt: Pink hearts, gold ribbon
  - products/a-2
featured: true
available: false
order: 20
popularity: 55
added: 2026-12-01
features:
  - 'TODO: feature from the owner (size)'
  - Plain feature
videos:
  - media: products/v-1
    poster: products/a-1
  - media: products/v-1
options:
  - name: Flowers
    type: single
    choices:
      - label: Artificial
        price: 0
      - label: Fresh
        price: 15
---

First paragraph.

Second paragraph.
`;

const minimal: ProductInput = {
  name: 'Cloud',
  categories: ['structures'],
  tags: [],
  images: [{ image: 'products/a-1' }],
  featured: false,
  available: true,
  order: 100,
  popularity: 0,
  features: [],
  videos: [],
  options: [],
};

describe('slug', async () => {
  const { SLUG_PATTERN, slugFromName } = await import('../integrations/product-tool/slug.js');

  it('makes a slug from a name', () => {
    expect(slugFromName('Pink Heart Bouquet')).toBe('pink-heart-bouquet');
    expect(slugFromName('  Café -- Déco & more!  ')).toBe('cafe-deco-more');
    expect(slugFromName('100% Fun')).toBe('100-fun');
    expect(slugFromName('***')).toBe('');
    expect(slugFromName('a'.repeat(100)).length).toBe(80);
    expect(slugFromName('word '.repeat(30))).not.toMatch(/-$/);
  });

  it('validates slugs', () => {
    for (const slug of ['a', 'pink-heart', 'a1-b2', '100-fun']) {
      expect(slugSchema.safeParse(slug).success).toBe(true);
    }
    for (const slug of [
      '',
      'A',
      'a--b',
      '-a',
      'a-',
      'a b',
      'a/b',
      '../a',
      'a.md',
      'a'.repeat(81),
    ]) {
      expect(slugSchema.safeParse(slug).success).toBe(false);
    }
  });

  it('uses the same rule in the browser and on the server', () => {
    expect(SLUG_PATTERN.source).toBe(SLUG.source);
    expect(SLUG_PATTERN.test(slugFromName('Any Name 42!'))).toBe(true);
  });
});

describe('path safety', () => {
  it('keeps the file inside the folder', () => {
    const dir = resolve('some', 'products');
    expect(productPath(dir, 'pink-heart')).toBe(join(dir, 'pink-heart.md'));
    for (const slug of ['..', '../x', '..\\x', 'a/../b', '/etc/passwd', 'C:\\x', 'a/b', '']) {
      expect(() => productPath(dir, slug)).toThrow();
    }
  });
});

describe('front matter', () => {
  it('splits the YAML and the body', () => {
    const { front, body } = splitFrontMatter('---\nname: A\n---\n\nText\n\nMore\n');
    expect(front).toBe('name: A');
    expect(body).toBe('Text\n\nMore');
  });

  it('accepts Windows line endings and a BOM', () => {
    const parsed = parseFrontMatter('\uFEFF---\r\nname: A\r\n---\r\n\r\nText\r\nMore\r\n');
    expect(parsed.data).toEqual({ name: 'A' });
    expect(parsed.body).toBe('Text\nMore');
  });

  it('keeps a --- line inside the body', () => {
    expect(parseFrontMatter('---\nname: A\n---\n\nOne\n\n---\n\nTwo\n').body).toBe(
      'One\n\n---\n\nTwo',
    );
  });

  it('rejects a file without front matter, bad YAML and non-maps', () => {
    expect(() => parseFrontMatter('Just text')).toThrow(/front matter/);
    expect(() => parseFrontMatter('---\nname: [a\n---\n')).toThrow(/YAML/);
    expect(() => parseFrontMatter('---\n- a\n- b\n---\n')).toThrow(/key: value/);
  });

  it('reads the existing product files', () => {
    const text = '---\nname: Cloud\nprice: 40\nadded: 2026-10-01\n---\n\nHello\n';
    const file = parseProductFile('cloud', text);
    expect(file.data).toEqual({ name: 'Cloud', price: 40, added: '2026-10-01' });
    expect(file.body).toBe('Hello');
    expect(file.version).toBe(versionOf(text));
    expect(parseProductFile('bad', 'nope').error).toBeDefined();
    expect(parseProductFile('bad', 'nope').data).toBeNull();
  });
});

describe('version', () => {
  it('is a sha256 of the text', () => {
    expect(versionOf('a')).toBe('ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb');
    expect(versionOf('a')).not.toBe(versionOf('a '));
  });
});

describe('serializer', () => {
  it('writes a full product exactly', () => {
    expect(serializeProduct(full, '\nFirst paragraph.\r\n\r\nSecond paragraph.  \n\n')).toBe(
      FULL_TEXT,
    );
  });

  it('round trips: parse, serialize, parse', () => {
    const first = parseFrontMatter(FULL_TEXT);
    const checked = validateProduct(first.data, context);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    const text = serializeProduct(checked.data, first.body);
    expect(text).toBe(FULL_TEXT);
    expect(parseFrontMatter(text)).toEqual(first);
  });

  it('keeps strings that look like YAML valid', () => {
    const tricky = ['TODO: x', '#hash', 'yes', 'null', '123', "it's", 'a: b: c', '- dash', '{x}'];
    const text = serializeProduct({ ...minimal, name: 'N', features: tricky }, 'Body');
    expect(parseFrontMatter(text).data['features']).toEqual(tricky);
  });

  it('writes a plain id without alt and a mapping with alt, and reads both back', () => {
    const text = serializeProduct(
      {
        ...minimal,
        images: [{ image: 'products/a-1', alt: 'Gold bubble balloon' }, { image: 'products/a-2' }],
      },
      '',
    );
    expect(text).toContain(
      'images:\n  - id: products/a-1\n    alt: Gold bubble balloon\n  - products/a-2\n',
    );
    const again = validateProduct(parseFrontMatter(text).data, context);
    expect(again.ok && again.data.images).toEqual([
      { image: 'products/a-1', alt: 'Gold bubble balloon' },
      { image: 'products/a-2' },
    ]);
  });

  it('leaves out empty values and defaults', () => {
    const text = serializeProduct({ ...minimal, price: undefined }, '');
    expect(text).toBe(
      '---\nname: Cloud\ncategories: [structures]\nimages:\n  - products/a-1\norder: 100\npopularity: 0\n---\n',
    );
    for (const key of [
      'price',
      'tags',
      'featured',
      'available',
      'features',
      'videos',
      'options',
      'added',
    ]) {
      expect(text).not.toContain(`${key}:`);
    }
  });

  it('writes a video without a poster', () => {
    const text = serializeProduct(
      { ...minimal, videos: [{ media: 'products/v-1', poster: '' }] },
      '',
    );
    expect(parseFrontMatter(text).data['videos']).toEqual([{ media: 'products/v-1' }]);
  });

  it('writes the first category first and keeps the order of arrays', () => {
    const text = serializeProduct(
      { ...minimal, categories: ['structures', 'balloon-bouquets'] },
      '',
    );
    expect(text).toContain('categories: [structures, balloon-bouquets]');
  });

  it('keeps unknown keys after the known ones', () => {
    const existing = parseFrontMatter(
      '---\nname: A\nseoTitle: Hello there\nnote: { a: 1 }\nprice: 5\n---\n',
    );
    expect(unknownKeys(existing.data)).toEqual({ seoTitle: 'Hello there', note: { a: 1 } });
    const text = serializeProduct(minimal, '', unknownKeys(existing.data));
    expect(text.indexOf('popularity:')).toBeLessThan(text.indexOf('seoTitle:'));
    expect(parseFrontMatter(text).data).toMatchObject({ seoTitle: 'Hello there', note: { a: 1 } });
  });
});

describe('validation', () => {
  const raw = {
    name: 'A',
    categories: ['structures'],
    images: ['products/a-1'],
    added: '2026-12-01',
  };

  it('accepts valid data and applies the defaults', () => {
    const result = validateProduct(raw, context);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toMatchObject({ order: 100, popularity: 0, available: true, tags: [] });
      expect(result.data.added).toBe('2026-12-01');
    }
  });

  const paths = (data: unknown) => {
    const result = validateProduct(data, context);
    return result.ok ? [] : result.errors.map((error) => error.path);
  };

  it('rejects an unknown category', () => {
    expect(paths({ ...raw, categories: ['nope'] })).toEqual(['categories.0']);
    expect(paths({ ...raw, categories: [] })).toEqual(['categories']);
  });

  it('rejects an unknown media id and a video used as a photo', () => {
    expect(paths({ ...raw, images: ['products/missing'] })).toEqual(['images.0.id']);
    expect(paths({ ...raw, images: ['products/v-1'] })).toEqual(['images.0.id']);
    expect(paths({ ...raw, images: [{ id: 'products/missing', alt: 'x' }] })).toEqual([
      'images.0.id',
    ]);
    const result = validateProduct({ ...raw, images: ['products/v-1'] }, context);
    expect(!result.ok && result.errors[0]?.message).toMatch(/video, not a photo/);
  });

  it('accepts the string form, the object form and a mixed list', () => {
    const images = [
      'products/a-1',
      { id: 'products/a-2', alt: '  Gold balloon  ' },
      { id: 'products/a-1' },
    ];
    const result = validateProduct({ ...raw, images }, context);
    expect(result.ok && result.data.images).toEqual([
      { image: 'products/a-1' },
      { image: 'products/a-2', alt: 'Gold balloon' },
      { image: 'products/a-1' },
    ]);
  });

  it('rejects an empty or too long alt text and unknown keys of a photo', () => {
    expect(paths({ ...raw, images: [{ id: 'products/a-1', alt: '' }] })).toEqual(['images.0.alt']);
    expect(paths({ ...raw, images: [{ id: 'products/a-1', alt: '   ' }] })).toEqual([
      'images.0.alt',
    ]);
    expect(paths({ ...raw, images: [{ id: 'products/a-1', alt: 'x'.repeat(151) }] })).toEqual([
      'images.0.alt',
    ]);
    expect(paths({ ...raw, images: [{ id: 'products/a-1', alt: 'x'.repeat(150) }] })).toEqual([]);
    expect(
      paths({ ...raw, images: ['products/a-1', { id: 'products/a-2', atl: 'typo' }] }),
    ).toEqual(['images.1']);
  });

  it('checks the kind of video and poster ids', () => {
    expect(paths({ ...raw, videos: [{ media: 'products/a-1' }] })).toEqual(['videos.0.media']);
    expect(paths({ ...raw, videos: [{ media: 'products/v-1', poster: 'products/v-1' }] })).toEqual([
      'videos.0.poster',
    ]);
    expect(paths({ ...raw, videos: [{ media: 'products/v-1', poster: 'products/a-2' }] })).toEqual(
      [],
    );
  });

  it('checks the other fields like the build does', () => {
    expect(paths({ ...raw, name: '' })).toEqual(['name']);
    expect(paths({ ...raw, price: 0 })).toEqual(['price']);
    expect(paths({ ...raw, price: -1 })).toEqual(['price']);
    expect(paths({ ...raw, tags: ['sale'] })).toEqual(['tags.0']);
    expect(paths({ ...raw, popularity: 101 })).toEqual(['popularity']);
    expect(paths({ ...raw, order: 1.5 })).toEqual(['order']);
    expect(
      paths({
        ...raw,
        options: Array.from({ length: 7 }, () => ({
          name: 'G',
          type: 'single',
          choices: [{ label: 'x' }],
        })),
      }),
    ).toEqual(['options']);
    expect(
      paths({
        ...raw,
        options: [{ name: 'G', type: 'single', choices: [{ label: 'x', price: -1 }] }],
      }),
    ).toEqual(['options.0.choices.0.price']);
  });

  it('wants the added date as YYYY-MM-DD', () => {
    expect(paths({ ...raw, added: '12/01/2026' })).toEqual(['added']);
    expect(paths({ ...raw, added: '2026-02-30' })).toEqual(['added']);
    expect(paths({ ...raw, added: '2026-12-01T10:00:00Z' })).toEqual(['added']);
    expect(isDateOnly('2028-02-29')).toBe(true);
    expect(isDateOnly('2027-02-29')).toBe(false);
  });

  it('lists every issue', () => {
    expect(paths({ name: '', categories: ['nope'], images: [] })).toEqual([
      'name',
      'categories.0',
      'images',
    ]);
  });

  it('knows the tags', () => {
    expect(PRODUCT_TAGS).toEqual(['new', 'best-seller']);
  });
});

describe('request body', () => {
  const ok = { mode: 'create', slug: 'a-b', data: {}, body: '' };

  it('is strict', () => {
    expect(saveBodySchema.safeParse(ok).success).toBe(true);
    expect(saveBodySchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(saveBodySchema.safeParse({ ...ok, slug: '../a' }).success).toBe(false);
    expect(saveBodySchema.safeParse({ ...ok, mode: 'delete' }).success).toBe(false);
    expect(saveBodySchema.safeParse({ ...ok, body: 'x'.repeat(20_001) }).success).toBe(false);
  });

  it('needs a version for an update', () => {
    expect(saveBodySchema.safeParse({ ...ok, mode: 'update' }).success).toBe(false);
    const version = versionOf('x');
    expect(saveBodySchema.safeParse({ ...ok, mode: 'update', version }).success).toBe(true);
    expect(saveBodySchema.safeParse({ ...ok, mode: 'update', version: 'abc' }).success).toBe(false);
  });
});

describe('sorting', () => {
  const file = (slug: string, data: Record<string, unknown> | null): ProductFile => ({
    slug,
    data,
    body: '',
    version: '',
  });

  it('sorts products by order (default 100), then name', () => {
    const sorted = sortProducts([
      file('c', { name: 'Charlie', order: 5 }),
      file('b', { name: 'Bravo' }),
      file('a', { name: 'alpha', order: 100 }),
      file('z', null),
      file('d', { name: 'Delta', order: 1 }),
    ]);
    expect(sorted.map((row) => row.slug)).toEqual(['d', 'c', 'a', 'b', 'z']);
  });

  it('does not change the input', () => {
    const rows = [file('b', { name: 'B' }), file('a', { name: 'A' })];
    sortProducts(rows);
    expect(rows[0]?.slug).toBe('b');
  });

  it('sorts categories by order, then name', () => {
    const rows = [
      { id: 'c', name: 'Cc', visible: true, order: 100 },
      { id: 'b', name: 'Bb', visible: false, order: 100 },
      { id: 'a', name: 'Aa', visible: true, order: 200 },
      { id: 'd', name: 'Dd', visible: true, order: 1 },
    ];
    expect(sortCategories(rows).map((row) => row.id)).toEqual(['d', 'b', 'c', 'a']);
  });

  it('reads a category file', () => {
    expect(parseCategory('x', '{"name":"X","visible":false,"order":3}')).toEqual({
      id: 'x',
      name: 'X',
      visible: false,
      order: 3,
    });
    expect(parseCategory('x', '{"name":"X"}')).toEqual({
      id: 'x',
      name: 'X',
      visible: true,
      order: 100,
    });
    expect(parseCategory('x', '{"order":1}')).toBeUndefined();
    expect(parseCategory('x', 'nope')).toBeUndefined();
  });

  it('lists media for the page', () => {
    const rows = mediaRows([image('products/a-1'), video('products/v-1')]);
    expect(rows[0]).toEqual({
      id: 'products/a-1',
      kind: 'image',
      hash: '0123abcd',
      width: 1500,
      height: 1000,
      widths: [160, 320],
    });
    expect(rows[1]).toEqual({ id: 'products/v-1', kind: 'video', hash: '0123abcd' });
  });
});

describe('saveProduct', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'balloonistry-products-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const request = (extra: Record<string, unknown> = {}) => ({
    mode: 'create',
    slug: 'pink-heart',
    data: {
      ...full,
      available: true,
      images: [{ id: 'products/a-1', alt: 'Pink hearts, gold ribbon' }, 'products/a-2'],
    },
    body: 'Hello',
    ...extra,
  });

  it('creates a file, atomically, and refuses a second create', async () => {
    const result = await saveProduct(dir, request(), context);
    expect(result.status).toBe(200);
    const text = await readFile(join(dir, 'pink-heart.md'), 'utf8');
    if (result.status === 200) {
      expect(result.body.version).toBe(versionOf(text));
      expect(result.body.url).toBe('/products/pink-heart/');
    }
    expect(await readdir(dir)).toEqual(['pink-heart.md']);

    const again = await saveProduct(dir, request(), context);
    expect(again.status).toBe(409);
    expect(await readFile(join(dir, 'pink-heart.md'), 'utf8')).toBe(text);
    expect(await readdir(dir)).toEqual(['pink-heart.md']);
  });

  it('updates with the right version and keeps unknown keys', async () => {
    const original =
      '---\nname: Old\nseoTitle: Keep me\ncategories: [structures]\nimages: [products/a-1]\n---\n\nOld text\n';
    await writeFile(join(dir, 'pink-heart.md'), original);
    const result = await saveProduct(
      dir,
      request({ mode: 'update', version: versionOf(original) }),
      context,
    );
    expect(result.status).toBe(200);
    const text = await readFile(join(dir, 'pink-heart.md'), 'utf8');
    expect(text).toContain("name: 'Pink: Heart Bouquet'");
    expect(text).toContain('seoTitle: Keep me');
    expect(text.endsWith('\n\nHello\n')).toBe(true);
    expect(await readdir(dir)).toEqual(['pink-heart.md']);
  });

  it('does not write an old imageAlt back', async () => {
    const original =
      '---\nname: Old\nimageAlt: Old text\ncategories: [structures]\nimages: [products/a-1]\n---\n';
    await writeFile(join(dir, 'pink-heart.md'), original);
    const result = await saveProduct(
      dir,
      request({ mode: 'update', version: versionOf(original) }),
      context,
    );
    expect(result.status).toBe(200);
    expect(await readFile(join(dir, 'pink-heart.md'), 'utf8')).not.toContain('imageAlt');
  });

  it('answers 409 for a wrong version and leaves the file alone', async () => {
    const original = '---\nname: Old\n---\n';
    await writeFile(join(dir, 'pink-heart.md'), original);
    const result = await saveProduct(
      dir,
      request({ mode: 'update', version: versionOf('something else') }),
      context,
    );
    expect(result.status).toBe(409);
    expect(await readFile(join(dir, 'pink-heart.md'), 'utf8')).toBe(original);
  });

  it('answers 404 for an update of a missing file', async () => {
    const result = await saveProduct(
      dir,
      request({ mode: 'update', version: versionOf('x') }),
      context,
    );
    expect(result.status).toBe(404);
  });

  it('answers 400 with every issue and writes nothing', async () => {
    const result = await saveProduct(
      dir,
      request({ data: { name: '', categories: ['nope'], images: ['products/missing'] } }),
      context,
    );
    expect(result.status).toBe(400);
    if (result.status === 400) {
      expect(result.body.errors?.map((error) => error.path)).toEqual([
        'name',
        'categories.0',
        'images.0.id',
      ]);
    }
    expect(await readdir(dir)).toEqual([]);
  });

  it('refuses a slug that leaves the folder', async () => {
    for (const slug of ['../evil', '..', 'a/b', 'C:\\evil']) {
      const result = await saveProduct(dir, request({ slug }), context);
      expect(result.status).toBe(400);
    }
    expect(await readdir(dir)).toEqual([]);
  });

  it('lists the files of a folder, sorted, with errors for broken files', async () => {
    await writeFile(join(dir, 'b.md'), '---\nname: Bravo\norder: 2\n---\n\nB\n');
    await writeFile(join(dir, 'a.md'), '---\nname: Alpha\norder: 1\n---\n');
    await writeFile(join(dir, 'broken.md'), 'no front matter');
    await writeFile(join(dir, '_skip.md'), '---\nname: x\n---\n');
    await writeFile(join(dir, 'notes.txt'), 'x');
    const rows = await loadProducts(dir);
    expect(rows.map((row) => row.slug)).toEqual(['a', 'b', 'broken']);
    expect(rows[2]?.error).toBeDefined();
  });
});
