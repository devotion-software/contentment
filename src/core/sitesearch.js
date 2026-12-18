/*
 * Search for visitors (the search option): published pages and collection items with an address, searched word by
 * word through their text. Contentment serves a search page (/search?q=bread) inside a template; any page can hold
 * a data-cms-search element the page script fills; frameworks call cms.searchSite(q). Published content only, and
 * each visitor address is limited to a number of searches a minute.
 */
import { parseDocument } from 'htmlparser2';
import { findOne, appendChild } from 'domutils';
import render from 'dom-serializer';
import * as s from '../security.js';
import { plainText } from '../collections.js';
import { escapeHtml, itemUrl, prefixPath, splitLang } from '../seo.js';
import { HttpError, json } from './shared.js';
import { PAGES } from './pages.js';
import { loadTemplate } from './templates.js';

const SLOT = 'data-cms-search';
const PER_MINUTE = 30;

/** The search option: true, or { path, collections, perPage, serve, template }. null when off. */
export function defineSearch(option, collections) {
  if (!option) return null;
  const o = option === true ? {} : option;
  if (typeof o !== 'object') throw new TypeError('search must be true or { path, collections, perPage, serve, template }');
  const path = o.path ?? '/search';
  if (!/^\/[a-z0-9][a-z0-9/-]{0,99}$/.test(path)) throw new TypeError('search.path must be a plain address such as /search');
  const searchable = (c) => c.name === PAGES || !!c.seo;
  const names = o.collections ?? [...collections.values()].filter(searchable).map((c) => c.name);
  if (!Array.isArray(names)) throw new TypeError('search.collections must be a list of collection names');
  for (const n of names) {
    const c = collections.get(n);
    if (!c) throw new TypeError(`search.collections: there is no collection "${n}"`);
    if (!searchable(c)) throw new TypeError(`search.collections: "${n}" has no seo.url, so its items have no page to show`);
  }
  const perPage = o.perPage ?? 10;
  if (!Number.isInteger(perPage) || perPage < 1 || perPage > 50) throw new TypeError('search.perPage must be a whole number from 1 to 50');
  if (o.serve !== undefined && typeof o.serve !== 'boolean') throw new TypeError('search.serve must be true or false');
  return { path, collections: names, perPage, serve: o.serve !== false, template: o.template };
}

// Rich text as plain words, remembered by its HTML: the corpus is rebuilt often and most of it has not changed.
const plainKnown = new Map();
let plainSize = 0;
function plain(html) {
  const key = String(html);
  let text = plainKnown.get(key);
  if (text === undefined) {
    if (plainSize > 64 * 1024 * 1024) {
      plainKnown.clear();
      plainSize = 0;
    }
    text = plainText(key);
    plainKnown.set(key, text);
    plainSize += key.length + text.length;
  }
  return text;
}

/** All the words of a value, for searching: text, rich text, sections and repeatable blocks. */
function wordsOf(fields, value, out = []) {
  for (const f of fields.values()) {
    const v = value?.[f.name];
    if (v === undefined || v === null) continue;
    if (f.type === 'text' || f.type === 'select') out.push(String(v));
    else if (f.type === 'rich') out.push(plain(v));
    else if (f.type === 'sections' && Array.isArray(v))
      for (const b of v) {
        if (b.html) out.push(plain(b.html));
        if (b.text) out.push(String(b.text));
        if (b.caption) out.push(String(b.caption));
        if (Array.isArray(b.columns)) for (const col of b.columns) out.push(plain(col));
        if (Array.isArray(b.items)) for (const x of b.items) out.push(String(x.question ?? ''), plain(x.answer ?? ''));
        if (Array.isArray(b.rows)) for (const r of b.rows) out.push(r.join(' '));
        if (Array.isArray(b.images)) for (const i of b.images) out.push(String(i.caption ?? ''));
        if (b.label) out.push(String(b.label));
      }
    else if (f.type === 'list' && Array.isArray(v)) for (const r of v) wordsOf(f.fields, r, out);
  }
  return out;
}

export function setupSiteSearch(ctx) {
  const { collections, languages, base, publicAge, route } = ctx;
  const option = ctx.searchOption;
  const template = option && loadTemplate(option.template, base, SLOT, 'search.template');
  const perIp = s.rateLimiter(60 * 1000);

  // What can be found, per language. Looked at most as often as published content is re-read, and built again only
  // when a record it comes from changed (the record cache gives the same objects while nothing does) or a scheduled
  // version came due.
  const corpora = new Map();
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  async function corpus(lang) {
    const known = corpora.get(lang ?? '');
    const now = Date.now();
    if (known && now - known.at < Math.max(publicAge, 1000)) return known.entries;
    const names = option.collections;
    const sources = await Promise.all(names.map((name) => ctx.publishedSource(collections.get(name), { lang })));
    if (known && now < known.nextAt && sources.every((src, i) => same(src.parts, known.parts[i]))) {
      known.at = now;
      return known.entries;
    }
    const entries = [];
    sources.forEach((src, i) => {
      const c = collections.get(names[i]);
      // Results are ranked later, so no sorting or paging here.
      for (const it of src.items()) {
        const url =
          c.name === PAGES ? (it.path ? prefixPath(languages, lang, it.path) : null) : prefixPath(languages, lang, itemUrl(c, it.slug));
        if (!url) continue;
        const title = String(it[c.titleField] ?? it.slug ?? '');
        const text = wordsOf(c.fields, it).join(' ').replace(/\s+/g, ' ').trim();
        entries.push({ title, url, text, low: `${title}\n${text}`.toLowerCase(), collection: c.name, at: it.publishedAt ?? 0 });
      }
    });
    corpora.set(lang ?? '', {
      at: now,
      entries,
      parts: sources.map((src) => src.parts),
      nextAt: Math.min(...sources.map((src) => src.nextAt)),
    });
    return entries;
  }

  /** A short piece of the text around the first word found. */
  const snippet = (text, words) => {
    const low = text.toLowerCase();
    const at = Math.min(...words.map((w) => low.indexOf(w)).filter((i) => i >= 0), Infinity);
    if (!Number.isFinite(at)) return text.slice(0, 160) + (text.length > 160 ? '…' : '');
    const start = Math.max(0, at - 60);
    const piece = text.slice(start, start + 180);
    return (start ? '…' : '') + piece + (start + 180 < text.length ? '…' : '');
  };

  /**
   * Published pages and items matching every word of q, best first:
   * { query, results: [{ title, url, snippet, collection }], total, page, pages, perPage, prev, next }.
   */
  async function searchSite(q, { page = 1, lang = null } = {}) {
    if (!option) throw new Error('Site search is off: set the search option');
    const query = String(q ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100);
    const words = [...new Set(query.toLowerCase().split(' ').filter(Boolean))].slice(0, 8);
    page = Math.max(1, Math.min(1000, Number.parseInt(page, 10) || 1));
    const perPage = option.perPage;
    const link = (n) => `${prefixPath(languages, lang, option.path)}?q=${encodeURIComponent(query)}${n > 1 ? `&page=${n}` : ''}`;
    if (!words.length) return { query, results: [], total: 0, page: 1, pages: 0, perPage, prev: null, next: null };
    const phrase = query.toLowerCase();
    const found = (await corpus(lang))
      .filter((e) => words.every((w) => e.low.includes(w)))
      .map((e) => {
        const title = e.title.toLowerCase();
        const score =
          (title.includes(phrase) ? 10 : 0) + words.filter((w) => title.includes(w)).length * 3 + (e.low.includes(phrase) ? 2 : 0);
        return { e, score };
      })
      .sort((a, b) => b.score - a.score || b.e.at - a.e.at);
    const pages = Math.ceil(found.length / perPage);
    const results = found.slice((page - 1) * perPage, page * perPage).map(({ e }) => ({
      title: e.title,
      url: e.url,
      snippet: snippet(e.text, words),
      collection: e.collection,
    }));
    return {
      query,
      results,
      total: found.length,
      page,
      pages,
      perPage,
      prev: page > 1 && page <= pages ? link(page - 1) : null,
      next: page < pages ? link(page + 1) : null,
    };
  }

  const limit = (ip) => {
    if (ip && ip !== 'unknown') perIp.hit(`search:${ip}`, PER_MINUTE);
  };

  // For pages that search with the page script (data-cms-search), and for frameworks' own pages.
  route('GET', '/site-search', null, async ({ url, ip }) => {
    if (!option) throw new HttpError(404, 'Site search is off');
    limit(ip);
    const lang = url.searchParams.get('lang');
    const found = await searchSite(url.searchParams.get('q'), {
      page: url.searchParams.get('page'),
      lang: lang && languages?.others.includes(lang) ? lang : null,
    });
    return json({ ...found, path: option.path });
  });

  /** The form and the results, as HTML (every value escaped). */
  function resultsHtml(found, action) {
    const form = `<form class="cms-search-form" role="search" action="${escapeHtml(action)}" method="get"><input type="search" name="q" value="${escapeHtml(found.query)}" aria-label="Search" maxlength="100"><button type="submit">Search</button></form>`;
    if (!found.query) return form;
    const count = found.total === 1 ? '1 result' : `${found.total} results`;
    const list = found.results
      .map((r) => `<li><a href="${escapeHtml(r.url)}">${escapeHtml(r.title)}</a><p>${escapeHtml(r.snippet)}</p></li>`)
      .join('');
    const pager =
      found.pages > 1
        ? `<nav class="cms-pager" aria-label="Pages">${found.prev ? `<a href="${escapeHtml(found.prev)}" rel="prev">Previous</a>` : ''}<span>Page ${found.page} of ${found.pages}</span>${found.next ? `<a href="${escapeHtml(found.next)}" rel="next">Next</a>` : ''}</nav>`
        : '';
    return `${form}<p class="cms-search-count" role="status">${count} for “${escapeHtml(found.query)}”</p>${
      found.total ? `<ol class="cms-search-results">${list}</ol>${pager}` : '<p>Nothing matched. Try other words.</p>'
    }`;
  }

  /** The search page, or null when this address is not it. */
  async function serveSearch(req, url, ip) {
    if (!option?.serve || (req.method !== 'GET' && req.method !== 'HEAD')) return null;
    const { path, lang } = splitLang(languages, url.pathname.replace(/\/+$/, '') || '/');
    if (path !== option.path) return null;
    const q = url.searchParams.get('q') ?? '';
    if (q.trim()) limit(ip);
    const found = await searchSite(q, { page: url.searchParams.get('page'), lang });
    const doc = parseDocument(await template({ query: found.query }));
    const slot = findOne((n) => n.attribs && Object.hasOwn(n.attribs, SLOT), doc.children);
    slot.attribs['data-cms-rendered'] = '';
    slot.children = [];
    for (const n of [...parseDocument(resultsHtml(found, url.pathname)).children]) appendChild(slot, n);
    const head = findOne((n) => n.name === 'head', doc.children);
    if (head) {
      const title = findOne((n) => n.name === 'title', head.children);
      if (title) title.children = [];
      if (title)
        for (const n of [...parseDocument(escapeHtml(found.query ? `Search: ${found.query}` : 'Search')).children]) appendChild(title, n);
      // Results pages are not for search engines.
      for (const n of [...parseDocument('<meta name="robots" content="noindex">').children]) appendChild(head, n);
    }
    const out = await ctx.renderPage(render(doc, { encodeEntities: 'utf8' }), { url: url.pathname + url.search });
    return new Response(req.method === 'HEAD' ? null : out.html, {
      status: out.status && out.status !== 404 ? out.status : 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' },
    });
  }

  return { searchSite, serveSearch };
}
