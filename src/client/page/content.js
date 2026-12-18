// Content on the page: each data-cms element painted with its value, in the page's language and screen size.
import { BREAKPOINTS } from '../config.js';
import { api } from '../shared/api.js';
import { BASE, HERE, PREVIEW, picture } from '../shared/env.js';
import { el } from '../shared/dom.js';

// ---- Content on the page -------------------------------------------------
// Which language this page is in (see HERE). Translations of page text are stored as "key@fr".
export const here = HERE;
export const storeKey = (key) => (here.lang ? `${key}@${here.lang}` : key);
export const baseKey = (key) => (here.lang && key.endsWith(`@${here.lang}`) ? key.slice(0, -(here.lang.length + 1)) : key);
export const translated = new Set(); // keys (with their size) that have a translation for this page

// Screen sizes: "key@phone" and "key@tablet" stand in for "key" on those sizes; desktop is the key itself.
export const sizeQueries = {
  phone: matchMedia(`(max-width: ${BREAKPOINTS.phone - 0.02}px)`),
  tablet: matchMedia(`(min-width: ${BREAKPOINTS.phone}px) and (max-width: ${BREAKPOINTS.tablet - 0.02}px)`),
};
export const windowSize = () => (sizeQueries.phone.matches ? 'phone' : sizeQueries.tablet.matches ? 'tablet' : 'desktop');
export let chosenSize = null; // the size an editor chose to see and edit; null: the window's own
export const shownSize = () => chosenSize ?? windowSize();
export const sizedKey = (key, size = shownSize()) => (size === 'desktop' ? key : `${key}@${size}`);
/** The stored key an edit of this element changes: its language and the size being edited. */
export const fieldKey = (key) => sizedKey(storeKey(key));

/** Puts a record into the page's content, a translation winning over the original. */
export function putContent(key, record) {
  const [, rest, size = ''] = /^(.*?)(@(?:phone|tablet))?$/.exec(key);
  const base = baseKey(rest);
  const k = base + size;
  if (base !== rest) translated.add(k);
  else if (translated.has(k)) return;
  content.set(k, record);
}
/** What an element shows on a size: its own version for that size, or the desktop one. */
export function itemFor(key, size = shownSize()) {
  const own = size !== 'desktop' && content.get(`${key}@${size}`);
  // A translated text keeps no phone or tablet version in the default language.
  if (own && !(here.lang && translated.has(key) && !translated.has(`${key}@${size}`))) return own;
  return content.get(key);
}
export const typeOf = (n) => n.dataset.cmsType || (n.tagName === 'IMG' ? 'image' : n.tagName === 'A' ? 'link' : 'text');
/** Page sections as elements. Text in them was sanitised by the server when it was saved. */
export function sectionNodes(blocks, { inSynced = false } = {}) {
  const html = (tag, className, h) => {
    const n = el(tag, { className });
    n.innerHTML = h; // sanitised by the server
    return n;
  };
  return (Array.isArray(blocks) ? blocks : [])
    .map((b) => {
      const n = blockNode(b);
      // A block for some screen sizes only: the size rules hide it on the others.
      if (n && Array.isArray(b.show)) n.classList.add('cms-show', ...b.show.map((x) => `cms-on-${x}`));
      return n;
    })
    .filter(Boolean);
  function blockNode(b) {
    switch (b?.type) {
      case 'text':
        return html('div', 'cms-block cms-text', b.html);
      case 'image':
        return b.src
          ? el(
              'figure',
              { className: 'cms-block cms-image' },
              el('img', { src: b.src, alt: b.alt, loading: 'lazy' }),
              b.caption ? el('figcaption', { textContent: b.caption }) : null,
            )
          : null;
      case 'columns':
        return el(
          'div',
          { className: `cms-block cms-columns cms-cols-${b.columns.length}` },
          ...b.columns.map((c) => html('div', 'cms-column', c)),
        );
      case 'button':
        return b.href
          ? el(
              'p',
              { className: 'cms-block cms-button' },
              el('a', { className: 'cms-button-link', href: b.href, textContent: b.text || b.href }),
            )
          : null;
      case 'quote':
        return el(
          'blockquote',
          { className: 'cms-block cms-quote' },
          el('p', { textContent: b.text }),
          b.cite ? el('footer', { textContent: b.cite }) : null,
        );
      case 'divider':
        return el('hr', { className: 'cms-block cms-divider' });
      case 'html':
        return html('div', 'cms-block cms-html', b.html);
      case 'form': {
        const n = el('div', { className: 'cms-block cms-form-block' });
        n.dataset.cmsForm = b.form;
        return n;
      }
      case 'gallery': {
        const pics = b.images
          .filter((i) => i.src)
          .map((i) => {
            const img = el('img', { src: i.src, alt: i.alt, loading: 'lazy' });
            if (i.focus) img.style.objectPosition = `${Number(i.focus.x)}% ${Number(i.focus.y)}%`;
            return el('figure', {}, img, i.caption ? el('figcaption', { textContent: i.caption }) : null);
          });
        if (!pics.length) return null;
        if (b.layout !== 'slider')
          return el('div', { className: `cms-block cms-gallery cms-gallery-grid cms-gallery-cols-${Number(b.columns)}` }, ...pics);
        const n = el(
          'div',
          { className: 'cms-block cms-gallery cms-gallery-slider', role: 'group', ariaLabel: 'Pictures', tabIndex: 0 },
          ...pics,
        );
        return n;
      }
      case 'table': {
        const row = (r, tag) =>
          el(
            'tr',
            {},
            ...r.map((c) => {
              const cell = el(tag, { textContent: c });
              if (tag === 'th') cell.scope = 'col';
              return cell;
            }),
          );
        const [first, ...rest] = b.rows;
        return el(
          'div',
          { className: 'cms-block cms-table' },
          el(
            'table',
            {},
            b.caption ? el('caption', { textContent: b.caption }) : null,
            b.header ? el('thead', {}, row(first, 'th')) : null,
            el('tbody', {}, ...(b.header ? rest : b.rows).map((r) => row(r, 'td'))),
          ),
        );
      }
      case 'accordion': {
        const n = el(
          'div',
          { className: 'cms-block cms-accordion' },
          ...b.items.map((x) => el('details', {}, el('summary', { textContent: x.question }), html('div', 'cms-answer', x.answer))),
        );
        if (b.faq) n.dataset.cmsFaq = '';
        return n;
      }
      case 'file': {
        const size =
          typeof b.size === 'number'
            ? b.size >= 1048576
              ? `${(b.size / 1048576).toFixed(1)} MB`
              : `${Math.max(1, Math.round(b.size / 1024))} KB`
            : '';
        const about = [b.kind, size].filter(Boolean).join(', ');
        const a = el('a', { className: 'cms-file-link', href: b.href, textContent: b.label || b.href.split('/').pop() });
        a.setAttribute('download', '');
        return el(
          'p',
          { className: 'cms-block cms-file' },
          a,
          about ? el('span', { className: 'cms-file-about', textContent: ` (${about})` }) : null,
        );
      }
      case 'embed': {
        // src was worked out by the server from an allow-listed provider's address.
        if (!b.src || !/^https:\/\//.test(b.src)) return null;
        const frame = el('iframe', {
          src: b.src,
          title: b.title || 'Embedded content',
          loading: 'lazy',
          allowFullscreen: true,
          referrerPolicy: 'strict-origin-when-cross-origin',
        });
        frame.setAttribute('allow', 'fullscreen; encrypted-media; picture-in-picture');
        frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups');
        const n = el('div', { className: `cms-block cms-embed cms-embed-${String(b.provider).replace(/[^a-z]/g, '')}` }, frame);
        if (b.height) n.style.height = `${Number(b.height)}px`;
        else n.style.aspectRatio = b.ratio === '4 / 3' ? '4 / 3' : '16 / 9';
        return n;
      }
      case 'synced': {
        // Filled with the published block by fillSynced (synced blocks never hold others).
        if (inSynced) return null;
        const n = el('div', { className: 'cms-block cms-synced' });
        n.dataset.cmsSynced = b.block;
        return n;
      }
      default:
        return null;
    }
  }
}
/** The default look for sections, placed first in <head> so the site's own styles win. */
// This module's own version (the server adds ?v= to every import), so the stylesheet is the long-cached one too.
const VERSION = new URL(import.meta.url).searchParams.get('v');
export function sectionsStyle() {
  const href = `${BASE}/sections.css`;
  // The server may have put it there already, with or without a version.
  if ([...document.querySelectorAll('link[rel=stylesheet]')].some((l) => l.getAttribute('href')?.split('?')[0] === href)) return;
  document.head.prepend(el('link', { rel: 'stylesheet', href: VERSION ? `${href}?v=${VERSION}` : href }));
}
export const content = new Map(); // key -> {type, value}
export const painted = new WeakMap();
export const unsaved = new Set(); // elements whose text did not save: never repainted, so the editor's typing is kept

// What the page's own HTML shows for each key, kept before anything is painted over it: visitors see this until the
// key is first published, so the list of changes can show it as what is live.
export const pageOwn = new Map();
/** The server drew every size's version (span.cms-size, or <source>s in a <picture>): this script shows one at a time. */
export function unwrapSizes(n) {
  const boxes = [...n.children].filter((c) => c.classList.contains('cms-size'));
  if (boxes.length) n.replaceChildren(...(boxes.find((b) => b.classList.contains('cms-on-desktop'))?.childNodes ?? []));
  const pic = n.parentElement;
  if (n.tagName === 'IMG' && pic?.tagName === 'PICTURE' && pic.hasAttribute('data-cms-picture'))
    pic.querySelectorAll(':scope > source').forEach((x) => x.remove());
}
// The page's own HTML as a record (one per key, so painting it twice is noticed), for sizes with nothing saved.
export const ownRecords = new Map();
export const ownRecord = (n) => {
  const k = n.dataset.cms;
  if (!ownRecords.has(k)) ownRecords.set(k, { type: typeOf(n), value: pageOwn.get(k) });
  return ownRecords.get(k);
};
// For visitors, an element the server already filled (renderPage marks it data-cms-rendered) is kept as sent: it
// already shows the published value, with every size's version and the rules that pick one. Editors repaint all.
let keepServerFill = false;
export function keepServerFilled() {
  keepServerFill = true;
  // Sections the server drew still need their default look.
  if (document.querySelector('[data-cms][data-cms-rendered] .cms-block')) sectionsStyle();
}
const serverFilled = (n) => keepServerFill && n.hasAttribute('data-cms-rendered');
export function paint(n) {
  if (serverFilled(n)) return;
  const key = n.dataset.cms;
  if (!pageOwn.has(key)) {
    unwrapSizes(n);
    pageOwn.set(key, typeOf(n) === 'sections' ? (n.innerHTML.trim() ? [{ type: 'text', html: n.innerHTML }] : []) : read(n));
  }
  if (n.isContentEditable || unsaved.has(n)) return;
  const found = itemFor(key);
  n.toggleAttribute('data-cms-sized', !!found && found !== content.get(key)); // its own version for the size shown
  // Nothing saved for this size or for desktop: the page's own HTML, put back if another version was showing.
  const item = found ?? (painted.has(n) ? ownRecord(n) : null);
  if (!item || painted.get(n) === item) return;
  painted.set(n, item);
  const { type, value } = item;
  if (type === 'text') n.textContent = value;
  else if (type === 'rich')
    n.innerHTML = value; // sanitised by the server
  else if (type === 'sections') {
    sectionsStyle();
    n.replaceChildren(...sectionNodes(value));
  } else if (type === 'image') {
    picture(n, value);
    n.alt = value.alt;
  } else {
    n.href = value.href;
    n.textContent = value.text;
  }
}
export const nodes = () => [...document.querySelectorAll('[data-cms]')];
export const paintAll = () => nodes().forEach(paint);
// Crossing a breakpoint shows that size's versions.
for (const q of Object.values(sizeQueries)) q.addEventListener('change', () => chosenSize ?? paintAll());

export function read(n) {
  switch (typeOf(n)) {
    case 'sections': {
      const stored = itemFor(n.dataset.cms);
      if (stored?.type === 'sections') return stored.value;
      // Never saved: what the page shows becomes the first text section.
      return n.innerHTML.trim() ? [{ type: 'text', html: n.innerHTML }] : [];
    }
    case 'rich':
      return n.innerHTML;
    case 'image': {
      const src = n.getAttribute('src') || '';
      const stored = itemFor(n.dataset.cms)?.value;
      return { src, alt: n.alt, ...(stored?.src === src && stored.focus && { focus: stored.focus }) };
    }
    case 'link':
      return { href: n.getAttribute('href') || '', text: n.textContent };
    default:
      return n.textContent;
  }
}

/** Fetches records for keys on the page (and the also keys) that we have not asked about yet. */
export const asked = new Set();
export async function load(path, use, also = []) {
  // Each key in this page's language (and the default one), with its phone and tablet versions.
  const keys = [
    ...new Set([
      ...also,
      ...nodes()
        .filter((n) => !serverFilled(n))
        .flatMap((n) =>
          (here.lang ? [n.dataset.cms, storeKey(n.dataset.cms)] : [n.dataset.cms]).flatMap((k) => [k, `${k}@phone`, `${k}@tablet`]),
        ),
    ]),
  ].filter((k) => !asked.has(k) && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}(@[a-z]{2,3})?(@(phone|tablet))?$/.test(k));
  keys.forEach((k) => asked.add(k));
  const extra = PREVIEW && path === '/content' ? `&preview=${PREVIEW}` : '';
  const parts = [];
  for (let i = 0; i < keys.length; i += 50) parts.push(keys.slice(i, i + 50));
  // All at once; used in order (a translation wins over the original whichever comes first).
  const found = await Promise.all(parts.map((part) => api(`${path}?keys=${encodeURIComponent(part.join(','))}${extra}`)));
  found.forEach(use);
}
// What the page code acts on. A change that adds none of these (a carousel turning, a ticker) is ignored.
const WATCHED = [
  '[data-cms]',
  '[data-cms-collection]',
  '[data-cms-item]',
  '[data-cms-form]',
  '[data-cms-search]',
  '[data-cms-synced]',
  '[data-cms-comments]',
].join(',');
const addsWatched = (records) =>
  records.some((r) => [...r.addedNodes].some((n) => n.nodeType === 1 && (n.matches(WATCHED) || n.querySelector(WATCHED))));
/** Runs run() after the page adds elements it acts on, once per burst of changes (a framework drawing a list). */
export function watch(run) {
  let soon = 0;
  new MutationObserver((records) => {
    if (soon || !addsWatched(records)) return;
    soon = setTimeout(() => {
      soon = 0;
      run().catch((e) => console.warn('[contentment]', e.message));
    }, 50);
  }).observe(document.body, { childList: true, subtree: true });
}

/** The size an editor chose to see and edit (null: the window's own). */
export function setChosenSize(size) {
  chosenSize = size;
}

/** Fills empty synced-block placeholders with the published blocks (in this page's language when translated). */
const syncedAsked = new Map();
export async function fillSynced() {
  const spots = [...document.querySelectorAll('[data-cms-synced]')].filter(
    (n) => !n.childElementCount && /^[a-z0-9][a-z0-9-]{0,59}$/.test(n.dataset.cmsSynced),
  );
  const names = [...new Set(spots.map((n) => n.dataset.cmsSynced))].filter((n) => !syncedAsked.has(n));
  for (let i = 0; i < names.length; i += 25) {
    const part = names.slice(i, i + 25);
    const keys = part.flatMap((n) => [`block:${n}`, ...(here.lang ? [`block:${n}@${here.lang}`] : [])]);
    const extra = PREVIEW ? `&preview=${PREVIEW}` : '';
    const found = await api(`/content?keys=${encodeURIComponent(keys.join(','))}${extra}`);
    for (const n of part) syncedAsked.set(n, (here.lang && found[`block:${n}@${here.lang}`]) || found[`block:${n}`] || null);
  }
  for (const n of spots) {
    const v = syncedAsked.get(n.dataset.cmsSynced);
    if (v?.type === 'sections' && !n.childElementCount) {
      sectionsStyle();
      n.replaceChildren(...sectionNodes(v.value, { inSynced: true }));
    }
  }
}
