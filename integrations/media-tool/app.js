// Browser script of the local media tool. Plain JS, no build step.

import { FOLDERS, NAME_PATTERN, buildId, splitId, suggestName } from './id.js';

const MEDIA_ID = /^[a-z0-9]+(?:[/-][a-z0-9]+)*$/;
const BASE = '/__media-tool';

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @returns {T}
 */
function byId(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return /** @type {T} */ (element);
}

const form = /** @type {HTMLFormElement} */ (byId('form'));
const browse = /** @type {HTMLButtonElement} */ (byId('browse'));
const clear = /** @type {HTMLButtonElement} */ (byId('clear'));
const pathInput = /** @type {HTMLInputElement} */ (byId('path'));
const idInput = /** @type {HTMLInputElement} */ (byId('id'));
const idFull = byId('id-full');
const folderRadios = /** @type {HTMLInputElement[]} */ ([
  ...document.querySelectorAll('input[name="folder"]'),
]);
const localOnly = /** @type {HTMLInputElement} */ (byId('localOnly'));
const force = /** @type {HTMLInputElement} */ (byId('force'));
const forceNote = byId('force-note');
const og = /** @type {HTMLInputElement} */ (byId('og'));
const command = byId('command');
const submit = /** @type {HTMLButtonElement} */ (byId('submit'));
const message = byId('message');
const output = byId('output');
const list = byId('list');
const listStatus = byId('list-status');
const listNote = byId('list-note');
const previewBox = byId('preview-box');
const previewCaption = byId('preview-caption');
const previewError = byId('preview-error');

const PREVIEW_PATH = /^(?:[a-zA-Z]:[\\/]|\\\\|\/).*\.(?:jpe?g|png|webp|avif|tiff?|gif|mp4|webm)$/i;
const VIDEO_PATH = /\.(?:mp4|webm)$/i;

/** @type {{ id: string, kind: string, hash: string, width?: number, height?: number, widths?: number[], og?: boolean, ext?: string }[]} */
let entries = [];
/** true when the MEDIA binding in wrangler.jsonc has "remote": true. */
let remote = false;
/** The entry chosen with "Update" (its current version shows while the path is empty). */
let current = null;
let running = false;
let idEdited = false;

function folder() {
  return folderRadios.find((radio) => radio.checked)?.value ?? FOLDERS[0];
}

/** @param {string} value */
function setFolder(value) {
  for (const radio of folderRadios) radio.checked = radio.value === value;
}

/** The full id, "<folder>/<name>", or '' while the name is empty. */
function fullId() {
  return buildId(folder(), idInput.value);
}

function exists() {
  return entries.some((entry) => entry.id === fullId());
}

function updateCommand() {
  const source = pathInput.value.trim() || '<file>';
  const id = fullId() || '<id>';
  idFull.textContent = `Id: ${fullId() || '<folder>/<name>'}`;
  const flags = [
    localOnly.checked ? ' --local-only' : '',
    force.checked ? ' --force' : '',
    og.checked ? '' : ' --no-og',
  ].join('');
  command.textContent = `npm run media -- add "${source}" ${id}${flags}`;
}

function updateExisting() {
  const found = exists();
  forceNote.hidden = !found;
  if (found) force.checked = true;
  updateCommand();
}

/** Suggests a name from the file name while the name was not typed by hand. */
function suggestId() {
  if (idEdited && idInput.value.trim()) return;
  const name = suggestName(pathInput.value.trim());
  if (name) idInput.value = name;
  idEdited = false;
}

let previewTimer = 0;
/** Counts preview changes, so a late image error never touches a newer preview. */
let previewRun = 0;

pathInput.addEventListener('input', () => {
  // A pasted or typed path suggests a name too, unless the user wrote one
  suggestId();
  updateExisting();
  clearTimeout(previewTimer);
  previewTimer = setTimeout(refreshPreview, 400);
});
idInput.addEventListener('input', () => {
  idEdited = true;
  updateExisting();
});
for (const box of [localOnly, force, og]) box.addEventListener('change', updateCommand);
for (const radio of folderRadios) radio.addEventListener('change', updateExisting);

browse.addEventListener('click', async () => {
  browse.disabled = true;
  say('', '');
  try {
    const response = await fetch(`${BASE}/api/browse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      say(body.error ?? `Request failed (${response.status}).`, 'error');
      return;
    }
    if (typeof body.path !== 'string') return; // cancelled
    usePath(body.path);
  } catch (error) {
    say(`Request failed: ${error instanceof Error ? error.message : 'unknown error'}`, 'error');
  } finally {
    browse.disabled = false;
  }
});

/** Uses a path that came from Browse or a drop, as if it was typed. */
function usePath(/** @type {string} */ path) {
  pathInput.value = path;
  suggestId();
  updateExisting();
  clearTimeout(previewTimer);
  refreshPreview();
}

// Drag and drop: browsers hide where a dropped file lives, so the file is sent to the dev
// server, which saves it in a temporary folder and answers with that path.
const drop = byId('drop');
let dragDepth = 0;

/** @param {DragEvent} event */
function hasFiles(event) {
  return event.dataTransfer?.types.includes('Files') ?? false;
}

window.addEventListener('dragenter', (event) => {
  if (!hasFiles(event)) return;
  dragDepth++;
  drop.dataset.state = 'over';
});
window.addEventListener('dragleave', (event) => {
  if (!hasFiles(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) delete drop.dataset.state;
});
window.addEventListener('dragover', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = running ? 'none' : 'copy';
});
window.addEventListener('drop', async (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  delete drop.dataset.state;
  if (running) return;
  const files = event.dataTransfer?.files;
  const file = files?.[0];
  if (!file) return;
  if (files.length > 1) say('Drop one file at a time. The first one is used.', 'error');
  else say('', '');
  drop.dataset.state = 'busy';
  drop.textContent = `Reading ${file.name}...`;
  try {
    const response = await fetch(`${BASE}/api/drop`, {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name),
      },
      body: file,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || typeof body.path !== 'string') {
      say(body.error ?? `Request failed (${response.status}).`, 'error');
      return;
    }
    // The temporary copy keeps the original file name, so the suggested name still fits.
    usePath(body.path);
  } catch (error) {
    say(`Request failed: ${error instanceof Error ? error.message : 'unknown error'}`, 'error');
  } finally {
    delete drop.dataset.state;
    drop.textContent = 'Drop a photo or video here';
  }
});

clear.addEventListener('click', () => {
  if (running) return;
  pathInput.value = '';
  idInput.value = '';
  setFolder(FOLDERS[0]);
  idEdited = false;
  localOnly.checked = false;
  force.checked = false;
  og.checked = true;
  forceNote.hidden = true;
  output.textContent = '';
  say('', '');
  current = null;
  clearTimeout(previewTimer);
  refreshPreview();
  updateCommand();
  pathInput.focus();
});

/** @param {string} text @param {'ok' | 'error' | ''} state */
function say(text, state) {
  message.textContent = text;
  message.dataset.state = state;
}

async function loadList() {
  try {
    const response = await fetch(`${BASE}/api/media`);
    if (!response.ok) throw new Error(String(response.status));
    const body = await response.json();
    entries = body.entries;
    remote = body.remote === true;
    listStatus.textContent =
      body.total > entries.length
        ? `Showing ${entries.length} of ${body.total}`
        : `${body.total} entries`;
    listNote.textContent = remote
      ? 'The MEDIA binding uses the real bucket (remote: true). Thumbnails load only when you ask.'
      : 'Thumbnails come from the local R2 copy (.wrangler).';
  } catch {
    listStatus.textContent = 'Could not load media.json.';
    return;
  }
  list.replaceChildren(...entries.map(renderRow));
  updateExisting();
}

/** @typedef {typeof entries[number]} Entry */

/**
 * @param {string} tag
 * @param {string} className
 * @param {string} text
 */
function textElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

/**
 * Asks the dev server to copy a thumbnail from the real bucket into the local copy.
 * @param {string} id
 * @returns {Promise<string>} an error message, or '' when it worked
 */
async function downloadThumbnail(id) {
  try {
    const response = await fetch(`${BASE}/api/fetch-thumbnail`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    const body = await response.json().catch(() => ({}));
    if (response.ok && body.ok === true) return '';
    return body.error ?? `Request failed (${response.status}).`;
  } catch (error) {
    return `Request failed: ${error instanceof Error ? error.message : 'unknown error'}`;
  }
}

/**
 * Shows a photo of the local R2 copy in `box`. If the file is missing, shows
 * "Not in the local copy" and a button that downloads it (only on click).
 * @param {Entry} entry
 * @param {number} width a width of the photo in R2
 * @param {number} size box size in pixels
 * @param {HTMLElement} box
 * @param {(text: string) => void} report shows an error message
 * @param {boolean} [fresh] add a cache-busting query (after a download)
 * @param {boolean} [lazy]
 */
function showLocal(entry, width, size, box, report, fresh = false, lazy = true) {
  const img = document.createElement('img');
  img.width = size;
  img.height = size;
  img.alt = entry.id;
  if (lazy) img.loading = 'lazy';
  img.addEventListener('error', () => {
    if (!box.contains(img)) return;
    const missing = document.createElement('div');
    missing.className = 'missing';
    const download = document.createElement('button');
    download.type = 'button';
    download.className = 'secondary small';
    download.textContent = 'Download from R2';
    download.setAttribute('aria-label', `Download ${entry.id} from R2`);
    download.addEventListener('click', async () => {
      download.disabled = true;
      download.textContent = 'Downloading\u2026';
      report('');
      const problem = await downloadThumbnail(entry.id);
      if (problem === '') {
        if (box.contains(missing)) showLocal(entry, THUMB_WIDTH, size, box, report, true, false);
        return;
      }
      download.disabled = false;
      download.textContent = 'Download from R2';
      report(problem);
    });
    missing.append(textElement('span', 'thumb-missing', 'Not in the local copy'), download);
    box.replaceChildren(missing);
  });
  const base = `/media/${entry.id}.${entry.hash}.w${width}.webp`;
  img.src = fresh ? `${base}?t=${Date.now()}` : base;
  box.replaceChildren(img);
}

const THUMB_WIDTH = 160;

/**
 * remote: true. A button that loads the thumbnail only when asked (no /media request on page load).
 * @param {Entry} entry
 * @param {HTMLElement} box
 * @param {(text: string) => void} report
 */
function thumbnailButton(entry, box, report) {
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'secondary';
  toggle.textContent = 'Show thumbnail';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-label', `Show thumbnail of ${entry.id}`);
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') === 'true';
    if (open) {
      box.replaceChildren();
      report('');
      toggle.textContent = 'Show thumbnail';
      toggle.setAttribute('aria-label', `Show thumbnail of ${entry.id}`);
      toggle.setAttribute('aria-expanded', 'false');
      return;
    }
    const img = document.createElement('img');
    img.width = 80;
    img.height = 80;
    img.alt = entry.id;
    img.addEventListener('error', () => {
      if (box.contains(img))
        box.replaceChildren(textElement('span', 'thumb-missing', 'Not available'));
    });
    img.src = `/media/${entry.id}.${entry.hash}.w${THUMB_WIDTH}.webp`;
    box.replaceChildren(img);
    toggle.textContent = 'Hide thumbnail';
    toggle.setAttribute('aria-label', `Hide thumbnail of ${entry.id}`);
    toggle.setAttribute('aria-expanded', 'true');
  });
  return toggle;
}

/** The smallest width that is at least 320, or the largest one (as pickWidth in src/lib). */
function previewWidth(/** @type {number[]} */ widths) {
  return widths.find((width) => width >= 320) ?? widths[widths.length - 1] ?? THUMB_WIDTH;
}

/** @param {string} text @param {string} [caption] */
function setPreviewText(text, caption = '') {
  previewBox.replaceChildren(textElement('span', 'preview-text', text));
  previewCaption.textContent = caption;
}

/** Shows what is in the File path field, or the current version of the entry being updated. */
function refreshPreview() {
  const run = ++previewRun;
  previewError.textContent = '';
  const value = pathInput.value.trim();
  if (value === '') {
    if (current) return showCurrent(current);
    return setPreviewText('No preview');
  }
  if (!PREVIEW_PATH.test(value)) return setPreviewText('No preview');

  const name = value.split(/[\\/]/).pop() ?? value;
  const src = `${BASE}/api/preview?path=${encodeURIComponent(value)}`;
  const isVideo = VIDEO_PATH.test(value);
  const media = document.createElement(isVideo ? 'video' : 'img');
  const failed = () => {
    if (run === previewRun) setPreviewText('Preview not available', name);
  };
  media.addEventListener('error', failed);
  if (media instanceof HTMLVideoElement) {
    media.preload = 'metadata';
    media.muted = true;
    media.controls = true;
    media.setAttribute('aria-label', name);
  } else {
    media.alt = name;
  }
  media.src = src;
  previewBox.replaceChildren(media);
  previewCaption.textContent = name;
}

/** @param {Entry} entry */
function showCurrent(entry) {
  if (entry.kind !== 'image') {
    return setPreviewText('Video', `Current: ${entry.id} (video)`);
  }
  previewCaption.textContent = `Current: ${entry.id}`;
  const width = previewWidth(entry.widths ?? []);
  const report = (/** @type {string} */ text) => {
    previewError.textContent = text;
  };
  if (!remote) return showLocal(entry, width, 160, previewBox, report, false, false);

  const show = document.createElement('button');
  show.type = 'button';
  show.className = 'secondary small';
  show.textContent = 'Show current version';
  show.setAttribute('aria-label', `Show current version of ${entry.id}`);
  show.addEventListener('click', () => {
    const img = document.createElement('img');
    img.width = 160;
    img.height = 160;
    img.alt = entry.id;
    img.addEventListener('error', () => {
      if (previewBox.contains(img)) setPreviewText('Preview not available', `Current: ${entry.id}`);
    });
    img.src = `/media/${entry.id}.${entry.hash}.w${width}.webp`;
    previewBox.replaceChildren(img);
  });
  previewBox.replaceChildren(show);
}

/** @param {Entry} entry */
function renderRow(entry) {
  const item = document.createElement('li');
  item.className = 'row';

  const box = document.createElement('div');
  box.className = 'thumb';
  item.append(box);

  const text = document.createElement('div');
  const title = document.createElement('div');
  title.className = 'row-id';
  title.textContent = entry.id;
  const meta = document.createElement('p');
  meta.className = 'row-meta';
  const parts = [entry.kind];
  if (entry.width && entry.height) parts.push(`${entry.width} \u00d7 ${entry.height}`);
  if (entry.kind === 'image') {
    parts.push(`widths ${(entry.widths ?? []).join(', ')}`, `og ${entry.og ? 'yes' : 'no'}`);
  } else {
    parts.push(`.${entry.ext}`);
  }
  parts.push(`hash ${entry.hash}`);
  meta.textContent = parts.join(' \u00b7 ');
  const problem = document.createElement('p');
  problem.className = 'row-error';
  problem.setAttribute('role', 'alert');
  const report = (/** @type {string} */ message) => {
    problem.textContent = message;
  };
  text.append(title, meta, problem);

  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Update';
  button.setAttribute('aria-label', `Update ${entry.id}`);
  button.addEventListener('click', () => {
    const parts = splitId(entry.id);
    if (!parts) {
      say(`This id uses a folder the form does not offer: ${entry.id}`, 'error');
      return;
    }
    setFolder(parts.folder);
    idInput.value = parts.name;
    idEdited = true;
    say('', '');
    force.checked = true;
    og.checked = entry.kind === 'image' ? Boolean(entry.og) : true;
    pathInput.value = '';
    current = entry;
    updateExisting();
    clearTimeout(previewTimer);
    refreshPreview();
    form.scrollIntoView({ behavior: 'smooth' });
    pathInput.focus();
  });

  const actions = document.createElement('div');
  actions.className = 'row-actions';
  actions.append(button);
  if (entry.kind === 'image') {
    if (remote) actions.append(thumbnailButton(entry, box, report));
    else showLocal(entry, THUMB_WIDTH, 80, box, report);
  } else {
    box.append(textElement('span', 'thumb-missing', 'video'));
  }
  item.append(text, actions);
  return item;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (running) return;
  const path = pathInput.value.trim();
  const id = fullId();
  if (!path) return say('Drop a file, click Browse... or paste a file path.', 'error');
  if (!NAME_PATTERN.test(idInput.value.trim()) || !MEDIA_ID.test(id))
    return say('The name is not valid.', 'error');

  running = true;
  submit.disabled = true;
  clear.disabled = true;
  output.textContent = '';
  say('Running...', '');
  try {
    const init = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        path,
        id,
        localOnly: localOnly.checked,
        force: force.checked,
        og: og.checked,
      }),
    };
    const response = await fetch(`${BASE}/api/add`, init);
    if (!response.ok || !response.body) {
      const body = await response.json().catch(() => ({}));
      say(body.error ?? `Request failed (${response.status}).`, 'error');
      return;
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += value;
      output.textContent = text;
      output.scrollTop = output.scrollHeight;
    }
    if (/\[exit 0\] OK\s*$/.test(text)) {
      say('Done. The upload worked.', 'ok');
      await loadList();
    } else {
      say('Failed. See the output above.', 'error');
    }
  } catch (error) {
    say(`Request failed: ${error instanceof Error ? error.message : 'unknown error'}`, 'error');
  } finally {
    running = false;
    submit.disabled = false;
    clear.disabled = false;
  }
});

updateCommand();
refreshPreview();
loadList();
