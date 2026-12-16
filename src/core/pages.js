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
import { HttpError, exists, liveOf } from './shared.js';
import { draftsOf } from './drafts.js';

export const PAGES = 'pages';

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
  if (!t || typeof t !== 'object') throw new TypeError('pages must be true or { template }');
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
const nodes = (html) => parseDocument(html).children;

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
  const { pagesOption, records, publicAge, base, adminUrl, seo } = ctx;
  if (!pagesOption) return { servePage: async () => null, livePages: async () => [] };
  const template = loadTemplate(pagesOption, base);
  const reserved = (path) => path === base || path.startsWith(`${base}/`) || path === adminUrl || path.startsWith(`${adminUrl}/`);

  const rows = async (age) => (await records.list(`items/${PAGES}/`, age)).filter(exists);
  /** Published pages: [{ path, row, value, at }]. */
  async function livePages(age = publicAge) {
    const out = [];
    for (const row of await rows(age)) {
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

  /** The response for a page address, or null when no published page has it (the site answers instead). */
  async function servePage(req, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return null;
    const raw = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
    if (!PAGE_PATH.test(raw) || reserved(raw)) return null;
    const { path } = splitLang(ctx.languages, raw); // /fr/about is the French version of /about
    // A preview link shows draft pages too, as for other content.
    const draft = await ctx.previewOk(url.searchParams.get('cms-preview'));
    let found = (await livePages()).find((p) => p.path === path);
    if (draft && !found) {
      // The preview's maker's draft of a page that is not published.
      const row = (await rows(0)).find((r) => draftsOf(r)[draft.by]?.value.path === path);
      if (row) found = { row, value: draftsOf(row)[draft.by].value };
    }
    if (!found) return null;
    const html = pageHtml(
      await template({ ...found.value, slug: found.row.slug, id: found.row.id }),
      found.row,
      found.value,
      seo?.siteName,
    );
    const out = await ctx.renderPage(html, { url: url.pathname + url.search });
    if (out.redirect) return null; // a redirect set for this address: the site's own handling (or redirectFor) answers
    return new Response(req.method === 'HEAD' ? null : out.html, {
      status: out.status ?? 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': out.preview ? 'no-store' : 'no-cache',
      },
    });
  }

  return { servePage, livePages };
}
