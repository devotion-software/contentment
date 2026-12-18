/*
 * Pages Contentment serves itself (the `pages` option): editors create, publish, archive and delete them in the
 * dashboard, and each published page is answered at its own address, inside the site's template.
 *
 * A page is an item of the built-in "pages" collection (title, address, description, sections), so it has drafts,
 * scheduling, history and review like any item. Archiving is unpublishing: the page stops being served and keeps
 * its content. Pages never answer for the CMS's own addresses or anything that looks like a file.
 */
import { readFileSync } from 'node:fs';
import { parseDocument } from 'htmlparser2';
import { findOne, findAll, appendChild, removeElement } from 'domutils';
import render from 'dom-serializer';
import { PAGE_PATH } from '../collections.js';
import { escapeHtml, splitLang } from '../seo.js';
import { sectionsHtml } from '../sections.js';
import { HttpError, exists, liveOf, checkable, keptFor } from './shared.js';
import { draftsOf } from './drafts.js';

export const PAGES = 'site-pages';

const DEFAULT_TEMPLATE = (base) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title></title>
<style>
  body { margin: 0; font: 17px/1.6 system-ui, sans-serif; color: #1d232b; background: #fff; }
  main { max-width: 760px; margin: 0 auto; padding: 48px 20px 80px; }
  h1 { font-size: clamp(30px, 5vw, 44px); line-height: 1.15; margin: 0 0 24px; }
  img { max-width: 100%; height: auto; }
</style>
<link rel="stylesheet" href="${base}/sections.css">
<script src="${base}/client.js" defer></script>
</head>
<body>
<main data-cms-page></main>
</body>
</html>`;

function loadTemplate(option, base) {
  const t = option === true ? {} : option;
  if (!t || typeof t !== 'object') throw new TypeError('pages must be true, false or { template, serve }');
  if (t.serve !== undefined && typeof t.serve !== 'boolean') throw new TypeError('pages.serve must be true or false');
  if (t.template === undefined) return () => DEFAULT_TEMPLATE(base);
  if (typeof t.template === 'function') return t.template;
  const isUrl = t.template instanceof URL;
  if (typeof t.template !== 'string' && !isUrl)
    throw new TypeError('pages.template must be HTML, a path or file URL of an HTML file, or a function');
  const html = !isUrl && t.template.includes('<') ? t.template : readFileSync(t.template, 'utf8');
  if (!html.includes('data-cms-page')) throw new TypeError('pages.template needs an element with data-cms-page, where each page goes');
  return () => html;
}

/** Nodes from a small piece of HTML whose values are already escaped. */
const nodes = (html) => [...parseDocument(html).children]; // a copy: appending takes a node out of its list

/** The template with the page's title, description and content markup put in (filled by renderPage afterwards). */
function pageHtml(template, row, value, siteName) {
  const doc = parseDocument(template);
  const slot = findOne((n) => n.attribs && Object.hasOwn(n.attribs, 'data-cms-page'), doc.children);
  if (!slot) throw new Error('The pages template has no element with data-cms-page');
  // Item markup the template already has inside the slot is used as it is; otherwise a heading and the sections.
  const own = findAll((n) => n.attribs?.['data-cms-item'] === PAGES, slot.children);
  if (own.length) for (const n of own) Object.assign(n.attribs, { 'data-cms-slug': row.slug, 'data-cms-id': row.id });
  else {
    slot.children = [];
    const markup = `<article data-cms-item="${PAGES}" data-cms-slug="${escapeHtml(row.slug)}" data-cms-id="${escapeHtml(row.id)}"><h1 data-field="title"></h1><div data-field="body" data-field-type="sections"></div></article>`;
    for (const n of nodes(markup)) appendChild(slot, n);
  }
  // <title> and the description, as text nodes (escaped when written out).
  const head = findOne((n) => n.name === 'head', doc.children);
  if (head) {
    for (const old of findAll((n) => n.name === 'title' || (n.name === 'meta' && n.attribs?.name === 'description'), head.children))
      removeElement(old);
    const title = siteName ? `${value.title} | ${siteName}` : value.title;
    for (const n of nodes(`<title>${escapeHtml(title)}</title>`)) appendChild(head, n);
    if (value.description)
      for (const n of nodes(`<meta name="description" content="${escapeHtml(value.description)}">`)) appendChild(head, n);
  }
  return render(doc, { encodeEntities: 'utf8' });
}

export function setupPages(ctx) {
  const { pagesOption, records, publicAge, base, adminUrl } = ctx;
  if (!pagesOption) return { servePage: async () => null, livePages: async () => [], findPage: async () => null };
  const template = loadTemplate(pagesOption, base);
  // serve: false leaves showing pages to the site (a framework route calling findPage); the dashboard still manages them.
  const serving = pagesOption === true || pagesOption.serve !== false;
  const reserved = (path) => path === base || path.startsWith(`${base}/`) || path === adminUrl || path.startsWith(`${adminUrl}/`);

  const rows = async (age) => (await records.list(`items/${PAGES}/`, age)).filter(exists);

  // Published pages by address, for the lookup every page-like request does. Rebuilt after a write here, a change
  // another server announces, when a scheduled version comes due, and at least every FRESH_MS.
  const FRESH_MS = 2000;
  const byPath = keptFor(Math.max(publicAge, FRESH_MS), async () => {
    const now = Date.now();
    const map = new Map();
    let nextAt = Infinity;
    // One listing for both: the live pages, and when a scheduled one comes due.
    const all = await rows(publicAge);
    for (const page of await livePages(publicAge, all)) if (!map.has(page.path)) map.set(page.path, page);
    for (const row of all) for (const r of row.releases) if (r.publishAt > now) nextAt = Math.min(nextAt, r.publishAt);
    return { map, nextAt };
  });
  const forgetPages = () => byPath.forget();
  const pagesKey = new RegExp(`^items/${PAGES}/`);
  records.watch(pagesKey, forgetPages);
  records.onForget(pagesKey, forgetPages);
  async function pageAt(path) {
    let kept = await byPath.get();
    if (Date.now() >= kept.nextAt) {
      byPath.forget();
      kept = await byPath.get();
    }
    return kept.map.get(path) ?? null;
  }
  /** Published pages: [{ path, row, value, at }]. listed: the site-pages rows when the caller has them already. */
  async function livePages(age = publicAge, listed) {
    const out = [];
    for (const row of listed ?? (await rows(age))) {
      const live = liveOf(row);
      if (live?.value.path) out.push({ path: live.value.path, row, value: live.value, at: live.publishAt });
    }
    return out;
  }

  // Two published pages may not share an address, and none may take the CMS's own.
  ctx.checkPagePath = async (id, value) => {
    if (reserved(value.path)) throw new HttpError(400, `${value.path} is used by the CMS itself; choose another address`);
    const taken = (await livePages(0)).find((p) => p.path === value.path && p.row.id !== id);
    if (taken) throw new HttpError(409, `Another published page already uses ${value.path}`);
  };

  /** The page at an address ("/fr/about" is /about), or null. A preview ({ by }) shows its maker's drafts first. */
  async function lookup(pathname, draft) {
    const raw = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
    if (!PAGE_PATH.test(raw) || reserved(raw)) return null;
    const { path, lang } = splitLang(ctx.languages, raw);
    let found = null;
    if (draft)
      for (const row of await rows(0)) {
        const value = draftsOf(row)[draft.by]?.value;
        if (value?.path === path) found = { row, value };
      }
    if (!found) {
      const live = await pageAt(path);
      found = live ? { row: live.row, value: live.value, at: live.at } : null;
    }
    // Under a language's prefix, the page as it reads in that language (its address stays the same).
    if (found && lang) {
      const translated = await ctx.findBySlug(PAGES, found.row.slug, { lang }, { draft: !!draft });
      if (translated) found.value = { ...found.value, title: translated.title, description: translated.description, body: translated.body };
    }
    return found;
  }

  /**
   * For sites that draw pages themselves: the published page at an address, with its sections as HTML (built by
   * sectionsHtml, so safe to insert), or null. Pass { draft } from previewOk to show a preview link's drafts.
   */
  async function findPage(pathname, { draft = false } = {}) {
    const found = await lookup(String(pathname || '/'), draft);
    if (!found) return null;
    const { row, value } = found;
    return {
      id: row.id,
      slug: row.slug,
      title: value.title,
      path: value.path,
      description: value.description ?? '',
      body: value.body ?? [],
      html: sectionsHtml(value.body ?? []),
      publishedAt: row.firstPublished ?? null,
      modifiedAt: found.at ?? null,
    };
  }

  /** The response for a page address, or null when no published page has it (the site answers instead). */
  async function servePage(req, url) {
    if (!serving || (req.method !== 'GET' && req.method !== 'HEAD')) return null;
    // A preview link shows draft pages too, as for other content.
    const found = await lookup(url.pathname, await ctx.previewOk(url.searchParams.get('cms-preview')));
    if (!found) return null;
    const html = pageHtml(
      await template({ ...found.value, slug: found.row.slug, id: found.row.id }),
      found.row,
      found.value,
      (await ctx.siteSettings()).name,
    );
    const out = await ctx.renderPage(html, { url: url.pathname + url.search });
    if (out.redirect) return null; // a redirect set for this address: the site's own handling (or redirectFor) answers
    const headers = { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff' };
    if (out.preview)
      return new Response(req.method === 'HEAD' ? null : out.html, {
        status: out.status ?? 200,
        headers: { ...headers, 'cache-control': 'no-store' },
      });
    return checkable(req, out.html, { status: out.status ?? 200, headers: { ...headers, 'cache-control': 'no-cache' } });
  }

  return { servePage, livePages, findPage };
}
