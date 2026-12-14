// Browser script of the local product tool. Plain JS, no build step.

import { SLUG_PATTERN, slugFromName } from './slug.js';

const BASE = '/__product-tool';
const MAX_GROUPS = 6;
const MAX_CHOICES = 12;
const PICKER_LIMIT = 60;
const THUMB_WIDTH = 160;

/**
 * @typedef {{ id: string, kind: 'image' | 'video', hash: string, width?: number, height?: number, widths?: number[] }} MediaRow
 * @typedef {{ id: string, name: string, visible: boolean, order: number }} CategoryRow
 * @typedef {{ slug: string, version: string, data: Record<string, any> | null, body: string, error?: string }} ProductRow
 * @typedef {{ label: string, price: string }} Choice
 * @typedef {{ name: string, type: 'single' | 'multiple', choices: Choice[] }} Group
 * @typedef {{ media: string, poster: string }} VideoRow
 * @typedef {{ id: string, alt: string }} Photo
 * @typedef {{
 *   name: string, slug: string, price: string, categories: string[], tags: string[],
 *   images: Photo[], featured: boolean, available: boolean,
 *   order: string, popularity: string, added: string, features: string[],
 *   videos: VideoRow[], options: Group[], body: string
 * }} FormState
 */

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

const formEl = /** @type {HTMLFormElement} */ (byId('form'));
const formTitle = byId('form-title');
const modeEl = byId('mode');
const leaveBox = byId('leave');
const leaveText = byId('leave-text');
const problemsBox = byId('problems');
const problemsTitle = byId('problems-title');
const problemsList = byId('problems-list');
const slugHint = byId('slug-hint');
const message = byId('message');
const submit = /** @type {HTMLButtonElement} */ (byId('submit'));
const addVideo = /** @type {HTMLButtonElement} */ (byId('add-video'));
const addGroup = /** @type {HTMLButtonElement} */ (byId('add-group'));
const videosNote = byId('videos-note');
const pickerFilter = /** @type {HTMLInputElement} */ (byId('picker-filter'));
const pickerStatus = byId('picker-status');
const thumbsNote = byId('thumbs-note');
const listEl = byId('list');
const listStatus = byId('list-status');

const text = {
  name: /** @type {HTMLInputElement} */ (byId('name')),
  slug: /** @type {HTMLInputElement} */ (byId('slug')),
  price: /** @type {HTMLInputElement} */ (byId('price')),
  order: /** @type {HTMLInputElement} */ (byId('order')),
  popularity: /** @type {HTMLInputElement} */ (byId('popularity')),
  added: /** @type {HTMLInputElement} */ (byId('added')),
  body: /** @type {HTMLTextAreaElement} */ (byId('body')),
};
const featuredBox = /** @type {HTMLInputElement} */ (byId('featured'));
const availableBox = /** @type {HTMLInputElement} */ (byId('available'));

// ---------------------------------------------------------------------------
// State

/** @type {CategoryRow[]} */
let categories = [];
/** @type {string[]} */
let tagNames = [];
/** @type {MediaRow[]} */
let media = [];
/** @type {ProductRow[]} */
let products = [];
/** true when the MEDIA binding has "remote": true. */
let remote = false;
let showThumbs = false;

/** 'create' or 'update' */
let mode = 'create';
let editSlug = '';
let editVersion = '';
let slugEdited = false;
let saving = false;
/** @type {(() => void) | null} */
let pendingAction = null;
let baseline = '';
/** The data-focus key (or id) to focus after the next render. */
let pendingFocus = '';

function today() {
  const now = new Date();
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** @returns {FormState} */
function emptyForm() {
  return {
    name: '',
    slug: '',
    price: '',
    categories: [],
    tags: [],
    images: [],
    featured: false,
    available: true,
    order: '100',
    popularity: '0',
    added: today(),
    features: [],
    videos: [],
    options: [],
    body: '',
  };
}

/** @type {FormState} */
let form = emptyForm();

/** Copies the fields of the page into `form`. */
function readScalars() {
  form.name = text.name.value;
  form.slug = text.slug.value;
  form.price = text.price.value;
  form.order = text.order.value;
  form.popularity = text.popularity.value;
  form.added = text.added.value;
  form.body = text.body.value;
  form.featured = featuredBox.checked;
  form.available = availableBox.checked;
}

/** Copies `form` into the fields of the page. */
function writeScalars() {
  text.name.value = form.name;
  text.slug.value = form.slug;
  text.price.value = form.price;
  text.order.value = form.order;
  text.popularity.value = form.popularity;
  text.added.value = form.added;
  text.body.value = form.body;
  featuredBox.checked = form.featured;
  availableBox.checked = form.available;
}

function isDirty() {
  readScalars();
  return JSON.stringify(form) !== baseline;
}

function markClean() {
  readScalars();
  baseline = JSON.stringify(form);
}

// ---------------------------------------------------------------------------
// Small DOM helpers

/**
 * @param {string} tag
 * @param {Record<string, any>} [attrs] class, text, on<event>, value, checked, disabled; others are attributes
 * @param {...(Node | string)} children
 * @returns {HTMLElement}
 */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'value' || key === 'checked' || key === 'disabled') {
      /** @type {any} */ (node)[key] = value;
    } else node.setAttribute(key, value === true ? '' : String(value));
  }
  node.append(...children);
  return node;
}

/**
 * @param {string} label
 * @param {() => void} onClick
 * @param {{ aria?: string, focus?: string, disabled?: boolean, small?: boolean }} [options]
 */
function button(label, onClick, options = {}) {
  return el('button', {
    type: 'button',
    class: options.small === false ? 'secondary' : 'secondary small',
    text: label,
    'aria-label': options.aria,
    'data-focus': options.focus,
    disabled: options.disabled,
    onclick: onClick,
  });
}

/** Focuses `pendingFocus`. A disabled "up" or "down" button hands the focus to the other one. */
function applyFocus() {
  const key = pendingFocus;
  pendingFocus = '';
  if (!key) return;
  const find = (/** @type {string} */ name) =>
    formEl.querySelector(`[data-focus="${CSS.escape(name)}"]`) ?? document.getElementById(name);
  let target = find(key);
  if (target instanceof HTMLButtonElement && target.disabled) {
    target = find(
      key.endsWith('-up') ? key.replace(/-up$/, '-down') : key.replace(/-down$/, '-up'),
    );
  }
  if (target instanceof HTMLElement && !(target instanceof HTMLButtonElement && target.disabled)) {
    target.focus();
  }
}

/** Moves item `index` of `list` by `delta` (-1 or 1). Returns the new index, or -1 when it cannot move. */
function move(/** @type {any[]} */ list, /** @type {number} */ index, /** @type {number} */ delta) {
  const target = index + delta;
  if (target < 0 || target >= list.length) return -1;
  const [item] = list.splice(index, 1);
  list.splice(target, 0, item);
  return target;
}

/** @param {string} id */
function mediaById(id) {
  return media.find((entry) => entry.id === id);
}

/** @param {string} id */
function categoryName(id) {
  return categories.find((row) => row.id === id)?.name ?? id;
}

// ---------------------------------------------------------------------------
// Thumbnails

/** @param {MediaRow} entry */
function thumbWidth(entry) {
  const widths = entry.widths ?? [];
  if (widths.includes(THUMB_WIDTH)) return THUMB_WIDTH;
  return widths.length > 0 ? Math.min(...widths) : THUMB_WIDTH;
}

/** @param {string} label */
function thumbText(label) {
  return el('span', { class: 'thumb-missing', text: label });
}

/**
 * A small box with the photo of a media entry. With a remote MEDIA binding nothing is loaded
 * until the "Show thumbnails" button was used.
 * @param {MediaRow | undefined} entry
 */
function thumb(entry) {
  const box = el('div', { class: 'thumb' });
  if (!entry) box.append(thumbText('Not in media.json'));
  else if (entry.kind !== 'image') box.append(thumbText('video'));
  else if (remote && !showThumbs) box.append(thumbText('Thumbnail off'));
  else {
    const img = el('img', {
      src: `/media/${entry.id}.${entry.hash}.w${thumbWidth(entry)}.webp`,
      alt: '',
      width: 64,
      height: 64,
      loading: 'lazy',
    });
    img.addEventListener('error', () => {
      if (box.contains(img)) box.replaceChildren(thumbText('Not in the local copy'));
    });
    box.append(img);
  }
  return box;
}

// ---------------------------------------------------------------------------
// Slug and mode

function updateSlugHint() {
  const slug = text.slug.value.trim() || '<slug>';
  slugHint.textContent =
    mode === 'update'
      ? `The slug is the web address. It cannot change here. Address: /products/${slug}/`
      : `The slug is the web address: /products/${slug}/. It follows the name until you edit it.`;
}

function renderMode() {
  const updating = mode === 'update';
  formTitle.textContent = updating ? 'Edit product' : 'New product';
  modeEl.textContent = updating
    ? `Updating ${form.name || editSlug} (slug: ${editSlug}).`
    : 'Creating a new product.';
  submit.textContent = updating ? 'Save changes' : 'Create product';
  text.slug.readOnly = updating;
  updateSlugHint();
}

text.name.addEventListener('input', () => {
  const name = text.name.value.trim() || 'the product name';
  for (const hint of formEl.querySelectorAll('[data-alt-hint]')) {
    hint.textContent = altHint(Number(hint.getAttribute('data-alt-hint')), name);
  }
  if (mode === 'create' && !slugEdited) {
    text.slug.value = slugFromName(text.name.value);
    updateSlugHint();
  }
});
text.slug.addEventListener('input', () => {
  if (mode === 'create') slugEdited = true;
  updateSlugHint();
});

// ---------------------------------------------------------------------------
// Categories and tags

/**
 * Checkbox pills.
 * @param {HTMLElement} container
 * @param {{ id: string, label: string }[]} choices
 * @param {string[]} chosen the array of `form` that holds the selection (changed in place)
 * @param {string} groupName
 * @param {() => void} onChange
 */
function renderPills(container, choices, chosen, groupName, onChange) {
  container.replaceChildren(
    ...choices.map((choice) => {
      const input = el('input', {
        type: 'checkbox',
        name: groupName,
        value: choice.id,
        checked: chosen.includes(choice.id),
        onchange: () => {
          const at = chosen.indexOf(choice.id);
          if (/** @type {HTMLInputElement} */ (input).checked) {
            if (at < 0) chosen.push(choice.id);
          } else if (at >= 0) chosen.splice(at, 1);
          onChange();
        },
      });
      return el('label', { class: 'pill' }, input, el('span', { text: choice.label }));
    }),
  );
}

function renderCategories() {
  const known = new Set(categories.map((row) => row.id));
  const choices = categories.map((row) => ({
    id: row.id,
    label: row.visible ? row.name : `${row.name} (hidden)`,
  }));
  for (const id of form.categories) {
    if (!known.has(id)) choices.push({ id, label: `${id} (unknown)` });
  }
  renderPills(byId('categories'), choices, form.categories, 'category', renderCategoryOrder);
  renderCategoryOrder();
}

function renderCategoryOrder() {
  byId('categories-order').replaceChildren(
    ...form.categories.map((id, index) => {
      const item = el('li', {}, el('span', { text: categoryName(id) }));
      if (index === 0) item.append(el('span', { class: 'tag-main', text: 'Main category' }));
      else {
        item.append(
          button(
            'Make main',
            () => {
              form.categories.unshift(...form.categories.splice(index, 1));
              pendingFocus = `main-${id}`;
              renderCategoryOrder();
              applyFocus();
            },
            { aria: `Make ${categoryName(id)} the main category`, focus: `main-${id}` },
          ),
        );
      }
      return item;
    }),
  );
}

function renderTags() {
  renderPills(
    byId('tags'),
    tagNames.map((tag) => ({ id: tag, label: tag })),
    form.tags,
    'tag',
    () => {},
  );
}

// ---------------------------------------------------------------------------
// Photos

/** @param {number} index @param {string} name */
function altHint(index, name) {
  return index === 0
    ? 'Optional, up to 150 characters. Default: the product name.'
    : `Optional, up to 150 characters. Default: ${name}, photo ${index + 1}.`;
}

function renderImages() {
  const list = byId('images');
  const name = text.name.value.trim() || 'the product name';
  const items = form.images.map((photo, index) => {
    const { id } = photo;
    const info = el('div', { class: 'media-body' }, el('div', { class: 'media-id', text: id }));
    if (index === 0) info.append(el('span', { class: 'tag-main', text: 'Main photo' }));
    const altId = `img-alt-${index}`;
    const hintId = `img-alt-hint-${index}`;
    info.append(
      el('label', { for: altId, text: `Photo ${index + 1} alt text` }),
      el('input', {
        id: altId,
        type: 'text',
        autocomplete: 'off',
        maxlength: '150',
        value: photo.alt,
        'aria-describedby': hintId,
        oninput: (/** @type {Event} */ event) => {
          photo.alt = /** @type {HTMLInputElement} */ (event.target).value;
        },
      }),
      el('p', {
        id: hintId,
        class: 'hint',
        'data-alt-hint': String(index),
        text: altHint(index, name),
      }),
      el('p', { class: 'row-error', 'data-error-for': `images.${index}`, role: 'alert' }),
    );
    const actions = el(
      'div',
      { class: 'item-actions' },
      button('Move up', () => moveImage(index, -1), {
        aria: `Move ${id} up`,
        focus: `img-up-${id}`,
        disabled: index === 0,
      }),
      button('Move down', () => moveImage(index, 1), {
        aria: `Move ${id} down`,
        focus: `img-down-${id}`,
        disabled: index === form.images.length - 1,
      }),
      button(
        'Remove',
        () => {
          form.images.splice(index, 1);
          renderImages();
          renderPicker();
          pickerFilter.focus();
        },
        { aria: `Remove ${id}` },
      ),
    );
    return el('li', { class: 'media-item' }, thumb(mediaById(id)), info, actions);
  });
  list.replaceChildren(...items);
  if (items.length === 0) list.append(el('li', { class: 'hint', text: 'No photos yet.' }));
}

/**
 * @param {number} index
 * @param {number} delta
 */
function moveImage(index, delta) {
  const id = form.images[index]?.id;
  if (move(form.images, index, delta) < 0) return;
  pendingFocus = `img-${delta < 0 ? 'up' : 'down'}-${id}`;
  renderImages();
  applyFocus();
}

function renderPicker() {
  const needle = pickerFilter.value.trim().toLowerCase();
  const matches = media.filter(
    (entry) => entry.kind === 'image' && entry.id.toLowerCase().includes(needle),
  );
  const shown = matches.slice(0, PICKER_LIMIT);
  pickerStatus.textContent =
    matches.length > shown.length
      ? `Showing ${shown.length} of ${matches.length} photos. Type to narrow the list.`
      : `${matches.length} photos`;
  byId('picker').replaceChildren(
    ...shown.map((entry) => {
      const added = form.images.some((photo) => photo.id === entry.id);
      const body = el(
        'div',
        { class: 'media-body' },
        el('div', { class: 'media-id', text: entry.id }),
      );
      const actions = el(
        'div',
        { class: 'item-actions' },
        button(
          added ? 'Added' : 'Add',
          () => {
            form.images.push({ id: entry.id, alt: '' });
            renderImages();
            renderPicker();
            pickerStatus.textContent = `Added ${entry.id}.`;
            pickerFilter.focus();
          },
          { aria: added ? `${entry.id} is added` : `Add ${entry.id}`, disabled: added },
        ),
      );
      return el('li', { class: 'media-item' }, thumb(entry), body, actions);
    }),
  );
}

pickerFilter.addEventListener('input', renderPicker);
byId('reload-media').addEventListener('click', () => {
  void loadData().then((ok) => {
    pickerStatus.textContent = ok ? 'Media list reloaded.' : 'Could not reload the media list.';
  });
});

// ---------------------------------------------------------------------------
// Features, videos, options

/**
 * Up, down and remove buttons of a row.
 * @param {string} noun for the accessible names
 * @param {any[]} list
 * @param {number} index
 * @param {(index: number) => string} keyOf focus key of a row
 * @param {string} addKey focus key of the "Add" button, used after a removal
 * @param {() => void} rerender
 */
function rowButtons(noun, list, index, keyOf, addKey, rerender) {
  const label = `${noun} ${index + 1}`;
  return [
    button(
      'Move up',
      () => {
        if (move(list, index, -1) < 0) return;
        pendingFocus = `${keyOf(index - 1)}-up`;
        rerender();
        applyFocus();
      },
      { aria: `Move ${label} up`, focus: `${keyOf(index)}-up`, disabled: index === 0 },
    ),
    button(
      'Move down',
      () => {
        if (move(list, index, 1) < 0) return;
        pendingFocus = `${keyOf(index + 1)}-down`;
        rerender();
        applyFocus();
      },
      {
        aria: `Move ${label} down`,
        focus: `${keyOf(index)}-down`,
        disabled: index === list.length - 1,
      },
    ),
    button(
      'Remove',
      () => {
        list.splice(index, 1);
        pendingFocus = addKey;
        rerender();
        applyFocus();
      },
      { aria: `Remove ${label}` },
    ),
  ];
}

function renderFeatures() {
  byId('features').replaceChildren(
    ...form.features.map((feature, index) => {
      const input = el('input', {
        type: 'text',
        value: feature,
        autocomplete: 'off',
        'aria-label': `Feature ${index + 1}`,
        'data-focus': `feature-${index}`,
        oninput: () => {
          form.features[index] = /** @type {HTMLInputElement} */ (input).value;
        },
      });
      return el(
        'li',
        {},
        input,
        el(
          'div',
          { class: 'item-actions' },
          ...rowButtons(
            'feature',
            form.features,
            index,
            (i) => `feature-${i}`,
            'add-feature',
            renderFeatures,
          ),
        ),
      );
    }),
  );
}

byId('add-feature').addEventListener('click', () => {
  form.features.push('');
  pendingFocus = `feature-${form.features.length - 1}`;
  renderFeatures();
  applyFocus();
});

let fieldCounter = 0;

/**
 * A labelled select.
 * @param {string} label
 * @param {string} value
 * @param {{ value: string, label: string }[]} choices
 * @param {(value: string) => void} onChange
 * @param {string} focus
 */
function selectField(label, value, choices, onChange, focus) {
  const id = `sel-${(fieldCounter += 1)}`;
  const select = el(
    'select',
    {
      id,
      'data-focus': focus,
      onchange: () => onChange(/** @type {HTMLSelectElement} */ (select).value),
    },
    ...choices.map((choice) =>
      el('option', { value: choice.value, text: choice.label, selected: choice.value === value }),
    ),
  );
  return el('div', {}, el('label', { for: id, text: label }), select);
}

/**
 * A labelled input bound to a callback.
 * @param {string} label
 * @param {string} value
 * @param {(value: string) => void} onInput
 * @param {Record<string, any>} [attrs]
 */
function inputField(label, value, onInput, attrs = {}) {
  const id = `inp-${(fieldCounter += 1)}`;
  const input = el('input', {
    id,
    type: 'text',
    value,
    autocomplete: 'off',
    ...attrs,
    oninput: () => onInput(/** @type {HTMLInputElement} */ (input).value),
  });
  return el('div', {}, el('label', { for: id, text: label }), input);
}

function renderVideos() {
  const videos = media.filter((entry) => entry.kind === 'video');
  const photos = media.filter((entry) => entry.kind === 'image');
  addVideo.disabled = videos.length === 0;
  videosNote.hidden = videos.length > 0;
  byId('videos').replaceChildren(
    ...form.videos.map((row, index) => {
      const videoChoices = [{ value: '', label: 'Choose a video' }].concat(
        videos.map((entry) => ({ value: entry.id, label: entry.id })),
      );
      if (row.media && !videos.some((entry) => entry.id === row.media)) {
        videoChoices.push({ value: row.media, label: `${row.media} (not a video in media.json)` });
      }
      const posterChoices = [{ value: '', label: 'No poster' }].concat(
        photos.map((entry) => ({ value: entry.id, label: entry.id })),
      );
      if (row.poster && !photos.some((entry) => entry.id === row.poster)) {
        posterChoices.push({
          value: row.poster,
          label: `${row.poster} (not a photo in media.json)`,
        });
      }
      return el(
        'li',
        {},
        el(
          'div',
          { class: 'inline-fields' },
          selectField(
            `Video ${index + 1}`,
            row.media,
            videoChoices,
            (v) => (row.media = v),
            `video-${index}`,
          ),
          selectField(
            `Poster photo for video ${index + 1} (optional)`,
            row.poster,
            posterChoices,
            (v) => (row.poster = v),
            `poster-${index}`,
          ),
        ),
        el(
          'div',
          { class: 'item-actions' },
          button(
            'Remove',
            () => {
              form.videos.splice(index, 1);
              pendingFocus = 'add-video';
              renderVideos();
              applyFocus();
            },
            { aria: `Remove video ${index + 1}` },
          ),
        ),
      );
    }),
  );
}

addVideo.addEventListener('click', () => {
  form.videos.push({ media: '', poster: '' });
  pendingFocus = `video-${form.videos.length - 1}`;
  renderVideos();
  applyFocus();
});

function renderOptions() {
  addGroup.disabled = form.options.length >= MAX_GROUPS;
  const typeChoices = [
    { value: 'single', label: 'Pick one' },
    { value: 'multiple', label: 'Pick any' },
  ];
  byId('options').replaceChildren(
    ...form.options.map((group, gi) => {
      const choices = el(
        'ul',
        { class: 'rows' },
        ...group.choices.map((choice, ci) =>
          el(
            'li',
            {},
            el(
              'div',
              { class: 'inline-fields' },
              inputField(
                `Group ${gi + 1}, choice ${ci + 1} label`,
                choice.label,
                (v) => (choice.label = v),
                {
                  maxlength: 60,
                  'data-focus': `choice-${gi}-${ci}`,
                },
              ),
              inputField(
                `Group ${gi + 1}, choice ${ci + 1} extra price`,
                choice.price,
                (v) => (choice.price = v),
                {
                  type: 'number',
                  min: 0,
                  step: '0.01',
                  inputmode: 'decimal',
                },
              ),
            ),
            el(
              'div',
              { class: 'item-actions' },
              ...rowButtons(
                `choice of group ${gi + 1},`,
                group.choices,
                ci,
                (i) => `choice-${gi}-${i}-btn`,
                `add-choice-${gi}`,
                renderOptions,
              ),
            ),
          ),
        ),
      );
      return el(
        'li',
        {},
        el('p', { class: 'group-title', text: `Option group ${gi + 1}` }),
        el(
          'div',
          { class: 'inline-fields' },
          inputField(`Group ${gi + 1} name`, group.name, (v) => (group.name = v), {
            maxlength: 40,
            'data-focus': `group-${gi}`,
          }),
          selectField(
            `Group ${gi + 1} type`,
            group.type,
            typeChoices,
            (v) => (group.type = v === 'multiple' ? 'multiple' : 'single'),
            `type-${gi}`,
          ),
        ),
        choices,
        el(
          'div',
          { class: 'item-actions' },
          button(
            'Add choice',
            () => {
              group.choices.push({ label: '', price: '0' });
              pendingFocus = `choice-${gi}-${group.choices.length - 1}`;
              renderOptions();
              applyFocus();
            },
            {
              aria: `Add a choice to group ${gi + 1}`,
              focus: `add-choice-${gi}`,
              disabled: group.choices.length >= MAX_CHOICES,
            },
          ),
          ...rowButtons(
            'option group',
            form.options,
            gi,
            (i) => `group-move-${i}`,
            'add-group',
            renderOptions,
          ),
        ),
      );
    }),
  );
}

addGroup.addEventListener('click', () => {
  form.options.push({ name: '', type: 'single', choices: [{ label: '', price: '0' }] });
  pendingFocus = `group-${form.options.length - 1}`;
  renderOptions();
  applyFocus();
});

// ---------------------------------------------------------------------------
// Errors and messages

/** @param {string} value @param {'ok' | 'error' | ''} state */
function say(value, state) {
  message.textContent = value;
  message.dataset['state'] = state;
}

/** "options.1.choices.0.price" becomes "options 2, choices 1, price" */
function humanPath(/** @type {string} */ path) {
  /** @type {string[]} */
  const out = [];
  for (const part of path.split('.')) {
    if (/^\d+$/.test(part) && out.length > 0) out[out.length - 1] += ` ${Number(part) + 1}`;
    else out.push(part);
  }
  return out.join(', ');
}

function clearErrors() {
  for (const node of formEl.querySelectorAll('[data-error-for]')) node.textContent = '';
  problemsBox.hidden = true;
  problemsList.replaceChildren();
}

/** @param {{ path: string, message: string }[]} errors */
function showErrors(errors) {
  clearErrors();
  /** @type {Map<string, string[]>} */
  const byRoot = new Map();
  for (const error of errors) {
    const photo = /^images\.(\d+)\./.exec(error.path);
    // A photo error is shown next to its row
    const root =
      photo && formEl.querySelector(`[data-error-for="images.${photo[1] ?? ''}"]`)
        ? `images.${photo[1] ?? ''}`
        : (error.path.split('.')[0] ?? '');
    const line = error.path.includes('.')
      ? `${humanPath(error.path)}: ${error.message}`
      : error.message;
    byRoot.set(root, [...(byRoot.get(root) ?? []), line]);
  }
  for (const [root, lines] of byRoot) {
    const node = formEl.querySelector(`[data-error-for="${CSS.escape(root)}"]`);
    if (node) node.textContent = lines.join(' ');
  }
  problemsTitle.textContent =
    errors.length === 1
      ? 'Fix 1 problem and save again.'
      : `Fix ${errors.length} problems and save again.`;
  problemsList.replaceChildren(
    ...errors.map((error) =>
      el('li', {
        text: error.path ? `${humanPath(error.path)}: ${error.message}` : error.message,
      }),
    ),
  );
  problemsBox.hidden = false;
  problemsBox.focus();
}

// ---------------------------------------------------------------------------
// Load, reset, guard

function renderAll() {
  renderMode();
  renderCategories();
  renderTags();
  renderImages();
  renderPicker();
  renderFeatures();
  renderVideos();
  renderOptions();
}

function scrollToForm() {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  formEl.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
}

/** Runs `action` now, or after the user agrees to drop the unsaved changes. */
function guard(/** @type {() => void} */ action) {
  if (!isDirty()) return action();
  pendingAction = action;
  leaveText.textContent = 'You have unsaved changes. Discard them and continue?';
  leaveBox.hidden = false;
  byId('leave-yes').focus();
}

byId('leave-yes').addEventListener('click', () => {
  const action = pendingAction;
  pendingAction = null;
  leaveBox.hidden = true;
  action?.();
});
byId('leave-no').addEventListener('click', () => {
  pendingAction = null;
  leaveBox.hidden = true;
  text.name.focus();
});

window.addEventListener('beforeunload', (event) => {
  if (isDirty()) event.preventDefault();
});

function resetToCreate() {
  mode = 'create';
  editSlug = '';
  editVersion = '';
  slugEdited = false;
  form = emptyForm();
  writeScalars();
  clearErrors();
  say('', '');
  renderAll();
  markClean();
  text.name.focus();
}

/**
 * The photos of a file: each entry is an id or `{ id, alt }`. An old `imageAlt` becomes the alt of photo 1.
 * @param {unknown} value
 * @param {unknown} legacyAlt
 * @returns {Photo[]}
 */
function photos(value, legacyAlt) {
  /** @type {Photo[]} */
  const out = [];
  for (const item of Array.isArray(value) ? value : []) {
    if (typeof item === 'string') out.push({ id: item, alt: '' });
    else if (typeof item === 'object' && item !== null && typeof item.id === 'string') {
      out.push({ id: item.id, alt: typeof item.alt === 'string' ? item.alt : '' });
    }
  }
  const [first] = out;
  if (first && first.alt === '' && typeof legacyAlt === 'string') first.alt = legacyAlt;
  return out;
}

/** @param {unknown} value */
function strings(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

/** @param {unknown} value @param {string} fallback */
function numberText(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : fallback;
}

/** @param {ProductRow} product */
function loadProduct(product) {
  const data = product.data ?? {};
  const list = (/** @type {unknown} */ value) => (Array.isArray(value) ? value : []);
  mode = 'update';
  editSlug = product.slug;
  editVersion = product.version;
  slugEdited = true;
  form = {
    name: typeof data['name'] === 'string' ? data['name'] : '',
    slug: product.slug,
    price: numberText(data['price'], ''),
    categories: strings(data['categories']),
    tags: strings(data['tags']).filter((tag) => tagNames.includes(tag)),
    images: photos(data['images'], data['imageAlt']),
    featured: data['featured'] === true,
    available: data['available'] !== false,
    order: numberText(data['order'], '100'),
    popularity: numberText(data['popularity'], '0'),
    added: typeof data['added'] === 'string' ? data['added'].slice(0, 10) : '',
    features: strings(data['features']),
    videos: list(data['videos']).map((row) => ({
      media: typeof row?.media === 'string' ? row.media : '',
      poster: typeof row?.poster === 'string' ? row.poster : '',
    })),
    options: list(data['options']).map((group) => ({
      name: typeof group?.name === 'string' ? group.name : '',
      type: group?.type === 'multiple' ? 'multiple' : 'single',
      choices: list(group?.choices).map((choice) => ({
        label: typeof choice?.label === 'string' ? choice.label : '',
        price: numberText(choice?.price, '0'),
      })),
    })),
    body: product.body,
  };
  writeScalars();
  clearErrors();
  say('', '');
  renderAll();
  markClean();
  scrollToForm();
  text.name.focus();
}

byId('clear').addEventListener('click', () => guard(resetToCreate));

// ---------------------------------------------------------------------------
// The list of products

/** @param {ProductRow} product */
function renderProduct(product) {
  const data = product.data;
  const item = el('li', { class: 'product-row' });
  if (!data) {
    item.append(
      thumb(undefined),
      el(
        'div',
        {},
        el('div', { class: 'product-name', text: product.slug }),
        el('p', {
          class: 'row-error',
          role: 'alert',
          text: `${product.slug}.md: ${product.error ?? 'Unreadable file.'}`,
        }),
      ),
    );
    return item;
  }
  const name = typeof data['name'] === 'string' ? data['name'] : product.slug;
  const mainPhoto = photos(data['images'], undefined)[0]?.id;
  const cats = strings(data['categories']).map(categoryName).join(', ');
  const badges = el('ul', { class: 'badges' });
  if (data['featured'] === true) badges.append(el('li', { class: 'badge', text: 'Featured' }));
  if (data['available'] === false) {
    badges.append(el('li', { class: 'badge badge-warn', text: 'Hidden (not available)' }));
  }
  for (const tag of strings(data['tags'])) badges.append(el('li', { class: 'badge', text: tag }));
  const price = typeof data['price'] === 'number' ? `$${data['price']}` : 'Quote';
  item.append(
    thumb(mainPhoto ? mediaById(mainPhoto) : undefined),
    el(
      'div',
      { class: 'media-body' },
      el(
        'div',
        { class: 'product-title' },
        el('span', { class: 'order-chip', text: `Order ${numberText(data['order'], '100')}` }),
        el('span', { class: 'product-name', text: name }),
      ),
      el('p', { class: 'hint', text: `${product.slug} · ${price}` }),
      el('p', { class: 'hint', text: cats || 'No category' }),
      badges,
    ),
    button('Update', () => guard(() => loadProduct(product)), {
      aria: `Update ${name}`,
      small: false,
    }),
  );
  return item;
}

function renderList() {
  listEl.replaceChildren(...products.map(renderProduct));
  listStatus.textContent = `${products.length} products`;
}

// ---------------------------------------------------------------------------
// Server data

/** @returns {Promise<boolean>} */
async function loadData() {
  try {
    const response = await fetch(`${BASE}/api/data`);
    if (!response.ok) throw new Error(String(response.status));
    const body = await response.json();
    categories = body.categories;
    tagNames = body.tags;
    media = body.media;
    products = body.products;
    remote = body.remote === true;
  } catch {
    listStatus.textContent = 'Could not load the product data.';
    return false;
  }
  thumbsNote.hidden = !remote || showThumbs;
  // Keep the unsaved form: render from `form`, do not write it again
  readScalars();
  renderAll();
  renderList();
  return true;
}

byId('show-thumbs').addEventListener('click', () => {
  showThumbs = true;
  thumbsNote.hidden = true;
  renderImages();
  renderPicker();
  renderList();
});

// ---------------------------------------------------------------------------
// Save

/** '' gives undefined. Text that is not a number stays text, so the server reports it. */
function numberField(/** @type {string} */ value) {
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : trimmed;
}

function buildPayload() {
  readScalars();
  const data = {
    name: form.name.trim(),
    price: numberField(form.price),
    categories: form.categories,
    tags: form.tags,
    images: form.images.map((photo) => {
      const alt = photo.alt.trim();
      return alt === '' ? photo.id : { id: photo.id, alt };
    }),
    featured: form.featured,
    available: form.available,
    order: numberField(form.order),
    popularity: numberField(form.popularity),
    added: form.added.trim() || undefined,
    features: form.features.map((feature) => feature.trim()).filter((feature) => feature !== ''),
    videos: form.videos.map((row) => ({ media: row.media, poster: row.poster || undefined })),
    options: form.options.map((group) => ({
      name: group.name.trim(),
      type: group.type,
      choices: group.choices.map((choice) => ({
        label: choice.label.trim(),
        price: numberField(choice.price) ?? 0,
      })),
    })),
  };
  return {
    mode,
    slug: form.slug.trim(),
    ...(mode === 'update' ? { version: editVersion } : {}),
    data,
    body: form.body,
  };
}

formEl.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saving) return;
  const payload = buildPayload();
  if (mode === 'create' && !SLUG_PATTERN.test(payload.slug)) {
    say('Fix the slug and save again.', 'error');
    showErrors([{ path: 'slug', message: 'Use lowercase letters, digits and single "-" only.' }]);
    return;
  }
  saving = true;
  submit.disabled = true;
  clearErrors();
  say('Saving...', '');
  try {
    const response = await fetch(`${BASE}/api/save`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      say(body.error ?? `Request failed (${response.status}).`, 'error');
      if (Array.isArray(body.errors) && body.errors.length > 0) showErrors(body.errors);
      return;
    }
    mode = 'update';
    editSlug = body.slug;
    editVersion = body.version;
    form.slug = body.slug;
    text.slug.value = body.slug;
    markClean();
    renderMode();
    const link = el('a', { href: body.url, target: '_blank', rel: 'noopener', text: body.url });
    message.replaceChildren(`Saved ${payload.data.name}. View the page: `, link);
    message.dataset['state'] = 'ok';
    await loadData();
  } catch (error) {
    say(`Request failed: ${error instanceof Error ? error.message : 'unknown error'}`, 'error');
  } finally {
    saving = false;
    submit.disabled = false;
  }
});

// ---------------------------------------------------------------------------

writeScalars();
renderAll();
markClean();
void loadData();
