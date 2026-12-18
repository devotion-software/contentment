/*
 * Fills a page on the server so crawlers see the content. Only the elements that
 * change are rewritten; the rest of the document is left exactly as written.
 */
import { parseDocument } from 'htmlparser2';
import { findAll, findOne, textContent, appendChild, replaceElement } from 'domutils';
import render from 'dom-serializer';
import { metaTags, escapeHtml } from './seo.js';
import { sectionsHtml, focusCss } from './sections.js';
import { VARIANT_SIZES, mediaOf, onClasses } from './sizes.js';

// Elements whose text is written out without escaping: a value placed in them could become markup or run.
export const UNSAFE = new Set(['script', 'style', 'iframe', 'xmp', 'noembed', 'noframes', 'noscript', 'plaintext']);
const parse = (html) => parseDocument(html, { withStartIndices: true, withEndIndices: true });
const isTag = (n) => n.type === 'tag' || n.type === 'script' || n.type === 'style';
const has = (n, a) => Object.hasOwn(n.attribs, a);
const setChildren = (n, nodes) => {
  n.children = [];
  for (const child of nodes) appendChild(n, child);
};
const setText = (n, text) => setChildren(n, [{ type: 'text', data: String(text), parent: null, prev: null, next: null }]);
const setHtml = (n, html) => setChildren(n, [...parseDocument(html).children]);
const elements = (root) => findAll(() => true, root.children ?? []);
const within = (n) => [n, ...elements(n)];

/** Puts a picture's focal point over any object-position the template set (its other styles are kept). */
function setFocus(n, focus) {
  const css = focusCss(focus);
  if (!css) return;
  const own = (n.attribs.style ?? '')
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d && !/^object-position\s*:/i.test(d));
  n.attribs.style = [...own, css].join('; ');
}

function paint(n, item, srcset) {
  if (UNSAFE.has(n.name) || !item) return;
  const { type, value } = item;
  if (type === 'text') setText(n, value);
  else if (type === 'rich') setHtml(n, value);
  else if (type === 'sections') setHtml(n, sectionsHtml(value));
  else if (type === 'image' && n.name === 'img') {
    if (value.src) {
      n.attribs.src = value.src;
      const set = srcset?.(value.src);
      if (set) Object.assign(n.attribs, { srcset: set, sizes: n.attribs.sizes ?? '100vw' });
      else delete n.attribs.srcset;
    }
    n.attribs.alt = value.alt;
    setFocus(n, value.focus);
  } else if (type === 'link' && n.name === 'a') {
    n.attribs.href = value.href;
    setText(n, value.text);
  }
}

// Elements whose content is plain text to the browser: they cannot hold one wrapper per screen size.
const RAW_TEXT = new Set(['title', 'textarea', 'option']);
const tagNode = (html) => parseDocument(html).children[0];

/**
 * Paints an element with its desktop value and, where they exist, its phone and tablet versions. Text, rich text,
 * sections and link labels get one wrapper per version (span.cms-size, shown on its sizes by the size rules); a
 * picture gets <source media> entries in a <picture> around it. Returns the <picture> when one was added.
 */
function paintSized(n, sized, data) {
  const own = VARIANT_SIZES.filter((s) => sized[s] && (!sized.desktop || sized[s].type === sized.desktop.type));
  if (!own.length || UNSAFE.has(n.name) || RAW_TEXT.has(n.name)) {
    paint(n, sized.desktop, data.srcset);
    return null;
  }
  if (n.name === 'img') {
    if (sized.desktop) paint(n, sized.desktop, data.srcset);
    if (sized.desktop?.type && sized.desktop.type !== 'image') return null;
    const media = mediaOf(data.breakpoints);
    const pic = tagNode('<picture data-cms-picture=""></picture>');
    for (const s of own) {
      const src = sized[s].value?.src;
      if (sized[s].type !== 'image' || !src) continue;
      const set = data.srcset?.(src);
      appendChild(
        pic,
        tagNode(
          `<source media="${escapeHtml(media[s])}" srcset="${escapeHtml(set || src)}"${set ? ` sizes="${escapeHtml(n.attribs.sizes ?? '100vw')}"` : ''}>`,
        ),
      );
    }
    if (!pic.children.length) return null;
    replaceElement(n, pic);
    appendChild(pic, n);
    return pic;
  }
  // One wrapper per version. The desktop one shows on desktop and on every size without its own.
  const first = n.children;
  const wrap = (sizes, item) => {
    const box = tagNode(`<span class="cms-size ${onClasses(sizes)}"></span>`);
    if (item) {
      const copy = { ...n, attribs: { ...n.attribs }, children: [] };
      paint(copy, item, data.srcset);
      setChildren(box, copy.children);
      if (item.type === 'link' && sizes.includes('desktop') && item.value?.href) n.attribs.href = item.value.href;
    } else setChildren(box, first);
    return box;
  };
  const boxes = [
    wrap(['desktop', ...VARIANT_SIZES.filter((s) => !own.includes(s))], sized.desktop),
    ...own.map((s) => wrap([s], sized[s])),
  ];
  setChildren(n, boxes);
  return null;
}

/** item.author.name for "author.name". Own properties only, so "__proto__" and the like find nothing. */
const lookup = (item, path) => {
  let v = item;
  for (const part of path.split('.')) {
    if (v === null || typeof v !== 'object' || !Object.hasOwn(v, part)) return undefined;
    v = v[part];
  }
  return v;
};
const insideTemplate = (n) => {
  for (let p = n.parent; p; p = p.parent) if (p.name === 'template') return true;
  return false;
};

/*
 * rich: the dotted paths that really are rich text fields (see richPaths). data-field-type="rich" only
 * shows a value as HTML when its field is one of them; a text value is always text, whatever the template says.
 */
function fill(nodes, item, locale, srcset, rich = new Set(), prefix = '', langPath = '') {
  for (const n of nodes) {
    if (!isTag(n) || insideTemplate(n)) continue;
    if (has(n, 'data-cms-href')) {
      const href = n.attribs['data-cms-href'].replace(/\{(\w+)\}/g, (m, k) => {
        const v = lookup(item, k);
        return ['string', 'number'].includes(typeof v) ? encodeURIComponent(v) : '';
      });
      // On a page in another language, a link to one of the site's own addresses stays in that language
      // ("/blog/{slug}" on a French page is /fr/blog/<the French slug>).
      const local = langPath && /^\/(?!\/)/.test(href) && href !== langPath && !href.startsWith(`${langPath}/`);
      n.attribs.href = local ? (href === '/' ? langPath : langPath + href) : href;
    }
    const name = n.attribs['data-field'];
    if (name === undefined || UNSAFE.has(n.name)) continue;
    const v = lookup(item, name);
    const type = n.attribs['data-field-type'];
    // A sections field (and only one: the collection says which fields are) is drawn by sectionsHtml, which escapes.
    if (type === 'sections' && Array.isArray(v) && rich.has(prefix + name)) setHtml(n, sectionsHtml(v));
    else if (Array.isArray(v)) {
      // Repeatable blocks: the element holds a <template> that is copied once per block.
      const template = n.children.find((c) => c.name === 'template');
      if (!template) continue;
      n.children = [template];
      for (const entry of v) {
        for (const child of template.children) {
          const copy = child.cloneNode(true);
          if (isTag(copy)) fill(within(copy), entry, locale, srcset, rich, `${prefix}${name}.`, langPath);
          appendChild(n, copy);
        }
      }
    } else if (v === undefined || v === null) setText(n, '');
    else if (n.name === 'img') {
      if (v.src) {
        Object.assign(n.attribs, { src: v.src, alt: v.alt });
        const set = srcset?.(v.src);
        if (set) Object.assign(n.attribs, { srcset: set, sizes: n.attribs.sizes ?? '100vw' });
        setFocus(n, v.focus);
      } else n.attribs.hidden = '';
    } else if (typeof v === 'object') {
      if (v.src !== undefined) continue;
      setText(n, v.text || v.href || ''); // a related item without a link shows nothing: name its field instead
      if (v.href && n.name === 'a') n.attribs.href = v.href;
    } else if (type === 'rich' && rich.has(prefix + name)) setHtml(n, v);
    else if (type === 'date') setText(n, showDate(v, locale));
    else setText(n, v);
  }
}

const marked = (n) => isTag(n) && n.attribs && ['data-cms', 'data-cms-collection', 'data-cms-item'].some((a) => has(n, a));

/**
 * data: { content, listItems(element) -> items, item(element) -> item|null, locale, richPaths(collection) -> Set }
 * meta: values to put in <head>; anything empty keeps the page's own tag.
 */
export async function renderHtml(html, data, meta) {
  const doc = parse(html);
  const edits = []; // [start, end, replacement]
  // Outermost marked elements only, so replacements never overlap.
  const roots = [];
  (function walk(nodes) {
    for (const n of nodes) {
      if (marked(n)) roots.push(n);
      else if (n.children && n.name !== 'template') walk(n.children);
    }
  })(doc.children);

  // Where an element ends in the source. One closed implicitly (<p>a<p>b) has an end index that reaches into the
  // next element's start tag; it ends after its own content instead.
  const endOf = (n) => {
    const raw = html.slice(n.startIndex, n.endIndex + 1);
    if (!n.children?.length || closingTag(n.name).test(raw)) return n.endIndex + 1;
    return endOf(n.children.at(-1));
  };

  // Every list and single item the page shows, asked for all at once (each is still used where it stands).
  const pending = new Map();
  for (const root of roots)
    for (const n of within(root)) {
      let p;
      if (has(n, 'data-cms-collection')) p = n.children.some((c) => c.name === 'template') ? data.listItems(n) : null;
      else if (has(n, 'data-cms-item')) p = data.item(n);
      if (p) {
        p.catch(() => {}); // a failure is thrown where the result is used
        pending.set(n, p);
      }
    }

  for (const root of roots) {
    const end = endOf(root); // measured before filling replaces the children
    let outer = root; // or the <picture> put around it for phone and tablet pictures
    for (const n of within(root)) {
      if (has(n, 'data-cms-collection')) {
        const template = n.children.find((c) => c.name === 'template');
        const items = template && (await pending.get(n));
        if (!items) continue;
        for (const item of items) {
          for (const child of template.children) {
            const copy = child.cloneNode(true);
            if (isTag(copy)) {
              fill(within(copy), item, data.locale, data.srcset, data.richPaths?.(n.attribs['data-cms-collection']), '', data.langPath);
              // Each item says which one it is, so editors can open it in the dashboard.
              copy.attribs['data-cms-of'] = n.attribs['data-cms-collection'];
              if (/^[\w-]+$/.test(item.id ?? '')) copy.attribs['data-cms-id'] = item.id;
            }
            appendChild(n, copy);
          }
        }
        n.attribs['data-cms-rendered'] = '';
      } else if (has(n, 'data-cms-item')) {
        const item = await pending.get(n);
        if (item) {
          fill(within(n), item, data.locale, data.srcset, data.richPaths?.(n.attribs['data-cms-item']), '', data.langPath);
          n.attribs['data-cms-rendered'] = '';
          if (/^[\w-]+$/.test(item.id ?? '')) n.attribs['data-cms-id'] = item.id;
        } else n.attribs['data-cms-missing'] = '';
      }
      if (has(n, 'data-cms')) {
        const key = n.attribs['data-cms'];
        const get = (k) => (Object.hasOwn(data.content, k) ? data.content[k] : undefined);
        const sized = { desktop: get(key), phone: get(`${key}@phone`), tablet: get(`${key}@tablet`) };
        if (sized.desktop || sized.phone || sized.tablet) {
          const pic = paintSized(n, sized, data);
          if (pic && n === root) outer = pic;
        }
        // Filled with everything published for it (or nothing is), so visitors' browsers need not ask again.
        if (!insideTemplate(n) && !UNSAFE.has(n.name)) n.attribs['data-cms-rendered'] = '';
      }
    }
    edits.push([root.startIndex, end, render(outer, { encodeEntities: 'utf8' })]);
  }

  // Head: replace the tags we have values for and add the missing ones.
  const head = findOne((n) => n.name === 'head', doc.children);
  if (head) {
    const added = [];
    // Structured data is matched by its @type, so a page that already has a BlogPosting gets it replaced, not doubled.
    const ldType = (text) => {
      try {
        return JSON.parse(text)['@type'];
      } catch {
        return undefined;
      }
    };
    const id = (name, a, text) =>
      name === 'title'
        ? 'title'
        : name === 'link'
          ? `link:${a.rel}${a.hreflang ? `:${a.hreflang}` : a.type ? `:${a.type}:${a.href}` : ''}`
          : name === 'script'
            ? a.type === 'application/ld+json' && ldType(text)
              ? `script:ld:${ldType(text)}`
              : null
            : `meta:${a.name ?? a.property}`;
    const existing = new Map();
    for (const n of head.children.filter(isTag)) {
      const key = id(n.name, n.attribs, textContent(n));
      if (key && !existing.has(key)) existing.set(key, n);
    }
    const used = new Set();
    for (const [name, attribs, text] of metaTags(meta)) {
      const old = existing.get(id(name, attribs, text));
      // A <title data-cms> is the editor's: it is filled like any other content, never replaced here.
      if (name === 'title' && old && marked(old)) continue;
      const pairs = Object.entries(attribs)
        .map(([k, v]) => ` ${k}="${escapeHtml(v)}"`)
        .join('');
      const tag =
        name === 'title'
          ? `<title>${escapeHtml(text)}</title>`
          : name === 'script'
            ? `<script${pairs}>${text}</script>`
            : `<${name}${pairs}>`;
      if (old && !used.has(old)) {
        used.add(old);
        edits.push([old.startIndex, old.endIndex + 1, tag]);
      } else added.push(tag);
    }
    // Search the page itself: lower-casing a copy can change its length (İ becomes two characters) and shift positions.
    const closing = /<\/head\s*>/gi;
    closing.lastIndex = head.startIndex;
    const close = closing.exec(html)?.index ?? -1;
    if (added.length && close >= 0) edits.push([close, close, `${added.join('\n')}\n`]);
    // A referrer policy only covers what loads after it, so it goes first in <head>.
    if (meta?.referrer) {
      const opening = /<head\b[^>]*>/gi;
      opening.lastIndex = head.startIndex;
      const m = opening.exec(html);
      if (m) edits.push([m.index + m[0].length, m.index + m[0].length, `<meta name="referrer" content="${escapeHtml(meta.referrer)}">`]);
    }
  }

  // Applied in one pass. At the same position, the edit made later goes first (an insertion before a replacement).
  const ordered = edits.map((e, i) => [...e, i]).sort((a, b) => a[0] - b[0] || b[3] - a[3]);
  const out = [];
  let at = 0;
  for (const [start, end, text] of ordered) {
    if (start < at) continue; // overlaps an edit already made
    out.push(html.slice(at, start), text);
    at = end;
  }
  out.push(html.slice(at));
  return out.join('');
}

const closings = new Map();
const closingTag = (name) => {
  let re = closings.get(name);
  if (!re) closings.set(name, (re = new RegExp(`</${name}\\s*>$`, 'i')));
  return re;
};

/** A date as the visitor reads it. A plain YYYY-MM-DD is that calendar day anywhere; anything else unreadable is shown as stored. */
const dateFormats = new Map();
function showDate(v, locale) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(v));
  const d = new Date(day ? `${v}T12:00Z` : v);
  if (!Number.isFinite(d.getTime())) return String(v);
  const key = `${locale}|${day}`;
  let format = dateFormats.get(key);
  if (!format) {
    if (dateFormats.size > 100) dateFormats.clear();
    try {
      format = new Intl.DateTimeFormat(locale, { timeZone: day ? 'UTC' : undefined });
    } catch {
      return d.toLocaleDateString(locale, { timeZone: day ? 'UTC' : undefined }); // an odd locale: as before
    }
    dateFormats.set(key, format);
  }
  return format.format(d);
}

/*
 * What renderPage needs to know about a page before filling it, from one parse. Sites usually pass the same template
 * on every request, so the answer is kept for recent pages (by their HTML, up to a few megabytes in all).
 */
const outlines = new Map();
let outlinesSize = 0;
function outline(html) {
  const known = outlines.get(html);
  if (known) return known;
  const doc = parse(html);
  const title = findOne((n) => n.name === 'title', doc.children);
  const description = findOne((n) => n.name === 'meta' && n.attribs.name === 'description', doc.children);
  const root = findOne((n) => n.name === 'html', doc.children);
  const found = Object.freeze({
    keys: Object.freeze([...new Set(findAll((n) => has(n, 'data-cms'), doc.children).map((n) => n.attribs['data-cms']))]),
    defaults: Object.freeze({
      title: title ? textContent(title).trim() : '',
      description: description?.attribs.content ?? '',
      lang: root?.attribs.lang,
    }),
  });
  if (html.length < 1024 * 1024) {
    while (outlines.size && outlinesSize + html.length > 8 * 1024 * 1024) {
      const [oldest] = outlines.keys();
      outlinesSize -= oldest.length;
      outlines.delete(oldest);
    }
    outlines.set(html, found);
    outlinesSize += html.length;
  }
  return found;
}

/** The data-cms keys a page uses (templates included). */
/**
 * Puts new content inside elements of a page parsed with start and end indices, leaving the rest of the page exactly
 * as written (no second pass over the whole page). edits: [{ node, inner, attr? }], attr an attribute to add, as
 * written. Elements must not sit inside one another. Returns null when an element has no end tag of its own (the
 * caller then fills the parsed page instead).
 */
export function fillInner(html, edits) {
  let out = html;
  for (const { node: n, inner, attr } of [...edits].sort((a, b) => b.node.startIndex - a.node.startIndex)) {
    const closing = closingTag(n.name).exec(out.slice(n.startIndex, n.endIndex + 1));
    if (!closing) return null;
    const close = n.endIndex + 1 - closing[0].length;
    // Where its content starts (a '>' inside an attribute value cannot fool this).
    const openEnd = n.children.length ? n.children[0].startIndex : close;
    if (out[openEnd - 1] !== '>') return null;
    const open = attr ? `${out.slice(n.startIndex, openEnd - 1).replace(/\/$/, '')} ${attr}>` : out.slice(n.startIndex, openEnd);
    out = out.slice(0, n.startIndex) + open + inner + out.slice(close);
  }
  return out;
}

export function contentKeys(html) {
  return [...outline(html).keys];
}

/** The page's own <title> and description, used when nothing better is set. */
export function pageDefaults(html) {
  return { ...outline(html).defaults };
}
