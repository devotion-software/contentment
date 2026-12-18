/*
 * Taxonomies: a collection (categories, tags) with the archive option groups another collection's items through a
 * relation field. Each published term has an archive page at its seo.url (/category/news), listing its items a page
 * at a time (?page=2). Contentment serves these pages inside a template, like the pages option; frameworks call
 * cms.archive(path) instead. cms.terms(name) gives the terms with how many published items each has.
 */
import { parseDocument } from 'htmlparser2';
import { findOne, findAll, appendChild } from 'domutils';
import render from 'dom-serializer';
import { escapeHtml, itemUrl, matchItem, prefixPath, splitLang } from '../seo.js';
import { relationIds } from '../collections.js';
import { loadTemplate } from './templates.js';
import { checkable } from './shared.js';

// A copy: appending a node takes it out of the list it came from.
const nodes = (html) => [...parseDocument(html).children];
const attr = (name) => (n) => n.attribs && Object.hasOwn(n.attribs, name);

export function setupArchives(ctx) {
  const { collections, languages, base } = ctx;
  const taxonomies = [...collections.values()].filter((c) => c.archive);
  const templates = new Map(
    taxonomies.map((c) => [c.name, loadTemplate(c.archive.template, base, 'data-cms-archive', `Collection "${c.name}": archive.template`)]),
  );

  /** How many published items each term holds: Map(term id -> count). */
  async function counts(c, { draft = false } = {}) {
    const of = ctx.collectionFor(c.archive.of);
    const out = new Map();
    // One listing of the grouped collection: no paging, sorting or relations to expand.
    for (const it of await ctx.allPublished(of, { draft }))
      for (const r of relationIds(of, it)) if (r.field.name === c.archive.field) out.set(r.id, (out.get(r.id) ?? 0) + 1);
    return out;
  }
  /** Terms carry their archive's address and how many items they hold. */
  async function withCounts(c, items, { draft = false, lang = null } = {}) {
    const n = await counts(c, { draft });
    return items.map((t) => ({ ...t, count: n.get(t.id) ?? 0, url: prefixPath(languages, lang, itemUrl(c, t.slug)) }));
  }

  /** Every published term of a taxonomy, with url and count: terms('tags', { lang }). */
  async function terms(name, { lang } = {}, { draft = false } = {}) {
    const c = ctx.collectionFor(name);
    if (!c.archive) throw new TypeError(`${name} is not a taxonomy (it has no archive option)`);
    const all = [];
    for (let offset = 0; ; offset += 100) {
      const { items, total } = await ctx.search(c, { limit: 100, offset, lang }, { draft, counts: false });
      all.push(...items);
      if (offset + 100 >= total) break;
    }
    return withCounts(c, all, { draft, lang });
  }

  /**
   * The archive page at an address: { collection, term, items, total, page, pages, perPage, url, prev, next }, or
   * null when there is none (or the page number is past the end). page is 1 or more; { draft } as for findPage.
   */
  async function archive(pathname, { page = 1, draft = false } = {}) {
    if (!taxonomies.length) return null;
    const raw = String(pathname || '/');
    const { path, lang } = splitLang(languages, raw.length > 1 ? raw.replace(/\/+$/, '') : raw);
    const match = matchItem(collections, { path, query: new URLSearchParams() });
    const c = match?.collection;
    if (!c?.archive || !Number.isSafeInteger(Number(page)) || Number(page) < 1) return null;
    page = Number(page);
    const term = await ctx.findBySlug(c.name, match.slug, { lang: lang ?? undefined }, { draft });
    if (!term) return null;
    const { perPage, field, sort } = c.archive;
    const found = await ctx.search(
      ctx.collectionFor(c.archive.of),
      { where: { [field]: term.id }, sort, limit: perPage, offset: (page - 1) * perPage, lang: lang ?? undefined },
      { draft },
    );
    const pages = Math.max(1, Math.ceil(found.total / perPage));
    if (page > pages) return null;
    const url = prefixPath(languages, lang, itemUrl(c, term.slug));
    const at = (n) => (n === 1 ? url : `${url}?page=${n}`);
    const result = {
      collection: c.name,
      of: c.archive.of,
      term: { ...term, count: found.total, url },
      items: found.items,
      total: found.total,
      page,
      pages,
      perPage,
      url: at(page),
      prev: page > 1 ? at(page - 1) : null,
      next: page < pages ? at(page + 1) : null,
    };
    reads.set(result, { term, slug: match.slug, lang });
    return result;
  }
  // What archive() read for each answer, for serveArchive to hand to renderPage.
  const reads = new WeakMap();

  /** The template with the term's heading, its list (filled by renderPage) and the page links put in. */
  /** The attributes of an archive page's list: renderPage fills it with the same search archive() made. */
  function listAttrsOf(a) {
    const c = collections.get(a.collection);
    return {
      'data-cms-collection': a.of,
      'data-cms-where': `${c.archive.field}=${a.term.id}`,
      'data-cms-sort': c.archive.sort,
      'data-cms-limit': String(a.perPage),
      'data-cms-offset': String((a.page - 1) * a.perPage),
    };
  }
  function archiveHtml(template, a) {
    const c = collections.get(a.collection);
    const of = collections.get(a.of);
    const doc = parseDocument(template);
    const slot = findOne(attr('data-cms-archive'), doc.children);
    if (!slot) throw new Error(`The archive template of "${c.name}" has no element with data-cms-archive`);
    const listAttrs = listAttrsOf(a);
    // Markup the template already has is used as it is: the term (data-cms-item) and the list (data-cms-collection).
    const lists = findAll((n) => n.attribs?.['data-cms-collection'] === of.name, slot.children);
    const heads = findAll((n) => n.attribs?.['data-cms-item'] === c.name, slot.children);
    for (const n of lists) Object.assign(n.attribs, listAttrs);
    for (const n of heads) Object.assign(n.attribs, { 'data-cms-slug': a.term.slug, 'data-cms-id': a.term.id });
    if (!lists.length) {
      if (!heads.length) slot.children = [];
      const describe = [...c.fields.values()].find((f) => f.name === 'description' && (f.type === 'rich' || f.type === 'text'));
      const head = heads.length
        ? ''
        : `<header data-cms-item="${c.name}" data-cms-slug="${escapeHtml(a.term.slug)}"><h1 data-field="${c.titleField}"></h1>${
            describe ? `<div data-field="description"${describe.type === 'rich' ? ' data-field-type="rich"' : ''}></div>` : ''
          }</header>`;
      const title = `<span data-field="${of.titleField}"></span>`;
      const item = of.seo ? `<a data-cms-href="${escapeHtml(of.seo.url)}" data-field="${of.titleField}"></a>` : title;
      const list = `<ul class="cms-archive" ${Object.entries(listAttrs)
        .map(([k, v]) => `${k}="${escapeHtml(v)}"`)
        .join(' ')}><template><li>${item}</li></template></ul>`;
      for (const n of nodes(head + list)) appendChild(slot, n);
    }
    // Links to the newer and older pages: in the template's own data-cms-pager element, or after the list.
    if (a.pages > 1) {
      const links = [
        a.prev ? `<a href="${escapeHtml(a.prev)}" rel="prev">Newer</a>` : '',
        `<span>Page ${a.page} of ${a.pages}</span>`,
        a.next ? `<a href="${escapeHtml(a.next)}" rel="next">Older</a>` : '',
      ].join('');
      const own = findOne(attr('data-cms-pager'), slot.children);
      if (own) {
        own.children = [];
        for (const n of nodes(links)) appendChild(own, n);
      } else for (const n of nodes(`<nav class="cms-pager" aria-label="Pages">${links}</nav>`)) appendChild(slot, n);
    }
    return render(doc, { encodeEntities: 'utf8' });
  }

  /** The response for an archive address, or null (the site answers instead). */
  async function serveArchive(req, url) {
    if (!taxonomies.some((c) => c.archive.serve) || (req.method !== 'GET' && req.method !== 'HEAD')) return null;
    const page = url.searchParams.get('page') ?? 1;
    if (!/^[1-9]\d{0,5}$/.test(String(page))) return null;
    const draft = await ctx.previewOk(url.searchParams.get('cms-preview'));
    const a = await archive(url.pathname, { page, draft });
    if (!a || !collections.get(a.collection).archive.serve) return null;
    const template = templates.get(a.collection);
    // <title>, description and canonical come from the term itself (renderPage, through the collection's seo).
    const html = archiveHtml(await template({ ...a.term }), a);
    // The term and its list were read just now: renderPage uses them instead of reading them again.
    const listAttrs = listAttrsOf(a);
    const sameList = (attribs) =>
      !attribs['data-cms-expand'] && !attribs['data-cms-search'] && Object.entries(listAttrs).every(([k, v]) => attribs[k] === v);
    const out = await ctx.renderPage(
      html,
      { url: url.pathname + url.search },
      {
        items: [[a.collection, reads.get(a).slug, { lang: reads.get(a).lang ?? undefined }, draft, reads.get(a).term]],
        list: (attribs) => (sameList(attribs) ? a.items : undefined),
      },
    );
    if (out.redirect) return null;
    const headers = { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff' };
    if (out.preview)
      return new Response(req.method === 'HEAD' ? null : out.html, {
        status: out.status ?? 200,
        headers: { ...headers, 'cache-control': 'no-store' },
      });
    return checkable(req, out.html, { status: out.status ?? 200, headers: { ...headers, 'cache-control': 'no-cache' } });
  }

  return { archive, terms, serveArchive, termCounts: withCounts };
}
