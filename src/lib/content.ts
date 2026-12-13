/**
 * Loads the collections and applies the display rules from catalog.ts.
 * Pages use these helpers and never filter products or categories themselves.
 */
import { getCollection, getEntry, type CollectionEntry } from 'astro:content';
import * as catalog from './catalog';

export type Product = CollectionEntry<'products'>;
export type Category = CollectionEntry<'categories'>;
export type MediaEntry = CollectionEntry<'media'>;
/** A media entry that is a photo. */
export type ImageEntry = MediaEntry & { data: Extract<MediaEntry['data'], { kind: 'image' }> };
/** A media entry that is a video. */
export type VideoEntry = MediaEntry & { data: Extract<MediaEntry['data'], { kind: 'video' }> };

/** A reference to a media entry, as the content schemas store it. */
export type MediaRef = { collection: 'media'; id: string };

/** Returns the entry if it is a photo. Throws a clear error otherwise (for example a video id used as a photo). */
export function asImage(entry: MediaEntry): ImageEntry {
  if (entry.data.kind !== 'image') {
    throw new Error(`Media "${entry.id}" is a ${entry.data.kind}, but a photo is needed here.`);
  }
  return entry as ImageEntry;
}

/** Returns the entry if it is a video. Throws a clear error otherwise. */
export function asVideo(entry: MediaEntry): VideoEntry {
  if (entry.data.kind !== 'video') {
    throw new Error(`Media "${entry.id}" is a ${entry.data.kind}, but a video is needed here.`);
  }
  return entry as VideoEntry;
}

async function getMedia(ref: MediaRef): Promise<MediaEntry> {
  const entry = await getEntry(ref);
  if (!entry) throw new Error(`Unknown media id "${ref.id}". Check src/content/media.json.`);
  return entry;
}

/** The photo a content file refers to. */
export async function getImageMedia(ref: MediaRef): Promise<ImageEntry> {
  return asImage(await getMedia(ref));
}

/** The video a content file refers to. */
export async function getVideoMedia(ref: MediaRef): Promise<VideoEntry> {
  return asVideo(await getMedia(ref));
}

async function load() {
  const [products, categories] = await Promise.all([
    getCollection('products'),
    getCollection('categories'),
  ]);
  return { products, categories };
}

/** Visible categories, sorted. */
export async function getVisibleCategories(): Promise<Category[]> {
  return catalog.visibleCategories(await getCollection('categories'));
}

/** Every product that has a page (`available: true`). */
export async function getAvailableProducts(): Promise<Product[]> {
  return catalog.availableProducts(await getCollection('products'));
}

/** Products shown in lists and in the sitemap. */
export async function getListedProducts(): Promise<Product[]> {
  const { products, categories } = await load();
  return catalog.listedProducts(products, categories);
}

export async function getProductsInCategory(categoryId: string): Promise<Product[]> {
  const { products, categories } = await load();
  return catalog.productsInCategory(products, categories, categoryId);
}

export async function getFeaturedProducts(): Promise<Product[]> {
  const { products, categories } = await load();
  return catalog.featuredProducts(products, categories);
}

export async function getRelatedProducts(product: Product): Promise<Product[]> {
  const { products, categories } = await load();
  return catalog.relatedProducts(product, products, categories);
}

/** The product's visible categories, for the category links on the product page. */
export async function getCategoriesOf(product: Product): Promise<Category[]> {
  const categories = await getCollection('categories');
  const ids = catalog.visibleCategoryIdsOf(product, categories);
  return ids.flatMap((id) => categories.find((category) => category.id === id) ?? []);
}

/** Shipping and returns text shown on every product page. */
export async function getProductInfo(): Promise<{ shipping: string; returns: string }> {
  const entry = await getEntry('productInfo', 'default');
  return { shipping: entry?.data.shipping ?? '', returns: entry?.data.returns ?? '' };
}

/** One photo of the Events or Corporate gallery. */
export interface GalleryPhoto {
  image: ImageEntry;
  /** Describes what the photo shows. */
  alt: string;
  /** Optional crop for the masonry gallery page: width divided by height. Default: the original. */
  ratio?: number;
}

/** Event decor photos, in the order of src/content/events-gallery.json. */
export async function getEventsGallery(): Promise<GalleryPhoto[]> {
  return resolveGallery(await getCollection('eventsGallery'));
}

/** Corporate decor photos, in the order of src/content/corporate-gallery.json. */
export async function getCorporateGallery(): Promise<GalleryPhoto[]> {
  return resolveGallery(await getCollection('corporateGallery'));
}

async function resolveGallery(
  entries: { data: { alt: string; image: MediaRef; ratio?: number | undefined } }[],
): Promise<GalleryPhoto[]> {
  return Promise.all(
    entries.map(async ({ data }) => ({
      image: await getImageMedia(data.image),
      alt: data.alt,
      ...(data.ratio === undefined ? {} : { ratio: data.ratio }),
    })),
  );
}
