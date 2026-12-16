/*
 * Fills a page on the server so crawlers see the content. Only the elements that
 * change are rewritten; the rest of the document is left exactly as written.
 */
import { parseDocument } from 'htmlparser2';
import { findAll, findOne, textContent, appendChild } from 'domutils';
import render from 'dom-serializer';
import { metaTags, escapeHtml } from './seo.js';

// Elements whose text is written out without escaping: a value placed in them could become markup or run.
export const UNSAFE = new Set(['script', 'style', 'iframe', 'xmp', 'noembed', 'noframes', 'noscript', 'plaintext']);
const parse = (html) => parseDocument(html, { withStartIndices: true, withEndIndices: true });
const isTag = (n) => n.type === 'tag' || n.type === 'script' || n.type === 'style';
const has = (n, a) => Object.hasOwn(n.attribs, a);
const setChildren = (n, nodes) => { n.children = []; for (const child of nodes) appendChild(n, child); };
const setText = (n, text) => setChildren(n, [{ type: 'text', data: String(text), parent: null, prev: null, next: null }]);
const setHtml = (n, html) => setChildren(n, [...parseDocument(html).children]);
const elements = (root) => findAll(() => true, root.children ?? []);
const within = (n) => [n, ...elements(n)];

function paint(n, item, srcset) {
  if (UNSAFE.has(n.name) || !item) return;
  const { type, value } = item;
  if (type === 'text') setText(n, value);
  else if (type === 'rich') setHtml(n, value);
  else if (type === 'image' && n.name === 'img') {
    if (value.src) { n.attribs.src = value.src; const set = srcset?.(value.src); if (set) Object.assign(n.attribs, { srcset: set, sizes: n.attribs.sizes ?? '100vw' }); else delete n.attribs.srcset; }
    n.attribs.alt = value.alt;
  } else if (type === 'link' && n.name === 'a') { n.attribs.href = value.href; setText(n, value.text); }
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
const insideTemplate = (n) => { for (let p = n.parent; p; p = p.parent) if (p.name === 'template') return true; return false; };

/*
 * rich: the dotted paths that really are rich text fields (see richPaths). data-field-type="rich" only
 * shows a value as HTML when its field is one of them; a text value is always text, whatever the template says.
 */
function fill(nodes, item, locale, srcset, rich = new Set(), prefix = '') {
  for (const n of nodes) {
    if (!isTag(n) || insideTemplate(n)) continue;
    if (has(n, 'data-cms-href')) n.attribs.href = n.attribs['data-cms-href'].replace(/\{(\w+)\}/g, (m, k) => encodeURIComponent(item[k] ?? ''));
    const name = n.attribs['data-field'];
    if (name === undefined || UNSAFE.has(n.name)) continue;
    const v = lookup(item, name);
    const type = n.attribs['data-field-type'];
    if (Array.isArray(v)) {
      // Repeatable blocks: the element holds a <template> that is copied once per block.
      const template = n.children.find((c) => c.name === 'template');
      if (!template) continue;
      n.children = [template];
      for (const entry of v) {
        for (const child of template.children) {
          const copy = child.cloneNode(true);
          if (isTag(copy)) fill(within(copy), entry, locale, srcset, rich, `${prefix}${name}.`);
          appendChild(n, copy);
        }
      }
    } else if (v === undefined || v === null) setText(n, '');
    else if (n.name === 'img') { if (v.src) { Object.assign(n.attribs, { src: v.src, alt: v.alt }); const set = srcset?.(v.src); if (set) Object.assign(n.attribs, { srcset: set, sizes: n.attribs.sizes ?? '100vw' }); } else n.attribs.hidden = ''; }
    else if (typeof v === 'object') {
      if (v.src !== undefined) continue;
      setText(n, v.text || v.href);
      if (v.href && n.name === 'a') n.attribs.href = v.href;
    } else if (type === 'rich' && rich.has(prefix + name)) setHtml(n, v);
    else if (type === 'date') setText(n, new Date(`${v}T12:00Z`).toLocaleDateString(locale, { timeZone: 'UTC' }));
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

  for (const root of roots) {
    for (const n of within(root)) {
      if (has(n, 'data-cms-collection')) {
        const template = n.children.find((c) => c.name === 'template');
        const items = template && (await data.listItems(n));
        if (!items) continue;
        for (const item of items) {
          for (const child of template.children) {
            const copy = child.cloneNode(true);
            if (isTag(copy)) fill(within(copy), item, data.locale, data.srcset, data.richPaths?.(n.attribs['data-cms-collection']));
            appendChild(n, copy);
          }
        }
        n.attribs['data-cms-rendered'] = '';
      } else if (has(n, 'data-cms-item')) {
        const item = await data.item(n);
        if (item) { fill(within(n), item, data.locale, data.srcset, data.richPaths?.(n.attribs['data-cms-item'])); n.attribs['data-cms-rendered'] = ''; if (/^[\w-]+$/.test(item.id ?? '')) n.attribs['data-cms-id'] = item.id; }
        else n.attribs['data-cms-missing'] = '';
      }
      if (has(n, 'data-cms') && Object.hasOwn(data.content, n.attribs['data-cms'])) paint(n, data.content[n.attribs['data-cms']], data.srcset);
    }
    edits.push([root.startIndex, root.endIndex + 1, render(root, { encodeEntities: 'utf8' })]);
  }

  // Head: replace the tags we have values for and add the missing ones.
  const head = findOne((n) => n.name === 'head', doc.children);
  if (head) {
    const added = [];
    const id = (name, a) => (name === 'title' ? 'title' : name === 'link' ? `link:${a.rel}${a.hreflang ? `:${a.hreflang}` : ''}` : name === 'script' ? `script:${a.type}:${Math.random()}` : `meta:${a.name ?? a.property}`);
    const existing = new Map(head.children.filter(isTag).map((n) => [id(n.name, n.attribs), n]));
    for (const [name, attribs, text] of metaTags(meta)) {
      const pairs = Object.entries(attribs).map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join('');
      const tag = name === 'title' ? `<title>${escapeHtml(text)}</title>` : name === 'script' ? `<script${pairs}>${text}</script>` : `<${name}${pairs}>`;
      const old = existing.get(id(name, attribs));
      if (old) edits.push([old.startIndex, old.endIndex + 1, tag]);
      else added.push(tag);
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
