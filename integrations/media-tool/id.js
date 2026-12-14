// Pure id helpers of the media tool form. Used by app.js (browser) and tests.

export const FOLDERS = ['products', 'events', 'corporate', 'testimonials', 'heroes', 'categories'];

/** The name part of an id: lowercase letters, digits, - and / (sub-folders). */
export const NAME_PATTERN = /^[a-z0-9]+(?:[/-][a-z0-9]+)*$/;

/**
 * @param {string} folder
 * @param {string} name
 * @returns {string} the full id, or '' while the name is empty
 */
export function buildId(folder, name) {
  const trimmed = name.trim();
  return trimmed ? `${folder}/${trimmed}` : '';
}

/**
 * Splits an id at the first "/". Returns null when the folder is not one of FOLDERS.
 * @param {string} id
 * @returns {{ folder: string, name: string } | null}
 */
export function splitId(id) {
  const index = id.indexOf('/');
  if (index < 0) return null;
  const folder = id.slice(0, index);
  if (!FOLDERS.includes(folder)) return null;
  return { folder, name: id.slice(index + 1) };
}

/**
 * Suggests a name from a file path or name: lowercase, runs of other characters become "-".
 * @param {string} path
 * @returns {string}
 */
export function suggestName(path) {
  const file = path.split(/[\\/]/).pop() ?? '';
  const base = file.replace(/\.[^.]*$/, '').toLowerCase();
  return base.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
