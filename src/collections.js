/* Collections (blog posts, products, ...) are declared in code; this validates and queries them. */
import { defineFeed } from './feeds.js';
import { defineDerived } from './derived.js';
import sanitizeHtml from 'sanitize-html';
import { HttpError, cleanValue, safeUrl } from './security.js';

const fail = (m) => {
  throw new HttpError(400, m);
};
const SIMPLE = ['text', 'rich', 'image', 'link', 'number', 'boolean', 'date', 'select'];
const TYPES = [...SIMPLE, 'sections', 'relation', 'list'];
const QUERYABLE = ['text', 'number', 'boolean', 'date', 'select', 'relation'];
const RESERVED = ['id', 'slug', 'createdAt', 'publishedAt', 'modifiedAt', 'lang'];
/** Field types translated by default: the wording. Numbers, dates, yes/no, choices and relations are shared. */
const WORDING = ['text', 'rich', 'sections', 'link', 'image'];
const ID = /^[a-f0-9]{24}$/;
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);

function parseField(field, spec, nested) {
  const f = typeof spec === 'string' ? { type: spec } : { ...spec };
  if (!/^[a-z]\w{0,39}$/.test(field) || RESERVED.includes(field)) throw new TypeError(`Invalid field name "${field}"`);
  if (!(nested ? SIMPLE : TYPES).includes(f.type)) throw new TypeError(`Unknown field type "${f.type}"${nested ? ' inside a list' : ''}`);
  if (f.type === 'select' && !f.options?.length) throw new TypeError(`Field "${field}" needs options`);
  const out = {
    name: field,
    label: f.label ?? field[0].toUpperCase() + field.slice(1),
    type: f.type,
    required: !!f.required,
    options: f.options,
    ...(f.path && f.type === 'text' && { path: true }),
  };
  if (f.translate !== undefined && typeof f.translate !== 'boolean')
    throw new TypeError(`Field "${field}": translate must be true or false`);
  if (f.type === 'relation') {
    if (!/^[a-z][a-z0-9_-]{0,39}$/.test(f.collection ?? ''))
      throw new TypeError(`Field "${field}" needs the name of the collection it points to`);
    Object.assign(out, { collection: f.collection, many: !!f.many });
  }
  if (f.type === 'list') {
    out.max = Math.min(Number(f.max) || 50, 200);
    out.fields = parseFields(f.fields, true, `list "${field}"`);
  }
  // With languages, whether each language has its own value (a list is translated as a whole). A page address is shared.
  if (!nested)
    out.translate =
      f.translate ??
      (!out.path &&
        (WORDING.includes(out.type) || (out.type === 'list' && [...out.fields.values()].some((x) => WORDING.includes(x.type)))));
  return out;
}
function parseFields(config = {}, nested, where) {
  const fields = new Map();
  for (const [name, spec] of Object.entries(config)) fields.set(name, parseField(name, spec, nested));
  if (!fields.size) throw new TypeError(`${where} has no fields`);
  return fields;
}

/** Icons a collection can show in the dashboard menu (`icon` option). */
export const COLLECTION_ICONS = [
  'collection',
  'article',
  'calendar',
  'heart',
  'paw',
  'tag',
  'box',
  'star',
  'user',
  'folder',
  'image',
  'megaphone',
  'map',
  'book',
];

export function defineCollections(config = {}) {
  const out = new Map();
  for (const [name, c] of Object.entries(config)) {
    if (!/^[a-z][a-z0-9_-]{0,39}$/.test(name)) throw new TypeError(`Invalid collection name "${name}"`);
    const fields = parseFields(c.fields, false, `Collection "${name}"`);
    if (c.icon !== undefined && !COLLECTION_ICONS.includes(c.icon))
      throw new TypeError(`Collection "${name}": icon must be one of ${COLLECTION_ICONS.join(', ')}`);
    const titleField = c.titleField ?? [...fields.values()].find((f) => f.type === 'text')?.name;
    // nested: items can sit inside other items (menus, sections of a handbook), as deep as maxDepth (default 32).
    let nested = null;
    if (c.nested) {
      const maxDepth = c.nested === true ? 32 : c.nested.maxDepth;
      if (!Number.isInteger(maxDepth) || maxDepth < 1 || maxDepth > 32)
        throw new TypeError(`Collection "${name}": nested.maxDepth must be a whole number from 1 to 32`);
      nested = { maxDepth };
    }
    out.set(name, {
      name,
      label: c.label ?? name[0].toUpperCase() + name.slice(1),
      icon: c.icon ?? 'collection',
      titleField,
      fields,
      sort: c.sort ?? '-createdAt',
      seo: c.seo,
      feed: defineFeed(name, c.feed),
      derived: defineDerived(name, c.derived, fields),
      previewUrl: c.previewUrl,
      nested,
      archive: c.archive ?? null, // checked below, once every collection is known
    });
  }
  for (const c of out.values()) {
    for (const f of c.fields.values())
      if (f.type === 'relation' && !out.has(f.collection))
        throw new TypeError(`Field "${f.name}" points to unknown collection "${f.collection}"`);
  }
  for (const c of out.values()) {
    if (!c.archive) continue;
    c.archive = defineArchive(c, out);
    // An archive page is a page about a group of items, not an article.
    if (c.seo && !c.seo.schemaType) c.seo = { ...c.seo, schemaType: 'WebPage' };
  }
  return out;
}

/**
 * A taxonomy (categories, tags): a collection whose items group another's through a relation field, each with an
 * archive page listing them. { of: 'posts', field: 'category', perPage: 10, sort, serve, template }.
 */
function defineArchive(c, all) {
  const a = c.archive === true ? {} : c.archive;
  const say = (m) => {
    throw new TypeError(`Collection "${c.name}": archive${m}`);
  };
  if (!a || typeof a !== 'object') say(' must be { of, field, perPage }');
  const of = all.get(a.of);
  if (!of) say('.of must name another collection');
  if (of.name === c.name || of.archive) say('.of must be a collection of content, not a taxonomy');
  const f = of.fields.get(a.field);
  if (f?.type !== 'relation' || f.collection !== c.name) say(`.field must be a relation field of "${of.name}" pointing to "${c.name}"`);
  const perPage = a.perPage ?? 10;
  if (!Number.isInteger(perPage) || perPage < 1 || perPage > 100) say('.perPage must be a whole number from 1 to 100');
  if (a.sort !== undefined)
    try {
      parseQuery(of, { sort: a.sort });
    } catch (e) {
      say(`.sort: ${e.message}`);
    }
  if (a.serve !== undefined && typeof a.serve !== 'boolean') say('.serve must be true or false');
  const t = a.template;
  if (t !== undefined && typeof t !== 'function' && typeof t !== 'string' && !(t instanceof URL))
    say('.template must be HTML, a path or file URL of an HTML file, or a function');
  return { of: of.name, field: f.name, perPage, sort: a.sort ?? of.sort, serve: a.serve !== false, template: t };
}

/**
 * Dotted paths of a collection's rich text and sections fields ("body", "blocks.text", "author.bio" for one level of related items).
 * Only these values are sanitised HTML; templates may show them as HTML, everything else is text.
 */
export function richPaths(collections, name, depth = 0) {
  const c = collections.get(name);
  if (!c) return [];
  const out = [];
  const walk = (fields, prefix) => {
    for (const f of fields.values()) {
      // Sections are rendered as HTML too (by sectionsHtml), so they count here.
      if (f.type === 'rich' || f.type === 'sections') out.push(prefix + f.name);
      else if (f.type === 'list') walk(f.fields, `${prefix}${f.name}.`);
      else if (f.type === 'relation' && depth === 0)
        for (const p of richPaths(collections, f.collection, 1)) out.push(`${prefix}${f.name}.${p}`);
    }
  };
  walk(c.fields, '');
  return out;
}

/** Fields as plain data, for the dashboard and CLI (list fields hold their sub-fields). */
export const fieldsOut = (fields) => [...fields.values()].map((f) => (f.fields ? { ...f, fields: fieldsOut(f.fields) } : f));

const isEmpty = (v) => v === undefined || v === null || v === '';

function cleanField(f, v, opts) {
  switch (f.type) {
    case 'number': {
      if (isEmpty(v)) return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : fail(`${f.label} must be a number`);
    }
    case 'boolean':
      return v === true || v === 'true';
    case 'date':
      if (isEmpty(v)) return null;
      // Round-tripping rejects dates such as 31 February.
      return typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && new Date(`${v}T00:00Z`).toJSON()?.startsWith(v)
        ? v
        : fail(`${f.label} must be a date`);
    case 'select':
      return isEmpty(v) ? null : f.options.includes(v) ? v : fail(`${f.label} is not one of the options`);
    case 'image':
      return cleanValue('image', v ?? { src: '' });
    case 'link':
      return v ? cleanValue('link', v) : { href: safeUrl('', { links: true }), text: '' };
    case 'relation': {
      if (f.many) {
        const list = isEmpty(v) ? [] : Array.isArray(v) ? v : fail(`${f.label} must be a list`);
        if (list.length > 100) fail(`${f.label} has too many entries`);
        return [...new Set(list.map((id) => (ID.test(id) ? id : fail(`${f.label} has an invalid entry`))))];
      }
      return isEmpty(v) ? null : ID.test(v) ? v : fail(`${f.label} is not valid`);
    }
    case 'list': {
      const rows = isEmpty(v) ? [] : Array.isArray(v) ? v : fail(`${f.label} must be a list`);
      if (rows.length > f.max) fail(`${f.label} can have at most ${f.max} entries`);
      return rows.map((row) => {
        if (!row || typeof row !== 'object') fail(`${f.label} has an invalid entry`);
        return Object.fromEntries([...f.fields.values()].map((sub) => [sub.name, cleanField(sub, own(row, sub.name), opts)]));
      });
    }
    case 'sections':
      return cleanValue('sections', isEmpty(v) ? [] : v, opts);
    case 'text':
      return f.path ? pagePath(v, f.label) : cleanValue('text', v ?? '', opts);
    default:
      return cleanValue(f.type, v ?? '', opts);
  }
}

/**
 * A page address chosen by an editor: "/", or lower-case words joined by dashes, in up to six folders ("/about/our-team").
 * No dots, so it can never look like a file, and never under the CMS's own address (checked where it is served).
 */
export const PAGE_PATH = /^\/(?:[a-z0-9][a-z0-9-]{0,79}(?:\/[a-z0-9][a-z0-9-]{0,79}){0,5})?$/;
function pagePath(v, label) {
  if (isEmpty(v)) return '';
  const path = `/${String(v)
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '')}`;
  return PAGE_PATH.test(path) ? path : fail(`${label} must look like /about or /about/our-team: lower-case letters, digits and dashes`);
}

/** The built-in collection behind pages that Contentment serves itself (the `pages` option). */
export const PAGES_COLLECTION = {
  label: 'Site pages',
  icon: 'article',
  titleField: 'title',
  sort: 'path',
  fields: {
    title: { type: 'text', required: true },
    path: { type: 'text', required: true, path: true, label: 'Address' },
    description: { type: 'text', label: 'Description for search engines' },
    body: { type: 'sections', label: 'Content' },
  },
};

/** Unknown properties are dropped. */
export const cleanItem = (collection, value, opts) => {
  if (!value || typeof value !== 'object') fail('Missing item fields');
  return Object.fromEntries([...collection.fields.values()].map((f) => [f.name, cleanField(f, own(value, f.name), opts)]));
};

/** The fields each language has its own value for. */
export const translatedFields = (collection) => [...collection.fields.values()].filter((f) => f.translate);

/** A translation keeps only the translated fields; one left empty shows the default language's value. */
export const cleanTranslation = (collection, value, opts) => {
  if (!value || typeof value !== 'object') fail('Missing item fields');
  return Object.fromEntries(translatedFields(collection).map((f) => [f.name, cleanField(f, own(value, f.name), opts)]));
};

/** An item in another language: the translated fields that are filled in, over the default language's values. */
export function mergeTranslation(collection, base, translation) {
  if (!translation) return base;
  const out = { ...base };
  for (const f of translatedFields(collection)) if (!missing(f, translation[f.name])) out[f.name] = translation[f.name];
  return out;
}

export const plainText = (html) =>
  sanitizeHtml(html.replace(/<\/(p|div|li|h\d|tr)>|<br\s*\/?>/g, '$& '), { allowedTags: [], allowedAttributes: {} })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

const missing = (f, v) =>
  v === null ||
  v === undefined ||
  v === '' ||
  (Array.isArray(v) && !v.length) ||
  (f.type === 'image' && !v.src) ||
  (f.type === 'link' && !v.href) ||
  (f.type === 'rich' && !plainText(v).trim() && !v.includes('<img'));

export function checkRequired(collection, value) {
  for (const f of collection.fields.values()) {
    if (f.required && missing(f, value[f.name])) fail(`${f.label} is required before publishing`);
    if (f.type === 'list') {
      for (const row of value[f.name] ?? []) {
        for (const sub of f.fields.values())
          if (sub.required && missing(sub, row[sub.name])) fail(`${sub.label} is required in every ${f.label} entry`);
      }
    }
  }
}

/** The ids an item points to, per relation field. */
export function relationIds(collection, value) {
  const out = [];
  for (const f of collection.fields.values()) {
    if (f.type !== 'relation') continue;
    for (const id of f.many ? (value[f.name] ?? []) : value[f.name] ? [value[f.name]] : []) out.push({ field: f, id });
  }
  return out;
}

export function slugify(text) {
  return (
    String(text ?? '')
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80)
      .replace(/-+$/, '') || 'item'
  );
}

const norm = (s) => String(s).trim().toLowerCase().slice(0, 191).trim();
const column = (type, v) => {
  if (v === null || v === undefined || v === '') return null;
  if (type === 'number') return { s: null, n: v };
  if (type === 'boolean') return { s: null, n: v ? 1 : 0 };
  return { s: norm(v), n: null };
};

/**
 * Newest release first. Two releases published in the same millisecond are told apart by seq, a counter kept on the
 * record, so the later one always wins; the id only breaks ties between releases from before seq existed.
 */
export const newestFirst = (a, b) => b.publishAt - a.publishAt || (b.seq ?? 0) - (a.seq ?? 0) || (b.id < a.id ? -1 : 1);

/** What is searchable about an item. draft: a draft value to use instead (previews). Databases store this; files compute it on demand. */
export function indexDoc(collection, row, now = Date.now(), { draft = false, translation } = {}) {
  if (!row || row.deleted) return null;
  const found = draft ? { value: draft, publishAt: row.createdAt } : row.releases.filter((v) => v.publishAt <= now).sort(newestFirst)[0];
  // In another language: its published (or previewed) translation over the default language's values.
  const live = found && translation ? { ...found, value: mergeTranslation(collection, found.value, translation) } : found;
  const future = row.releases.filter((v) => v.publishAt > now).map((v) => v.publishAt);
  const doc = { collection: collection.name, visible: !!live, nextAt: future.length ? Math.min(...future) : null, text: '', fields: {} };
  if (!live) return doc;
  const words = [];
  const collect = (fields, value) => {
    for (const f of fields.values()) {
      const v = value[f.name];
      if (f.type === 'text' || f.type === 'select') words.push(v ?? '');
      if (f.type === 'rich') words.push(plainText(v ?? ''));
      if (f.type === 'list') for (const r of v ?? []) collect(f.fields, r);
    }
  };
  collect(collection.fields, live.value);
  for (const f of collection.fields.values()) {
    const c = QUERYABLE.includes(f.type) && !f.many && column(f.type, live.value[f.name]);
    if (c) doc.fields[f.name] = c;
    // A relation to several items: every id it holds, so a filter can ask for any of them.
    if (f.type === 'relation' && f.many) {
      const ids = [...new Set((Array.isArray(live.value[f.name]) ? live.value[f.name] : []).map(norm))].filter(Boolean);
      if (ids.length) (doc.links ??= {})[f.name] = ids;
    }
  }
  doc.fields.createdAt = { s: null, n: row.createdAt };
  doc.fields.publishedAt = { s: null, n: row.firstPublished ?? live.publishAt };
  doc.text = words.join('\n').toLowerCase().slice(0, 200000);
  return doc;
}

/**
 * What the dashboard's search looks through for an item, for the database to narrow it down: its slug and every
 * version anyone could see (live, scheduled, each person's draft), lowercased as the search is. "*" (match anything)
 * when it is too long to store, so the dashboard checks that item itself.
 */
export function dashboardText(row) {
  if (!row || row.deleted) return '';
  const text = `${row.slug} ${JSON.stringify([row.releases.map((v) => v.value), Object.values(row.drafts ?? {}).map((d) => d.value)])}`;
  return text.length > 1_000_000 ? '*' : text.toLowerCase();
}

/**
 * Filters from URL parameters: where.<field>=value, repeated for several values (?where.tag=a&where.tag=b).
 * Each field's values come back as one array, or a single value when there is only one.
 */
export function whereFrom(params, prefix = 'where.') {
  const out = new Map();
  for (const [k, v] of params) {
    if (!k.startsWith(prefix)) continue;
    const name = k.slice(prefix.length);
    out.set(name, out.has(name) ? [].concat(out.get(name), v) : v);
  }
  // fromEntries keeps names like "__proto__" as ordinary keys, so they are rejected like any unknown field.
  return Object.fromEntries(out);
}

/** The most values one filter may list. */
const MAX_VALUES = 50;

/**
 * Turns caller options into a checked query. A filter's value may be a list: the item matches when its field holds
 * any of them. A relation to several items (many) matches when it holds any of the ids.
 */
export function parseQuery(collection, { where = {}, search = '', sort = collection.sort, limit = 20, offset = 0 } = {}) {
  const typeOf = (name, filtering = false) => {
    if (name === 'createdAt' || name === 'publishedAt') return 'number';
    const f = collection.fields.get(name);
    // Several related items can be filtered by, not sorted by.
    return f && QUERYABLE.includes(f.type) && (!f.many || filtering) ? f.type : fail(`Cannot filter or sort by "${name}"`);
  };
  const int = (v, min, max) =>
    Number.isSafeInteger(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : fail('Invalid limit or offset');
  const desc = String(sort).startsWith('-');
  const field = String(sort).replace(/^-/, '');
  typeOf(field);
  return {
    where: Object.entries(where).map(([name, raw]) => {
      const type = typeOf(name, true);
      const list = Array.isArray(raw) ? raw : [raw];
      if (!list.length) fail(`Empty filter for "${name}"`);
      if (list.length > MAX_VALUES) fail(`At most ${MAX_VALUES} values can be given for "${name}"`);
      const values = list.map((one) => {
        if (one !== null && typeof one === 'object') fail(`Invalid filter for "${name}"`);
        // Number('') and Number(' ') are 0: a blank value must not quietly match zero.
        const v =
          type === 'number'
            ? typeof one === 'string' && !one.trim()
              ? NaN
              : Number(one)
            : type === 'boolean'
              ? one === true || one === 'true'
              : one;
        if (type === 'number' && !Number.isFinite(v)) fail(`${name} must be a number`);
        return column(type, v) ?? fail(`Empty filter for "${name}"`);
      });
      const unique = [...new Map(values.map((v) => [`${v.s}|${v.n}`, v])).values()];
      return { field: name, many: !!collection.fields.get(name)?.many, values: unique };
    }),
    search: String(search).trim().toLowerCase().slice(0, 100),
    sort: { field, desc },
    limit: int(limit, 1, 100),
    offset: int(offset, 0, 1e9),
  };
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Whether an index doc passes one filter. */
const matches = (doc, w) =>
  w.many
    ? w.values.some((v) => doc.links?.[w.field]?.includes(v.s))
    : w.values.some((v) => {
        const c = doc.fields[w.field];
        return c && c.s === v.s && c.n === v.n;
      });

/** The same rules the SQL index applies: exact filters (any of their values), substring search, empty values last. */
export function queryInMemory(docs, q) {
  const keys = matchingKeys(docs, q);
  return { keys: keys.slice(q.offset, q.offset + q.limit), total: keys.length };
}

/** Every key queryInMemory would page through, in order. */
export function matchingKeys(docs, q) {
  const hits = docs.filter(
    ({ doc }) => doc?.visible && q.where.every((w) => matches(doc, w)) && (!q.search || doc.text.includes(q.search)),
  );
  hits.sort((a, b) => {
    const x = a.doc.fields[q.sort.field],
      y = b.doc.fields[q.sort.field];
    if (!x !== !y) return x ? -1 : 1;
    // Ties go by key, in the same direction (as the database's sort index reads them).
    return ((x && compare(x.n ?? x.s, y.n ?? y.s)) || compare(a.key, b.key)) * (q.sort.desc ? -1 : 1);
  });
  return hits.map((h) => h.key);
}

/**
 * Checks a new arrangement of a nested collection: [{ id, parent }] in order, every id an existing item, every
 * parent another listed item, no loops, no deeper than maxDepth. Returns it as [[id, parent], ...].
 */
export function checkTree(collection, nodes, existing) {
  if (!Array.isArray(nodes) || nodes.length > 5000) fail('The arrangement must be a list of at most 5000 items');
  const parents = new Map();
  for (const n of nodes) {
    const id = n?.id;
    const parent = n?.parent ?? null;
    if (typeof id !== 'string' || !ID.test(id) || !existing.has(id)) fail('The arrangement names an item that does not exist');
    if (parents.has(id)) fail('An item is in the arrangement twice');
    if (parent !== null && (typeof parent !== 'string' || parent === id)) fail('An item cannot be inside itself');
    parents.set(id, parent);
  }
  for (const [id, parent] of parents) {
    if (parent !== null && !parents.has(parent)) fail('An item is inside one that is not in the arrangement');
    let depth = 1;
    for (let p = parent; p !== null; p = parents.get(p)) {
      // A loop elsewhere in the chain also ends here, by depth.
      if (p === id) fail('An item cannot be inside one of its own children');
      if (++depth > collection.nested.maxDepth) fail(`Items can be at most ${collection.nested.maxDepth} levels deep`);
    }
  }
  return [...parents];
}

/**
 * Nests items by an arrangement: [[id, parent], ...] in order. Items the arrangement does not mention go at the end
 * of the top level, oldest first. An item inside one that is not shown is not shown either.
 */
export function nestItems(items, arrangement = []) {
  const byId = new Map(items.map((it) => [it.id, it]));
  const place = new Map(arrangement.map(([id, parent], i) => [id, { parent, i }]));
  const shown = new Map();
  const visible = (id, seen = new Set()) => {
    if (shown.has(id)) return shown.get(id);
    if (!byId.has(id) || seen.has(id)) return false; // missing, or a loop in an old arrangement
    seen.add(id);
    const parent = place.get(id)?.parent ?? null;
    const ok = parent === null || visible(parent, seen);
    shown.set(id, ok);
    return ok;
  };
  const nodes = new Map(items.filter((it) => visible(it.id)).map((it) => [it.id, { ...it, children: [] }]));
  const roots = [];
  const order = (a, b) =>
    (place.get(a.id)?.i ?? Infinity) - (place.get(b.id)?.i ?? Infinity) || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1);
  for (const node of [...nodes.values()].sort(order)) {
    const parent = place.get(node.id)?.parent ?? null;
    (parent === null ? roots : nodes.get(parent).children).push(node);
  }
  return roots;
}
