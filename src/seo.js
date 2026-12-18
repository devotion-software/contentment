/* Page metadata, item addresses and the sitemap. */
import { safeUrl } from './security.js';

const PATH = /^\/[a-zA-Z0-9._/-]*$/;
const trim = (p) => (p.length > 1 ? p.replace(/\/+$/, '') || '/' : p);
/** The content key holding a page's SEO settings, or null for paths that cannot have one. */
export function seoKey(path) {
  const p = trim(path);
  const key = `seo:${p.slice(1).replaceAll('/', ':')}`;
  return PATH.test(p) && key.length <= 128 ? key : null;
}
export const pathOfKey = (key) => `/${key.slice(4).replaceAll(':', '/')}`;

export const SCHEMA_TYPES = ['Article', 'BlogPosting', 'NewsArticle', 'WebPage', 'Product', 'Event'];

/** schema.org availability values a select option may name (case, spaces and dashes ignored). */
export const AVAILABILITY = ['InStock', 'OutOfStock', 'PreOrder', 'BackOrder', 'Discontinued', 'LimitedAvailability', 'SoldOut'];

/** Which field types each structured-data setting may point at, per schema type. */
const SCHEMA_FIELDS = {
  Product: { price: ['number'], availability: ['boolean', 'select'], sku: ['text'], brand: ['text', 'relation'] },
  Event: { startDate: ['date'], endDate: ['date'], location: ['text', 'relation'] },
};

/** languages: ['en', 'fr'] (the first is the default) or { default: 'en', others: ['fr'] }. */
export function defineLanguages(option) {
  if (!option) return null;
  const all = Array.isArray(option) ? option : [option.default, ...(option.others ?? [])];
  if (all.length < 2 || all.some((l) => !/^[a-z]{2,3}$/.test(l)) || new Set(all).size !== all.length) {
    throw new TypeError('languages needs at least two different codes of 2 or 3 lower-case letters, e.g. ["en", "fr"]');
  }
  return { default: all[0], all, others: all.slice(1) };
}
/** "/fr/about" -> { lang: "fr", path: "/about" }. Only non-default languages are recognised as prefixes. */
export function splitLang(languages, path) {
  const lang = languages?.others.find((l) => path === `/${l}` || path.startsWith(`/${l}/`));
  return lang ? { lang, path: trim(path.slice(lang.length + 1) || '/') } : { lang: null, path };
}
export const prefixPath = (languages, lang, path) =>
  !languages || !lang || lang === languages.default ? path : path === '/' ? `/${lang}` : `/${lang}${path}`;
/**
 * Content for one language: "hero@fr" takes the place of "hero" where it exists, and "hero@fr@phone" of "hero@phone".
 * A translated key keeps no phone or tablet version in the default language: those sizes show the translation.
 */
export function resolveLanguage(languages, content, lang) {
  if (!languages || !lang || lang === languages.default) return content;
  const out = { ...content };
  const own = `@${lang}`;
  for (const k of Object.keys(content)) {
    const m = /^(.*)@(phone|tablet)$/.exec(k);
    if (m && !m[1].includes('@') && Object.hasOwn(content, m[1] + own)) delete out[k];
  }
  for (const [k, v] of Object.entries(content)) {
    if (k.endsWith(own)) out[k.slice(0, -own.length)] = v;
    else if (k.endsWith(`${own}@phone`) || k.endsWith(`${own}@tablet`)) out[k.replace(`${own}@`, '@')] = v;
  }
  return out;
}

export function defineSeo(config, collections) {
  for (const c of collections.values()) {
    if (!c.seo) continue;
    if (typeof c.seo.url !== 'string' || !c.seo.url.startsWith('/') || c.seo.url.split('{slug}').length !== 2) {
      throw new TypeError(`Collection "${c.name}": seo.url must be a path containing {slug} once`);
    }
    for (const part of ['title', 'description', 'image']) {
      if (c.seo[part] && !c.fields.has(c.seo[part])) throw new TypeError(`Collection "${c.name}": seo.${part} is not one of its fields`);
    }
  }
  for (const c of collections.values()) {
    if (c.seo?.schemaType !== undefined && !SCHEMA_TYPES.includes(c.seo.schemaType))
      throw new TypeError(`Collection "${c.name}": seo.schemaType must be one of ${SCHEMA_TYPES.join(', ')}`);
    if (c.seo?.author && !c.fields.has(c.seo.author)) throw new TypeError(`Collection "${c.name}": seo.author is not one of its fields`);
    if (c.seo) checkSchemaFields(c);
    if (c.feed && !c.seo) throw new TypeError(`Collection "${c.name}": a feed needs seo.url, the address of each item`);
    if (c.archive && !c.seo) throw new TypeError(`Collection "${c.name}": an archive needs seo.url, the address of each archive page`);
    if (c.archive && c.seo.url.includes('?')) throw new TypeError(`Collection "${c.name}": an archive's seo.url must be a plain path`);
  }
  const feeds = [...collections.values()].filter((c) => c.feed);
  if (feeds.length && !config) throw new TypeError('Feeds need the seo option with siteUrl');
  const paths = feeds.flatMap((c) => [c.feed.path, c.feed.atom]);
  if (new Set(paths).size !== paths.length) throw new TypeError('Two feeds have the same address');
  if (!config) return null;
  const site = new URL(config.siteUrl ?? 'missing:');
  if (site.protocol !== 'https:' && !(site.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(site.hostname))) {
    throw new TypeError('seo.siteUrl must be your public https address');
  }
  const org = config.organization;
  if (org !== undefined) {
    if (typeof org?.name !== 'string' || !org.name) throw new TypeError('seo.organization.name is required');
    for (const u of [org.logo, ...(org.sameAs ?? [])]) if (u !== undefined) safeUrl(u);
  }
  const sitemapSize = config.sitemapSize ?? SITEMAP_MAX;
  if (!Number.isInteger(sitemapSize) || sitemapSize < 100 || sitemapSize > SITEMAP_MAX)
    throw new TypeError(`seo.sitemapSize must be a whole number from 100 to ${SITEMAP_MAX}`);
  return { ...config, siteUrl: site.origin, pages: config.pages ?? ['/'], locale: config.locale ?? 'en-GB', sitemapSize };
}

/** Checks a collection's Product, Event and FAQ settings against its fields. */
function checkSchemaFields(c) {
  const bad = (m) => {
    throw new TypeError(`Collection "${c.name}": ${m}`);
  };
  const type = c.seo.schemaType;
  for (const [schema, parts] of Object.entries(SCHEMA_FIELDS)) {
    for (const [part, types] of Object.entries(parts)) {
      const name = c.seo[part];
      if (name === undefined) continue;
      if (type !== schema) bad(`seo.${part} needs seo.schemaType '${schema}'`);
      const f = c.fields.get(name);
      if (!f || !types.includes(f.type) || f.many) bad(`seo.${part} must name a ${types.join(' or ')} field`);
    }
  }
  if (type === 'Event' && !c.seo.startDate) bad("seo.schemaType 'Event' needs seo.startDate, a date field");
  if (c.seo.currency !== undefined) {
    if (type !== 'Product') bad("seo.currency needs seo.schemaType 'Product'");
    if (!/^[A-Z]{3}$/.test(c.seo.currency)) bad('seo.currency must be a three-letter code such as GBP');
  }
  if (c.seo.price && !c.seo.currency) bad('seo.price needs seo.currency, e.g. "GBP"');
  const faq = c.seo.faq;
  if (faq !== undefined) {
    const { field, question = 'question', answer = 'answer' } = typeof faq === 'string' ? { field: faq } : (faq ?? {});
    const list = c.fields.get(field);
    if (list?.type !== 'list') bad('seo.faq must name a list field (or { field, question, answer })');
    if (list.fields.get(question)?.type !== 'text') bad(`seo.faq: the list needs a text field "${question}"`);
    if (!['text', 'rich'].includes(list.fields.get(answer)?.type)) bad(`seo.faq: the list needs a text or rich text field "${answer}"`);
    c.seo = { ...c.seo, faq: { field, question, answer } };
  }
}

/** A select option or yes/no as a schema.org availability address, or undefined. */
export function availabilityOf(value) {
  if (typeof value === 'boolean') return `https://schema.org/${value ? 'InStock' : 'OutOfStock'}`;
  const plain = String(value ?? '')
    .replace(/[\s_-]+/g, '')
    .toLowerCase();
  const found = AVAILABILITY.find((a) => a.toLowerCase() === plain);
  return found && `https://schema.org/${found}`;
}

/** A request path or URL, reduced to a path and query. The host is never taken from it. */
export function parseUrl(url) {
  const u = new URL(String(url), 'http://local.invalid');
  return { path: trim(u.pathname), query: u.searchParams };
}

// Each collection's address pattern, worked out once (collections are fixed when the CMS starts).
const itemPatterns = new WeakMap();
function itemPattern(c) {
  let known = itemPatterns.get(c);
  if (known) return known;
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const [pathPattern, queryPattern] = c.seo.url.split('?');
  if (pathPattern.includes('{slug}')) {
    const [before, after] = pathPattern.split('{slug}');
    known = { re: new RegExp(`^${escape(before)}([a-z0-9-]+)${escape(trim(after) === '/' ? '' : after)}$`) };
  } else {
    known = { path: trim(pathPattern), name: [...new URLSearchParams(queryPattern)].find(([, v]) => v === '{slug}')?.[0] };
  }
  itemPatterns.set(c, known);
  return known;
}

/** Which collection item, if any, lives at this address. */
export function matchItem(collections, { path, query }) {
  for (const c of collections.values()) {
    if (!c.seo) continue;
    const p = itemPattern(c);
    const slug = p.re ? p.re.exec(path)?.[1] : path === p.path && p.name ? query.get(p.name) : undefined;
    if (slug && /^[a-z0-9-]+$/.test(slug)) return { collection: c, slug };
  }
  return null;
}

export const itemUrl = (collection, slug) => collection.seo.url.replace('{slug}', slug);

export function excerpt(text, max = 160) {
  const s = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length <= max ? s : `${s.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
}

export const absolute = (seo, url) => {
  if (!url || !seo) return undefined;
  try {
    return new URL(safeUrl(url), seo.siteUrl).href;
  } catch {
    return undefined;
  }
};

export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** JSON for a <script> block: "<" is escaped so nothing in a title can close the tag. */
export const jsonLd = (doc) =>
  JSON.stringify(doc)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

/** The tags for a metadata object, as [name, attributes, text]. */
export function metaTags(m) {
  const meta = (attr, name, content) => content && ['meta', { [attr]: name, content }];
  return [
    m.title && ['title', {}, m.title],
    meta('name', 'description', m.description),
    meta('name', 'robots', m.noindex && 'noindex'),
    m.canonical && ['link', { rel: 'canonical', href: m.canonical }],
    m.icon && ['link', { rel: 'icon', href: m.icon }],
    meta('property', 'og:title', m.title),
    meta('property', 'og:description', m.description),
    meta('property', 'og:type', m.type),
    meta('property', 'og:url', m.canonical),
    meta('property', 'og:image', m.image),
    meta('property', 'og:site_name', m.siteName),
    meta('name', 'twitter:card', m.image ? 'summary_large_image' : 'summary'),
    ...(m.alternates ?? []).map((a) => ['link', { rel: 'alternate', hreflang: a.lang, href: a.href }]),
    ...(m.feeds ?? []).map((f) => ['link', { rel: 'alternate', type: 'application/rss+xml', title: f.title, href: f.href }]),
    ...(m.jsonld ?? []).map((doc) => ['script', { type: 'application/ld+json' }, jsonLd(doc)]),
  ].filter(Boolean);
}

/** A date that cannot be read is left out rather than breaking the whole sitemap. */
const lastmod = (at) => {
  const d = at ? new Date(at) : null;
  return d && Number.isFinite(d.getTime()) ? `<lastmod>${d.toISOString()}</lastmod>` : '';
};

/** The most addresses one sitemap may hold (the sitemaps protocol's limit). */
export const SITEMAP_MAX = 50000;

/** A sitemap index: [{ loc, lastmod }], one per sitemap. */
export function sitemapIndexXml(maps) {
  const body = maps.map((m) => `<sitemap><loc>${escapeHtml(m.loc)}</loc>${lastmod(m.lastmod)}</sitemap>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body.join('\n')}\n</sitemapindex>\n`;
}

export function sitemapXml(urls) {
  const body = urls.slice(0, SITEMAP_MAX).map((u) => `<url><loc>${escapeHtml(u.loc)}</loc>${lastmod(u.lastmod)}</url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body.join('\n')}\n</urlset>\n`;
}
