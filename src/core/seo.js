// SEO and server rendering: page metadata, structured data, renderPage, the sitemap and redirects.
import * as s from '../security.js';
import {
  splitLang,
  prefixPath,
  resolveLanguage,
  seoKey,
  pathOfKey,
  parseUrl,
  matchItem,
  itemUrl,
  excerpt,
  absolute,
  escapeHtml,
  metaTags,
  sitemapXml,
  sitemapIndexXml,
  availabilityOf,
  jsonLd,
} from '../seo.js';
import { parseDocument } from 'htmlparser2';
import { findAll, findOne, textContent } from 'domutils';
import { renderHtml, pageDefaults, contentKeys } from '../render.js';
import { rssXml, atomXml } from '../feeds.js';
import { insertCode } from './code.js';
import { plainText, whereFrom } from '../collections.js';
import { HttpError, liveOf, exists, srcsetFor, json, readJson, forTokens } from './shared.js';

export function setupSeo(ctx) {
  const { route, storage, records, collections, seo, languages, base, publicAge, imagesReady } = ctx;

  const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
  const publishedSeo = (content, key) => (key && Object.hasOwn(content, key) && content[key].type === 'seo' ? content[key].value : {});

  const iso = (t) => (t ? new Date(t).toISOString() : undefined);

  /** The language of an address, from a prefix such as /fr/ or else the page's own lang attribute. */
  function languageOf(url, htmlLang) {
    const raw = parseUrl(url);
    const { lang, path } = splitLang(languages, raw.path);
    const wanted =
      lang ??
      (languages?.all.includes(
        String(htmlLang ?? '')
          .toLowerCase()
          .split('-')[0],
      )
        ? htmlLang.toLowerCase().split('-')[0]
        : languages?.default);
    return { lang: wanted ?? null, at: { path, query: raw.query } };
  }

  async function metadataFor(url, fallback, content, draft = false, htmlLang, findBySlug = ctx.findBySlug) {
    const { lang, at } = languageOf(url, fallback.lang ?? htmlLang);
    content = resolveLanguage(languages, content, lang);
    const match = matchItem(collections, at);
    const settingsRead = ctx.siteSettings(); // read while the item is looked up
    settingsRead.catch(() => {});
    const item =
      match &&
      (await findBySlug(
        match.collection.name,
        match.slug,
        { expand: relationsToName(match.collection), lang: lang ?? undefined },
        { draft },
      ));
    const site = publishedSeo(content, 'seo-default');
    const settings = await settingsRead;
    const siteName = settings.name;
    let own;
    if (item) {
      const { collection: c } = match;
      const fieldOf = (type) => [...c.fields.values()].find((f) => f.type === type)?.name;
      const summary = item[c.seo.description ?? fieldOf('rich')];
      const isRich = c.fields.get(c.seo.description ?? fieldOf('rich'))?.type === 'rich';
      own = clean({
        title: item[c.seo.title ?? c.titleField],
        description: excerpt(isRich ? plainText(summary ?? '') : summary),
        image: item[c.seo.image ?? fieldOf('image')]?.src,
      });
    } else {
      const page = publishedSeo(content, seoKey(at.path));
      own = clean({ title: page.title, description: page.description, image: page.image?.src, noindex: page.noindex });
    }
    const meta = {
      title: own.title || fallback.title || site.title || siteName || '',
      description: own.description || fallback.description || site.description || seo?.description || '',
      image: absolute(seo, own.image || fallback.image || site.image?.src || seo?.image),
      // "Hide from search engines" on the Settings screen marks every page noindex.
      noindex: !!(own.noindex || draft || (match && !item) || settings.searchEngines === 'block'),
      siteName,
      icon: settings.favicon,
      type: item ? 'article' : 'website',
      status: match && !item ? 404 : 200,
    };
    if (seo && (!match || item)) {
      // An item has an address per language: its own slug there once its translation is published.
      const slugs = item && languages ? await ctx.itemSlugs(match.collection.name, item.id) : null;
      const pathIn = (l) => (match ? itemUrl(match.collection, slugs?.[l ?? languages?.default] ?? item.slug) : at.path);
      meta.canonical = seo.siteUrl + prefixPath(languages, lang, pathIn(lang));
      if (languages && !meta.noindex) {
        meta.alternates = [
          ...languages.all.map((l) => ({ lang: l, href: seo.siteUrl + prefixPath(languages, l, pathIn(l)) })),
          { lang: 'x-default', href: seo.siteUrl + pathIn(languages.default) },
        ];
      }
      if (!meta.noindex) meta.jsonld = structuredData({ item, match, meta, at, lang });
    }
    // Every page tells feed readers where the site's feeds are, in its own language.
    if (seo) meta.feeds = feedLinks(lang, siteName);
    return meta;
  }

  /** Related items whose titles structured data shows (an author, a brand, an event's place). */
  const relationsToName = (c) =>
    [c.seo.author, c.seo.brand, c.seo.location].filter((f) => f && c.fields.get(f)?.type === 'relation').join(',') || undefined;

  /** Schema.org data for search engines: the site on the home page, an article for item pages. */
  function structuredData({ item, match, meta, at, lang }) {
    const context = 'https://schema.org';
    const org =
      seo.organization &&
      clean({
        '@type': 'Organization',
        name: seo.organization.name,
        url: seo.siteUrl,
        logo: absolute(seo, seo.organization.logo),
        sameAs: seo.organization.sameAs?.length ? seo.organization.sameAs : undefined,
      });
    if (item) {
      const { collection: c } = match;
      // A relation shows the related item's title; anything else is used as text.
      const named = (field) => {
        const v = field && item[field];
        if (v && typeof v === 'object') {
          const f = c.fields.get(field);
          return f?.type === 'relation' ? v[collections.get(f.collection)?.titleField] : undefined;
        }
        return v;
      };
      const text = (v) => (v === undefined || v === null || v === '' ? undefined : String(v));
      const name = text(named(c.seo.author));
      const type = c.seo.schemaType ?? 'Article';
      const common = {
        '@context': context,
        '@type': type,
        description: meta.description,
        image: meta.image,
        url: meta.canonical,
        inLanguage: lang ?? undefined,
      };
      let main;
      if (type === 'Product') {
        const price = c.seo.price && item[c.seo.price];
        main = clean({
          ...common,
          name: meta.title,
          sku: text(item[c.seo.sku]),
          brand: text(named(c.seo.brand)) && { '@type': 'Brand', name: text(named(c.seo.brand)) },
          offers:
            typeof price === 'number'
              ? clean({
                  '@type': 'Offer',
                  price: String(price),
                  priceCurrency: c.seo.currency,
                  availability: c.seo.availability ? availabilityOf(item[c.seo.availability]) : undefined,
                  url: meta.canonical,
                })
              : undefined,
        });
      } else if (type === 'Event') {
        // An event without a start is not described: search engines refuse it anyway.
        const start = item[c.seo.startDate];
        const place = text(named(c.seo.location));
        main =
          start &&
          clean({
            ...common,
            name: meta.title,
            startDate: start,
            endDate: item[c.seo.endDate] || undefined,
            location: place && { '@type': 'Place', name: place, address: place },
            organizer: org && { ...org, '@context': undefined },
          });
      } else {
        main = clean({
          ...common,
          headline: meta.title,
          mainEntityOfPage: meta.canonical,
          datePublished: iso(item.publishedAt),
          dateModified: iso(item.modifiedAt),
          author: name ? { '@type': 'Person', name } : undefined,
          publisher: org && { ...org, '@context': undefined },
        });
      }
      // Questions and answers from a list field, as their own block. Rich answers are given as plain text.
      const faq = c.seo.faq;
      const asked = (Array.isArray(item[faq?.field]) ? item[faq.field] : [])
        .map((row) => {
          const answer =
            c.fields.get(faq.field).fields.get(faq.answer).type === 'rich' ? plainText(row?.[faq.answer] ?? '') : row?.[faq.answer];
          return [text(row?.[faq.question])?.trim(), text(answer)?.trim()];
        })
        .filter(([q, a]) => q && a);
      return [
        main,
        asked.length && {
          '@context': context,
          '@type': 'FAQPage',
          mainEntity: asked.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
        },
        breadcrumbs(meta, at, lang),
      ].filter(Boolean);
    }
    if (at.path !== '/') return [breadcrumbs(meta, at, lang)].filter(Boolean);
    return [
      clean({ '@context': context, '@type': 'WebSite', name: meta.siteName, url: seo.siteUrl, inLanguage: lang ?? undefined }),
      ...(org ? [{ '@context': context, ...org }] : []),
    ];
  }

  /**
   * Questions and answers from accordion blocks marked as questions (FAQ), as structured data, unless the page is
   * hidden from search engines or already describes its questions (an item's seo.faq).
   */
  function faqData(html, meta) {
    if (!seo || meta.noindex || !html.includes('data-cms-faq') || html.includes('"FAQPage"')) return html;
    const doc = parseDocument(html);
    const asked = findAll((n) => n.attribs && Object.hasOwn(n.attribs, 'data-cms-faq'), doc.children).flatMap((box) =>
      findAll((n) => n.name === 'details', box.children).map((d) => {
        const q = findOne((n) => n.name === 'summary', d.children);
        const a = findOne((n) => n.attribs?.class === 'cms-answer', d.children);
        return [q && textContent(q).trim(), a && textContent(a).replace(/\s+/g, ' ').trim()];
      }),
    );
    const pairs = asked.filter(([q, a]) => q && a).slice(0, 50);
    if (!pairs.length) return html;
    const data = {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: pairs.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
    };
    const tag = `<script type="application/ld+json">${jsonLd(data)}</script>\n`;
    const i = html.search(/<\/head\s*>/i);
    return i < 0 ? html : html.slice(0, i) + tag + html.slice(i);
  }

  /** Where a page sits, for search results: the home page, then the page itself. */
  function breadcrumbs(meta, at, lang) {
    if (at.path === '/' || !meta.canonical || !meta.title) return null;
    const trail = [
      { name: meta.siteName || 'Home', item: seo.siteUrl + prefixPath(languages, lang, '/') },
      { name: meta.title, item: meta.canonical },
    ];
    return {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: trail.map((t, i) => ({ '@type': 'ListItem', position: i + 1, name: t.name, item: t.item })),
    };
  }

  /** Metadata for an address, e.g. for a framework's own head component. */
  /** Only the entries metadata reads: the site's and the page's SEO settings, in the page's language too. */
  const metadata = async (url, fallback = {}) => {
    const { lang, at } = languageOf(url, fallback.lang);
    const keys = ['seo-default', seoKey(at.path)].filter(Boolean);
    const translated = languages && lang && lang !== languages.default ? keys.map((k) => `${k}@${lang}`) : [];
    return metadataFor(url, fallback, await ctx.getContent([...keys, ...translated]));
  };
  const scriptTag = (attribs, text) =>
    `<script${Object.entries(attribs)
      .map(([k, v]) => ` ${k}="${escapeHtml(v)}"`)
      .join('')}>${text}</script>`;
  /** The same as ready-to-insert, escaped HTML tags. */
  async function headTags(url, fallback, { nonce } = {}) {
    // The site's custom CSS and head snippets come last, so they can override what came before.
    const { head } = await ctx.siteCode(url, { nonce });
    return [
      ...metaTags(await metadata(url, fallback)).map(([name, attribs, text]) => {
        const pairs = Object.entries(attribs)
          .map(([k, v]) => ` ${k}="${escapeHtml(v)}"`)
          .join('');
        return name === 'title' ? `<title>${escapeHtml(text)}</title>` : name === 'script' ? scriptTag(attribs, text) : `<${name}${pairs}>`;
      }),
      head,
    ]
      .filter(Boolean)
      .join('\n');
  }

  /** Puts published content and metadata into a page's HTML before it is sent. */
  const VALID_KEY = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
  function pageKeys(html, lang, at) {
    const own = contentKeys(html).filter((k) => VALID_KEY.test(k));
    // Each key's phone and tablet versions too.
    const keys = [...own, ...own.flatMap((k) => [`${k}@phone`, `${k}@tablet`]), 'seo-default', seoKey(at.path)].filter(Boolean);
    const translated =
      languages && lang && lang !== languages.default
        ? keys.map((k) => (/@(phone|tablet)$/.test(k) ? k.replace(/@(phone|tablet)$/, `@${lang}@$1`) : `${k}@${lang}`))
        : [];
    const all = [...keys, ...translated];
    return all.length > 400 ? undefined : all; // a page with very many keys: one listing is cheaper
  }

  // The page's own links to client.js and sections.css, as written in the setup instructions.
  const assetLinks = new RegExp(
    `(\\s(?:src|href)=)(["'])(${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/(?:client\\.js|sections\\.css))\\2`,
    'g',
  );
  /**
   * Links to the browser files get the current version, so browsers keep them until the next release instead of
   * checking on every page view. Sections drawn here get their default look in <head> (first, so the site's own
   * styles win) rather than after the page script has loaded, which would show them unstyled first.
   */
  async function versionAssets(html) {
    const v = await ctx.assetVersion();
    let out = html.replace(assetLinks, (_m, attr, q, path) => `${attr}${q}${path}?v=${v}${q}`);
    if (out.includes('class="cms-block') && !out.includes(`${base}/sections.css`))
      out = out.replace(/<head\b[^>]*>/i, (head) => `${head}\n<link rel="stylesheet" href="${base}/sections.css?v=${v}">`);
    return out;
  }

  /*
   * known (internal, for pages Contentment builds): what the caller has already read, so it is not read again.
   * items: [[collection, slug, options, draft, item]] as findBySlug was asked; list(attribs): the items of a
   * data-cms-collection list, or undefined when the caller did not read that one.
   */
  async function renderPage(html, { url = '/', nonce } = {}, known = {}) {
    const draft = await ctx.previewOk(parseUrl(url).query.get('cms-preview'));
    const defaults = pageDefaults(html);
    const { lang, at } = languageOf(url, defaults.lang);
    // Everything the page needs that does not depend on the rest, asked for at once. Only what this page shows (and
    // its SEO settings) is read, not every entry on the site.
    const [moved, everything, images, code] = await Promise.all([
      draft ? null : redirectFor(url),
      ctx.getContent(pageKeys(html, lang, at), { draft }),
      imagesReady,
      ctx.siteCode(at.path, { nonce }),
    ]);
    if (moved) return { html: '', status: moved.status, redirect: moved, preview: false };
    const content = resolveLanguage(languages, everything, lang);
    // The page's own item is read once, for its head tags and for a data-cms-item asking for the same.
    const found = new Map(
      (known.items ?? []).map(([name, slug, options, wasDraft, item]) => [
        JSON.stringify([name, slug, options, wasDraft ?? false]),
        Promise.resolve(item),
      ]),
    );
    const findBySlug = (name, slug, options, opts) => {
      const key = JSON.stringify([name, slug, options, opts?.draft ?? false]);
      if (!found.has(key)) found.set(key, ctx.findBySlug(name, slug, options, opts));
      return found.get(key);
    };
    const meta = await metadataFor(url, defaults, everything, draft, undefined, findBySlug);
    const out = await renderHtml(
      html,
      {
        content,
        locale: lang ?? seo?.locale ?? 'en-GB',
        langPath: lang && languages && lang !== languages.default ? `/${lang}` : '',
        srcset: srcsetFor(images?.widths ?? []),
        breakpoints: ctx.breakpoints,
        richPaths: (name) => ctx.richSets.get(name),
        async listItems(node) {
          const a = node.attribs;
          if (!collections.has(a['data-cms-collection'])) return null;
          const read = known.list?.(a);
          if (read) return read;
          const where = whereFrom(new URLSearchParams(a['data-cms-where'] ?? ''), '');
          const options = clean({
            sort: a['data-cms-sort'],
            limit: a['data-cms-limit'],
            offset: a['data-cms-offset'],
            search: a['data-cms-search'],
          });
          try {
            return (
              await ctx.search(
                ctx.collectionFor(a['data-cms-collection']),
                { ...options, expand: a['data-cms-expand'], where, lang: lang ?? undefined },
                { draft },
              )
            ).items;
          } catch (e) {
            if (e instanceof HttpError) return null;
            throw e;
          }
        },
        async item(node) {
          const name = node.attribs['data-cms-item'];
          if (!collections.has(name)) return null;
          const match = matchItem(collections, at);
          const slug = node.attribs['data-cms-slug'] || (match?.collection.name === name ? match.slug : at.query.get('slug'));
          return slug ? findBySlug(name, slug, { expand: node.attribs['data-cms-expand'], lang: lang ?? undefined }, { draft }) : null;
        },
      },
      draft ? { ...meta, referrer: 'no-referrer' } : meta,
    ); // the preview secret is in the address: never send it on
    // Custom CSS and the code snippets admins added for this address.
    // Forms editors built in the dashboard, where the page (or a sections area) has data-cms-form.
    const synced = await ctx.fillComments(faqData(await ctx.fillSynced(out, { lang, draft }), meta), url);
    const withCode = await versionAssets(insertCode(await ctx.fillForms(synced), code));
    if (meta.status === 404 && !draft) ctx.noteNotFound(url);
    return { html: withCode, status: meta.status, preview: !!draft };
  }

  // ---- Feeds ---------------------------------------------------------------------
  const feedCollections = [...collections.values()].filter((c) => c.feed);
  const feedTitle = (c, siteName) => c.feed.title || [siteName, c.label].filter(Boolean).join(': ');
  const feedLinks = (lang, siteName) =>
    feedCollections.map((c) => ({
      title: feedTitle(c, siteName),
      href: seo.siteUrl + prefixPath(languages, lang, c.feed.path),
    }));

  /**
   * The RSS or Atom feed at this address (/feed/posts.xml, /fr/feed/posts.atom), or null: { body, type, updated }.
   * Kept as long as the sitemap (feed readers poll often), and forgotten with it on any change.
   */
  async function feedAt(pathname) {
    if (!seo || !feedCollections.length) return null;
    const { lang, path } = splitLang(languages, pathname);
    const c = feedCollections.find((x) => x.feed.path === path || x.feed.atom === path);
    if (!c) return null;
    const kept = feedCache.get(pathname);
    if (kept && Date.now() - kept.at < Math.max(publicAge, SITEMAP_MS)) return kept.feed;
    const feed = buildFeed(c, lang, c.feed.atom === path);
    feedCache.set(pathname, { at: Date.now(), feed });
    feed.catch(() => {
      if (feedCache.get(pathname)?.feed === feed) feedCache.delete(pathname);
    });
    return feed;
  }
  async function buildFeed(c, lang, atom) {
    const { items } = await ctx.search(c, {
      sort: '-publishedAt',
      limit: c.feed.limit,
      lang: lang ?? undefined,
      expand: relationsToName(c),
    });
    const fieldOf = (type) => [...c.fields.values()].find((f) => f.type === type)?.name;
    const about = c.seo.description ?? fieldOf('rich') ?? fieldOf('sections');
    const summaryOf = (item) => {
      const v = item[about];
      const type = c.fields.get(about)?.type;
      if (type === 'rich') return excerpt(plainText(v ?? ''), 300);
      if (type === 'sections') return excerpt(plainText((Array.isArray(v) ? v : []).map((b) => b.html ?? b.text ?? '').join(' ')), 300);
      return excerpt(v ?? '', 300);
    };
    const authorOf = (item) => {
      const v = c.seo.author && item[c.seo.author];
      if (v && typeof v === 'object') return v[collections.get(c.fields.get(c.seo.author)?.collection)?.titleField];
      return v || undefined;
    };
    const entries = items.map((item) => ({
      title: String(item[c.seo.title ?? c.titleField] ?? item.slug),
      link: seo.siteUrl + prefixPath(languages, lang, itemUrl(c, item.slug)),
      summary: summaryOf(item),
      author: authorOf(item) ? String(authorOf(item)) : undefined,
      published: item.publishedAt,
      updated: item.modifiedAt ?? item.publishedAt,
    }));
    const settings = await ctx.siteSettings();
    const feed = {
      title: feedTitle(c, settings.name),
      description: c.feed.description,
      link: seo.siteUrl + prefixPath(languages, lang, '/'),
      self: seo.siteUrl + prefixPath(languages, lang, c.feed.path),
      atomSelf: seo.siteUrl + prefixPath(languages, lang, c.feed.atom),
      lang: lang ?? languages?.default ?? seo.locale?.split('-')[0],
      updated: Math.max(0, ...entries.map((x) => x.updated ?? 0)) || Date.now(),
    };
    return {
      body: atom ? atomXml(feed, entries) : rssXml(feed, entries),
      type: atom ? 'application/atom+xml; charset=utf-8' : 'application/rss+xml; charset=utf-8',
      updated: feed.updated,
    };
  }

  // The sitemap's addresses, kept a few seconds: crawlers fetch /sitemap.xml and then each part straight after, and
  // the 404 log asks too. A write here or another server's announced change starts again.
  const SITEMAP_MS = 10000;
  let sitemapCache = null;
  const feedCache = new Map(); // address -> { at, feed }: only addresses that are feeds, so a handful
  const forgetSitemap = () => {
    sitemapCache = null;
    feedCache.clear();
  };
  const siteKeys = /^(items|entries|translations|hidden)\//;
  records.watch(siteKeys, forgetSitemap);
  records.onForget(siteKeys, forgetSitemap);

  /** Every address for the sitemap, grouped: 'pages' (the site's and the dashboard's pages), then each collection. */
  async function sitemapGroups() {
    if (!seo) throw new Error('Set the seo.siteUrl option to build a sitemap');
    if (sitemapCache && Date.now() - sitemapCache.at < Math.max(publicAge, SITEMAP_MS)) return sitemapCache.groups;
    const at = Date.now();
    const built = buildSitemapGroups();
    sitemapCache = { at, groups: built };
    built.catch(() => {
      if (sitemapCache?.groups === built) sitemapCache = null;
    });
    return built;
  }
  async function buildSitemapGroups() {
    const content = await ctx.getContent();
    const pages = new Map(seo.pages.map((p) => [parseUrl(p).path, undefined]));
    for (const key of Object.keys(content)) if (key.startsWith('seo:')) pages.set(pathOfKey(key), undefined);
    const hidden = await ctx.hiddenPaths();
    const own = [...pages.keys()]
      .filter((p) => !hidden.has(p) && !publishedSeo(content, seoKey(p)).noindex && !matchItem(collections, parseUrl(p)))
      .flatMap((p) => (languages?.all ?? [null]).map((l) => ({ loc: seo.siteUrl + prefixPath(languages, l, p) })));
    // Pages Contentment serves itself (the pages option).
    for (const p of await ctx.livePages())
      for (const l of languages?.all ?? [null]) own.push({ loc: seo.siteUrl + prefixPath(languages, l, p.path), lastmod: p.at });
    const groups = [{ name: 'pages', urls: own }];
    for (const c of collections.values()) {
      if (!c.seo) continue;
      const urls = [];
      // Each language's translations in one listing, not one read per item.
      const table = languages ? await ctx.translationTable(c) : null;
      for (const row of (await records.list(`items/${c.name}/`, publicAge)).filter(exists)) {
        const live = liveOf(row);
        if (!live) continue;
        const slugs = languages ? await ctx.slugsOf(c, row, publicAge, table) : null;
        for (const l of languages?.all ?? [null])
          urls.push({ loc: seo.siteUrl + prefixPath(languages, l, itemUrl(c, slugs?.[l] ?? row.slug)), lastmod: live.publishAt });
      }
      groups.push({ name: c.name, urls });
    }
    return groups;
  }

  /**
   * The sitemap at /sitemap.xml. Up to seo.sitemapSize addresses (50,000) it is one sitemap; past that it is an index
   * of sitemaps, one or more per group (/sitemap-pages-1.xml, /sitemap-posts-1.xml, /sitemap-posts-2.xml...).
   * part: the name of one of those sitemaps ('posts-2'); null for /sitemap.xml itself. Unknown parts give null.
   */
  // The XML of each sitemap, made once for each set of groups kept above (only parts that exist are kept).
  const sitemapXmlKept = new WeakMap(); // groups -> Map(part -> xml)
  async function sitemap(part = null) {
    const groups = await sitemapGroups();
    if (!sitemapXmlKept.has(groups)) sitemapXmlKept.set(groups, new Map());
    const kept = sitemapXmlKept.get(groups);
    if (kept.has(part)) return kept.get(part);
    const xml = sitemapPart(groups, part);
    if (xml !== null) kept.set(part, xml);
    return xml;
  }
  function sitemapPart(groups, part) {
    const size = seo.sitemapSize;
    const all = groups.flatMap((g) => g.urls);
    if (all.length <= size) return part ? null : sitemapXml(all);
    const maps = [];
    for (const g of groups)
      for (let i = 0; i * size < g.urls.length; i++) {
        const urls = g.urls.slice(i * size, (i + 1) * size);
        const at = urls.map((u) => Number(new Date(u.lastmod ?? 0))).filter(Number.isFinite);
        maps.push({ name: `${g.name}-${i + 1}`, urls, lastmod: at.length && Math.max(...at) > 0 ? Math.max(...at) : undefined });
      }
    if (!part) return sitemapIndexXml(maps.map((m) => ({ loc: `${seo.siteUrl}/sitemap-${m.name}.xml`, lastmod: m.lastmod })));
    const one = maps.find((m) => m.name === part);
    return one ? sitemapXml(one.urls) : null;
  }

  // ---- Redirects -----------------------------------------------------------------
  const REDIRECT_FROM = /^\/[a-zA-Z0-9._~/-]*$/;
  const redirectPath = (path) => `redirects/${s.sha256(path)}.json`;
  const MAX_REDIRECTS = 2000;

  // A pattern ("/blog/*") moves every address under a folder; a "*" at the end of its new address is replaced by the
  // rest of the old one ("/blog/2024/bread" to "/news/*" is "/news/2024/bread"). An exact address wins over a pattern,
  // and a deeper pattern over a shallower one.
  const PATTERN = /^(\/[a-zA-Z0-9._~/-]*?)\/\*$/;
  const SAFE_REST = /^[a-zA-Z0-9._~%/-]*$/;

  // Every redirect by its old address (there are at most MAX_REDIRECTS), so a page view looks them up in memory.
  // Rebuilt after a write here, a change another server announces, and at least every 2 seconds.
  let redirectMap = null;
  const forgetRedirects = () => {
    redirectMap = null;
  };
  records.watch(/^redirects\//, forgetRedirects);
  records.onForget(/^redirects\//, forgetRedirects);
  async function redirectsByPath(age) {
    if (!redirectMap || Date.now() - redirectMap.at >= Math.max(age, 2000)) {
      // Kept as the read itself, so requests arriving together share it; a failed read is not kept.
      const kept = {
        at: Date.now(),
        map: records.list('redirects/', age).then((rows) => new Map(rows.filter(exists).map((r) => [r.from, r]))),
      };
      redirectMap = kept;
      kept.map.catch(() => {
        if (redirectMap === kept) redirectMap = null;
      });
    }
    return redirectMap.map;
  }

  /** The redirect for a path, looking up the exact address and then each folder above it: { to, status } or null. */
  async function match(path, age, cached = false) {
    const all = cached ? await redirectsByPath(age) : null;
    const find = async (from) => (all ? (all.get(from) ?? null) : records.read(redirectPath(from), age));
    const exact = await find(path);
    if (exists(exact)) return { to: exact.to, status: exact.status };
    const parts = path.split('/');
    for (let n = parts.length; n >= 2; n--) {
      // n = parts.length: the folder's own address ("/blog" for "/blog/*").
      const folder = parts.slice(0, n).join('/');
      const row = await find(`${folder}/*`);
      if (!exists(row)) continue;
      // The rest is joined as a path only: no doubled slashes (which would make "//host"), nothing but plain characters.
      const rest = parts.slice(n).filter(Boolean).join('/');
      if (!SAFE_REST.test(rest)) return null;
      return { to: row.to.endsWith('*') ? row.to.slice(0, -1) + rest : row.to, status: row.status };
    }
    return null;
  }

  /** { to, status } if this address has been moved, else null. */
  async function redirectFor(url) {
    const { path } = parseUrl(url);
    if (path === '/' || path.startsWith(`${base}/`) || path === base) return null;
    return match(path, publicAge, true);
  }

  const cleanRedirect = async ({ from, to, status = 301 }) => {
    if (typeof from !== 'string' || typeof to !== 'string') throw new HttpError(400, 'Give an old and a new address');
    const folder = PATTERN.exec(from.trim())?.[1];
    const old = folder !== undefined ? `${folder}/*` : parseUrl(from).path;
    if (
      !REDIRECT_FROM.test((folder ?? from).split(/[?#]/)[0]) ||
      old === '/' ||
      old.length > 300 ||
      (folder !== undefined && (!folder || folder.includes('//')))
    )
      throw new HttpError(400, 'The old address must be a path such as /old-page, or a folder such as /blog/*');
    const under = (path) => (folder !== undefined ? path.startsWith(`${folder}/`) || path === folder : path === old);
    if (old === base || old.startsWith(`${base}/`) || (folder !== undefined && (base.startsWith(`${folder}/`) || base === folder)))
      throw new HttpError(400, `Addresses under ${base} cannot be redirected`);
    if (![301, 302, 307, 308].includes(status)) throw new HttpError(400, 'Status must be 301, 302, 307 or 308');
    // A "*" is only allowed at the end of the new address, after a "/", and only when the old one is a folder.
    const star = to.endsWith('/*');
    if (to.includes('*') && (!star || folder === undefined || to.indexOf('*') !== to.length - 1))
      throw new HttpError(400, 'Use * only at the end of both addresses, as in /blog/* to /news/*');
    const plain = star ? to.slice(0, -1) : to;
    let target;
    if (plain.startsWith('/') && !plain.startsWith('//')) {
      const u = parseUrl(plain);
      if (!REDIRECT_FROM.test(plain.split(/[?#]/)[0]) || to.length > 600 || (star && /[?#]/.test(plain)))
        throw new HttpError(400, 'The new address is not valid');
      if (under(u.path) || (star && under(`${u.path}/x`))) throw new HttpError(400, 'An address cannot redirect to itself');
      target = to.split('#')[0];
      // Follow the chain from where this one leads (for a folder, an address under it): it must end, and must not come back.
      let at = star ? `${u.path}/x` : u.path;
      for (let hop = 0; hop < 6; hop++) {
        const next = await match(at, 0);
        if (!next || !next.to.startsWith('/')) break;
        at = parseUrl(next.to).path;
        if (under(at)) throw new HttpError(400, 'That would make a loop of redirects');
        if (hop === 5) throw new HttpError(400, 'Too many redirects in a row');
      }
    } else {
      try {
        target = s.safeUrl(plain) + (star ? '*' : '');
        if (star && /[?#]/.test(plain)) throw new Error('no query before *');
      } catch {
        throw new HttpError(400, 'The new address must start with / or be an https address');
      }
      if (!/^https:/.test(target)) throw new HttpError(400, 'The new address must start with / or be an https address');
    }
    return { from: old, to: target, status };
  };

  route('GET', '/redirects', forTokens('publisher'), async () =>
    json(
      (await records.list('redirects/'))
        .filter(exists)
        .map((r) => ({ id: s.sha256(r.from), from: r.from, to: r.to, status: r.status, by: r.by, createdAt: r.createdAt }))
        .sort((a, b) => a.from.localeCompare(b.from)),
    ),
  );
  route('POST', '/redirects', forTokens('publisher'), async ({ req, user }) => {
    const r = await cleanRedirect(await readJson(req));
    if ((await storage.list('redirects/')).length >= MAX_REDIRECTS) throw new HttpError(400, `At most ${MAX_REDIRECTS} redirects`);
    await records.update(redirectPath(r.from), () => ({ ...r, by: user.email, createdAt: Date.now() }));
    await ctx.forgetNotFound(r.from);
    return json({ id: s.sha256(r.from), ...r }, 201);
  });
  route('DELETE', '/redirects/([a-f0-9]{64})', forTokens('publisher'), async ({ params: [id] }) => {
    if (!exists(await records.read(`redirects/${id}.json`))) throw new HttpError(404, 'No such redirect');
    await records.remove(`redirects/${id}.json`);
    return json({ ok: true });
  });

  /** Adds a redirect from an import, unless that old address already has one. True when added. */
  async function importRedirect(r, by) {
    const clean = await cleanRedirect(r);
    if (exists(await records.read(redirectPath(clean.from)))) return false;
    if ((await storage.list('redirects/')).length >= MAX_REDIRECTS) throw new HttpError(400, `At most ${MAX_REDIRECTS} redirects`);
    await records.update(redirectPath(clean.from), () => ({ ...clean, by, createdAt: Date.now() }));
    return true;
  }

  return { renderPage, metadata, headTags, sitemap, sitemapGroups, feedAt, redirectFor, importRedirect };
}
