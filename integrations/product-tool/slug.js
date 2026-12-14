// Pure slug helpers of the product tool form. Used by app.js (browser) and tests.

/** A product slug: lowercase words joined by single "-". It is the file name and the URL. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const SLUG_MAX = 80;

/**
 * Suggests a slug from a product name: lowercase, runs of other characters become "-".
 * Accents are removed first ("Café" gives "cafe").
 * @param {string} name
 * @returns {string}
 */
export function slugFromName(name) {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '');
}
