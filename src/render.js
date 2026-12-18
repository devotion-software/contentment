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
    if (!n.children?.length || new RegExp(`</${n.name}\\s*>$`, 'i').test(raw)) return n.endIndex + 1;
    return endOf(n.children.at(-1));
  };

  for (const root of roots) {
    const end = endOf(root); // measured before filling replaces the children
    let outer = root; // or the <picture> put around it for phone and tablet pictures
    for (const n of within(root)) {
      if (has(n, 'data-cms-collection')) {
        const template = n.children.find((c) => c.name === 'template');
        const items = template && (await data.listItems(n));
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
        const item = await data.item(n);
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

  return edits.sort((a, b) => b[0] - a[0]).reduce((out, [start, end, text]) => out.slice(0, start) + text + out.slice(end), html);
}

/** A date as the visitor reads it. A plain YYYY-MM-DD is that calendar day anywhere; anything else unreadable is shown as stored. */
function showDate(v, locale) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(v));
  const d = new Date(day ? `${v}T12:00Z` : v);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString(locale, { timeZone: day ? 'UTC' : undefined }) : String(v);
}

/** The data-cms keys a page uses (templates included). */
export function contentKeys(html) {
  return [...new Set(findAll((n) => has(n, 'data-cms'), parse(html).children).map((n) => n.attribs['data-cms']))];
}

/** The page's own <title> and description, used when nothing better is set. */
export function pageDefaults(html) {
  const doc = parse(html);
  const title = findOne((n) => n.name === 'title', doc.children);
  const description = findOne((n) => n.name === 'meta' && n.attribs.name === 'description', doc.children);
  const root = findOne((n) => n.name === 'html', doc.children);
  return { title: title ? textContent(title).trim() : '', description: description?.attribs.content ?? '', lang: root?.attribs.lang };
}
