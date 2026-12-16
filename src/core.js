import { createHmac, randomBytes, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
// A plain path (not a URL object), so bundlers such as Next.js can still find the browser files.
const HERE = dirname(fileURLToPath(import.meta.url));
import { createStorage, Conflict, validKey } from './storage.js';
import { exportLines, checkLine } from './backup.js';
import { VERSION } from './version.js';
import { defineSso, createSsoClient } from './sso.js';
import { createRecords } from './records.js';
import * as s from './security.js';
import {
  defineLanguages,
  splitLang,
  prefixPath,
  resolveLanguage,
  defineSeo,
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
} from './seo.js';
import { createImages } from './images.js';
import { createHooks, defineWebhooks } from './webhooks.js';
import { cleanScope, allowsPage, allowsCollection, narrow } from './access.js';
import { sharedLimiter } from './limits.js';
import * as oauth from './oauth.js';
import { SiteClient, createServer as createMcpServer } from './mcp.js';
import * as totp from './totp.js';
import qrcode from 'qrcode-generator';
import { renderHtml, pageDefaults, contentKeys } from './render.js';
import {
  defineCollections,
  cleanItem,
  checkRequired,
  slugify,
  indexDoc,
  parseQuery,
  queryInMemory,
  plainText,
  relationIds,
  fieldsOut,
  richPaths,
} from './collections.js';

const { HttpError } = s;
const RANK = { editor: 1, publisher: 2, admin: 3 };
const PAGE = 25;
const SESSION_MS = 8 * 60 * 60 * 1000;
const MAX_VERSIONS = 50;
// Spelled out one by one so bundlers can find and include these files.
const STATIC = {
  '/client.js': [join(HERE, 'client/cms.js'), 'text/javascript'],
  '/admin.js': [join(HERE, 'client/admin.js'), 'text/javascript'],
  '/admin.css': [join(HERE, 'client/admin.css'), 'text/css'],
  '/oauth.js': [join(HERE, 'client/oauth.js'), 'text/javascript'],
  '/admin': [join(HERE, 'client/admin.html'), 'text/html'],
};
const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'cache-control': 'no-store',
};

const newestFirst = (a, b) => b.publishAt - a.publishAt || (b.id < a.id ? -1 : 1);
const liveOf = (row) => row.releases.filter((v) => v.publishAt <= Date.now()).sort(newestFirst)[0];
// Hashed file names keep keys that differ only in case apart on every filesystem.
const entryPath = (key) => `entries/${s.sha256(key)}.json`;
const historyPrefix = (key) => `history/${s.sha256(key)}/`;
const userPath = (id) => `users/${id}.json`;
const sessionPath = (hash) => `sessions/${hash}.json`;
const exists = (row) => row && !row.deleted;
// Sorts by publish time.
const versionId = (at) => `${at.toString(36).padStart(10, '0')}-${randomBytes(4).toString('hex')}`;
/** srcset for one of our own uploaded pictures, or undefined for anything else. */
const srcsetFor = (widths) => (src) =>
  widths.length && /\/media\/[\w-]+\.(png|jpg|webp)$/.test(src ?? '') ? widths.map((w) => `${src}?w=${w} ${w}w`).join(', ') : undefined;
const publicUser = ({ id, email, role, disabled, totp, scope, sso }) => ({ id, email, role, disabled, totp: !!totp, scope, sso: !!sso });

function describe(row) {
  const live = liveOf(row);
  const scheduled = row.releases
    .filter((v) => v.publishAt > Date.now())
    .sort((a, b) => a.publishAt - b.publishAt)
    .map((v) => ({ id: v.id, at: v.publishAt }));
  return {
    key: row.key,
    id: row.id,
    slug: row.slug,
    type: row.type,
    value: row.draft,
    rev: row.rev,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    status: !live ? 'unpublished' : JSON.stringify(live.value) === JSON.stringify(row.draft) ? 'published' : 'changed',
    scheduled,
    review: row.review && { ...row.review, stale: row.review.rev !== row.rev },
    comments: (row.comments ?? []).slice(-50),
  };
}
function mustExist(row) {
  if (!exists(row)) throw new HttpError(404, 'No such content');
  return row;
}
function checkRev(row, rev) {
  if (row.rev !== rev) throw new HttpError(409, 'Someone else changed this. Reload to see their version.');
}
const setDraft = (row, value, user) => Object.assign(row, { draft: value, rev: row.rev + 1, updatedAt: Date.now(), updatedBy: user.email });

export function createCMS({
  storage: storageConfig = { type: 'file' },
  cacheMs,
  cache,
  mcp: mcpOption,
  basePath = '/cms',
  origin,
  secureCookies = true,
  maxUploadBytes = 10 * 1024 * 1024,
  trustProxy = 0,
  auth,
  mail,
  collections: collectionConfig,
  seo: seoConfig,
  richText,
  images: imageOption,
  webhooks: webhookConfig,
  onPublish,
  languages: languageOption,
  audit: auditOption,
  sso: ssoOption,
} = {}) {
  if (!Number.isInteger(trustProxy) || trustProxy < 0 || trustProxy > 10)
    throw new TypeError('trustProxy is the number of proxies in front of the site (0 to 10)');
  const collections = defineCollections(collectionConfig);
  const seo = defineSeo(seoConfig, collections);
  const ssoConfig = defineSso(ssoOption, { auth, origin, roles: ['editor', 'publisher', 'admin'] });
  const sso = ssoConfig && createSsoClient(ssoConfig);
  const scopeOf = (x) => {
    try {
      return cleanScope(x, collections);
    } catch (e) {
      throw new HttpError(400, e.message);
    }
  };
  const languages = defineLanguages(languageOption);
  const richOpts = { embeds: !!richText?.embeds };
  const hooks = createHooks({ webhooks: defineWebhooks(webhookConfig), onPublish });
  // Optional: the host site signs people in and we only ask who they are.
  if (auth) {
    if (typeof auth.getUser !== 'function') throw new TypeError('auth.getUser must be a function');
    for (const u of [auth.loginUrl, auth.logoutUrl]) if (u !== undefined) s.safeUrl(u);
  }
  if (mail && (typeof mail.send !== 'function' || !origin))
    throw new TypeError('mail needs a send function and the origin option (your public address, used in reset links)');
  const storage = createStorage(storageConfig);
  const records = createRecords(storage, cache);
  const imagesReady = createImages(imageOption);
  const limits = sharedLimiter(records, s.rateLimiter());
  // How stale visitors' content may be. Editors always read the latest.
  const publicAge = cacheMs ?? ([storageConfig, storageConfig.media].some((c) => c?.type === 's3') ? 5000 : 0);
  const base = basePath.replace(/\/+$/, '');
  const COOKIE = secureCookies ? '__Host-contentment' : 'contentment';
  const dummyHash = auth ? null : s.hashPassword(s.token());

  /** Published content. Pass the keys you need to avoid reading everything. draft: true shows drafts (previews). */
  async function getContent(keys, { draft = false } = {}) {
    const age = draft ? 0 : publicAge;
    const rows = keys
      ? await Promise.all([...new Set(keys)].map((k) => records.read(entryPath(s.checkKey(k)), age)))
      : await records.list('entries/', age);
    const out = {};
    for (const row of rows.filter(exists)) {
      const v = draft ? { value: row.draft } : liveOf(row);
      if (v) out[row.key] = { type: row.type, value: v.value };
    }
    return out;
  }

  // Preview links let someone without an account see drafts until the link expires.
  const previewPath = (token) => `previews/${s.sha256(String(token))}.json`;
  async function previewOk(token) {
    if (typeof token !== 'string' || !/^[\w-]{30,60}$/.test(token)) return false;
    const r = await records.read(previewPath(token));
    return !!r && r.expires > Date.now();
  }

  // ---- Collections ---------------------------------------------------------
  const collectionFor = (name) => {
    const c = collections.get(name);
    if (!c) throw new HttpError(404, 'No such collection');
    return c;
  };
  const itemPath = (name, id) => `items/${name}/${id}.json`;

  /** Brings the database index in line with the stored item, again if it changed meanwhile. */
  async function reindex(c, key) {
    if (!storage.index) return;
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await records.read(key);
      try {
        await storage.index.sync(key, indexDoc(c, row));
      } catch (e) {
        if (!(e instanceof Conflict)) throw e;
        continue;
      }
      if (JSON.stringify(await records.read(key)) === JSON.stringify(row)) return;
    }
  }

  // Rebuilds a collection's index when its fields have changed since it was built.
  const prepared = new Map();
  function prepare(c) {
    if (!prepared.has(c.name)) {
      prepared.set(
        c.name,
        (async () => {
          const path = `schema/${c.name}.json`;
          const hash = s.sha256(JSON.stringify([...c.fields.values()].map((f) => [f.name, f.type])));
          if ((await records.read(path))?.hash === hash) return;
          await storage.index.clear(c.name);
          for (const { key } of await storage.list(`items/${c.name}/`)) await reindex(c, key);
          await records.update(path, () => ({ hash }));
        })().catch((e) => {
          prepared.delete(c.name);
          throw e;
        }),
      );
    }
    return prepared.get(c.name);
  }

  /** Rebuilds database indexes, for instance after restoring a backup of the records table only. */
  async function reindexAll() {
    if (!storage.index) return;
    for (const c of collections.values()) {
      await storage.index.clear(c.name);
      for (const { key } of await storage.list(`items/${c.name}/`)) await reindex(c, key);
    }
  }

  // Only the published fields: never drafts or who wrote them.
  const publicItem = (row, draft = false) => {
    if (!exists(row)) return null;
    if (draft)
      return { ...row.draft, id: row.id, slug: row.slug, createdAt: row.createdAt, publishedAt: row.firstPublished ?? row.createdAt };
    const live = liveOf(row);
    return live
      ? {
          ...live.value,
          id: row.id,
          slug: row.slug,
          createdAt: row.createdAt,
          publishedAt: row.firstPublished ?? live.publishAt,
          modifiedAt: live.publishAt,
        }
      : null;
  };

  /** Replaces relation ids with the published items they point to (one level). */
  async function expandItems(c, items, expand, draft) {
    const names = (typeof expand === 'string' ? expand.split(',') : (expand ?? [])).filter(Boolean);
    if (!names.length) return items;
    const fields = names.map((n) => {
      const f = c.fields.get(n);
      if (f?.type !== 'relation') throw new HttpError(400, `Cannot expand "${n}"`);
      return f;
    });
    let result = items;
    for (const f of fields) {
      const ids = [...new Set(result.flatMap((it) => (f.many ? (it[f.name] ?? []) : it[f.name] ? [it[f.name]] : [])))];
      const found = new Map(
        await Promise.all(
          ids.map(async (id) => [id, publicItem(await records.read(itemPath(f.collection, id), draft ? 0 : publicAge), draft)]),
        ),
      );
      result = result.map((it) => ({
        ...it,
        [f.name]: f.many ? (it[f.name] ?? []).map((id) => found.get(id)).filter(Boolean) : (found.get(it[f.name]) ?? null),
      }));
    }
    return result;
  }

  async function search(c, options, { draft = false } = {}) {
    const q = parseQuery(c, options);
    let found;
    if (storage.index && !draft) {
      await prepare(c);
      for (const key of await storage.index.due(c.name, Date.now())) await reindex(c, key);
      found = await storage.index.query(c.name, q);
    } else {
      const rows = await records.list(`items/${c.name}/`, draft ? 0 : publicAge);
      found = queryInMemory(
        rows.map((row) => ({ key: itemPath(c.name, row.id), doc: indexDoc(c, row, Date.now(), { draft }) })),
        q,
      );
    }
    // The record itself decides what is published, so a stale index cannot leak a draft.
    const rows = await Promise.all(found.keys.map((k) => records.read(k, draft ? 0 : publicAge)));
    const items = await expandItems(c, rows.map((r) => publicItem(r, draft)).filter(Boolean), options.expand, draft);
    return { items, total: found.total, limit: q.limit, offset: q.offset };
  }

  /** Published items: find('posts', { where, search, sort, limit, offset, expand }). */
  const find = async (name, options = {}, mode) => search(collectionFor(name), options, mode);
  async function findBySlug(name, slug, options = {}, { draft = false } = {}) {
    const c = collectionFor(name);
    const ref = await records.read(`slugs/${c.name}/${s.sha256(String(slug))}.json`, draft ? 0 : publicAge);
    const row = ref && (await records.read(itemPath(c.name, ref.id), draft ? 0 : publicAge));
    const item = row && publicItem(row, draft);
    return item ? (await expandItems(c, [item], options.expand, draft))[0] : null;
  }

  // ---- SEO and server rendering ---------------------------------------------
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

  async function metadataFor(url, fallback, content, draft = false, htmlLang) {
    const { lang, at } = languageOf(url, fallback.lang ?? htmlLang);
    content = resolveLanguage(languages, content, lang);
    const match = matchItem(collections, at);
    const item =
      match &&
      (await findBySlug(
        match.collection.name,
        match.slug,
        { expand: match.collection.seo.author && collectionAuthorExpand(match.collection) },
        { draft },
      ));
    const site = publishedSeo(content, 'seo-default');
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
      title: own.title || fallback.title || site.title || seo?.siteName || '',
      description: own.description || fallback.description || site.description || seo?.description || '',
      image: absolute(seo, own.image || fallback.image || site.image?.src || seo?.image),
      noindex: !!(own.noindex || draft || (match && !item)),
      siteName: seo?.siteName,
      type: item ? 'article' : 'website',
      status: match && !item ? 404 : 200,
    };
    if (seo && (!match || item)) {
      const path = match ? itemUrl(match.collection, match.slug) : at.path;
      meta.canonical = seo.siteUrl + prefixPath(languages, lang, path);
      if (languages && !meta.noindex) {
        meta.alternates = [
          ...languages.all.map((l) => ({ lang: l, href: seo.siteUrl + prefixPath(languages, l, path) })),
          { lang: 'x-default', href: seo.siteUrl + path },
        ];
      }
      if (!meta.noindex) meta.jsonld = structuredData({ item, match, meta, at, lang });
    }
    return meta;
  }

  /** The related item to show an author's name from, when seo.author points at a relation. */
  const collectionAuthorExpand = (c) => (c.fields.get(c.seo.author)?.type === 'relation' ? c.seo.author : undefined);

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
      const a = c.seo.author && item[c.seo.author];
      const name =
        typeof a === 'string'
          ? a
          : a && typeof a === 'object'
            ? a[c.fields.get(c.seo.author)?.type === 'relation' ? collections.get(c.fields.get(c.seo.author).collection)?.titleField : '']
            : undefined;
      return [
        clean({
          '@context': context,
          '@type': c.seo.schemaType ?? 'Article',
          headline: meta.title,
          description: meta.description,
          image: meta.image,
          url: meta.canonical,
          mainEntityOfPage: meta.canonical,
          inLanguage: lang ?? undefined,
          datePublished: iso(item.publishedAt),
          dateModified: iso(item.modifiedAt),
          author: name ? { '@type': 'Person', name: String(name) } : undefined,
          publisher: org && { ...org, '@context': undefined },
        }),
      ];
    }
    if (at.path !== '/') return [];
    return [
      clean({ '@context': context, '@type': 'WebSite', name: seo.siteName, url: seo.siteUrl, inLanguage: lang ?? undefined }),
      ...(org ? [{ '@context': context, ...org }] : []),
    ];
  }

  /** Metadata for an address, e.g. for a framework's own head component. */
  const metadata = async (url, fallback = {}) => metadataFor(url, fallback, await getContent());
  const scriptTag = (attribs, text) =>
    `<script${Object.entries(attribs)
      .map(([k, v]) => ` ${k}="${escapeHtml(v)}"`)
      .join('')}>${text}</script>`;
  /** The same as ready-to-insert, escaped HTML tags. */
  async function headTags(url, fallback) {
    return metaTags(await metadata(url, fallback))
      .map(([name, attribs, text]) => {
        const pairs = Object.entries(attribs)
          .map(([k, v]) => ` ${k}="${escapeHtml(v)}"`)
          .join('');
        return name === 'title' ? `<title>${escapeHtml(text)}</title>` : name === 'script' ? scriptTag(attribs, text) : `<${name}${pairs}>`;
      })
      .join('\n');
  }

  /** Puts published content and metadata into a page's HTML before it is sent. */
  const VALID_KEY = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
  function pageKeys(html, lang, at) {
    const keys = [...contentKeys(html).filter((k) => VALID_KEY.test(k)), 'seo-default', seoKey(at.path)].filter(Boolean);
    const translated = languages && lang && lang !== languages.default ? keys.map((k) => `${k}@${lang}`) : [];
    const all = [...keys, ...translated];
    return all.length > 400 ? undefined : all; // a page with very many keys: one listing is cheaper
  }

  async function renderPage(html, { url = '/' } = {}) {
    const draft = await previewOk(parseUrl(url).query.get('cms-preview'));
    if (!draft) {
      const moved = await redirectFor(url);
      if (moved) return { html: '', status: moved.status, redirect: moved, preview: false };
    }
    const defaults = pageDefaults(html);
    const { lang, at } = languageOf(url, defaults.lang);
    // Read only what this page shows (and its SEO settings), not every entry on the site.
    const everything = await getContent(pageKeys(html, lang, at), { draft });
    const content = resolveLanguage(languages, everything, lang);
    const meta = await metadataFor(url, defaults, everything, draft);
    const out = await renderHtml(
      html,
      {
        content,
        locale: lang ?? seo?.locale ?? 'en-GB',
        srcset: srcsetFor((await imagesReady)?.widths ?? []),
        richPaths: (name) => richSets.get(name),
        async listItems(node) {
          const a = node.attribs;
          if (!collections.has(a['data-cms-collection'])) return null;
          const where = Object.fromEntries(new URLSearchParams(a['data-cms-where'] ?? ''));
          const options = clean({ sort: a['data-cms-sort'], limit: a['data-cms-limit'], search: a['data-cms-search'] });
          try {
            return (await search(collectionFor(a['data-cms-collection']), { ...options, expand: a['data-cms-expand'], where }, { draft }))
              .items;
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
          return slug ? findBySlug(name, slug, { expand: node.attribs['data-cms-expand'] }, { draft }) : null;
        },
      },
      draft ? { ...meta, referrer: 'no-referrer' } : meta,
    ); // the preview secret is in the address: never send it on
    return { html: out, status: meta.status, preview: draft };
  }

  async function sitemap() {
    if (!seo) throw new Error('Set the seo.siteUrl option to build a sitemap');
    const content = await getContent();
    const pages = new Map(seo.pages.map((p) => [parseUrl(p).path, undefined]));
    for (const key of Object.keys(content)) if (key.startsWith('seo:')) pages.set(pathOfKey(key), undefined);
    const urls = [...pages.keys()]
      .filter((p) => !publishedSeo(content, seoKey(p)).noindex && !matchItem(collections, parseUrl(p)))
      .flatMap((p) => (languages?.all ?? [null]).map((l) => ({ loc: seo.siteUrl + prefixPath(languages, l, p) })));
    for (const c of collections.values()) {
      if (!c.seo) continue;
      for (const row of (await records.list(`items/${c.name}/`, publicAge)).filter(exists)) {
        const live = liveOf(row);
        if (live)
          for (const l of languages?.all ?? [null])
            urls.push({ loc: seo.siteUrl + prefixPath(languages, l, itemUrl(c, row.slug)), lastmod: live.publishAt });
      }
    }
    return sitemapXml(urls);
  }

  /*
   * admins.json lists active admins, so two people cannot demote each other at once.
   * Names are removed before an account changes and added after it.
   */
  const addAdmin = (id) => records.update('admins.json', (list) => [...new Set([...(list ?? []), id])]);
  const removeAdmin = (id) =>
    records.update('admins.json', async (list) => {
      const others = (list ?? []).filter((x) => x !== id);
      const users = await Promise.all(others.map((x) => records.read(userPath(x))));
      if (!users.some((u) => u && u.role === 'admin' && !u.disabled)) throw new HttpError(400, 'You need at least one active admin');
      return others;
    });

  async function createUser(email, password, role = 'editor') {
    if (auth) throw new HttpError(400, 'Users are managed by the host site');
    email = s.checkEmail(email);
    s.checkPassword(password);
    if (!Object.hasOwn(RANK, role)) throw new HttpError(400, 'Unknown role');
    const id = s.sha256(email);
    const user = { id, email, role, disabled: false, epoch: 0, hash: await s.hashPassword(password) };
    if (!(await records.create(userPath(id), user))) throw new HttpError(409, 'That email is already in use');
    if (role === 'admin') await addAdmin(id);
    return id;
  }

  const allUsers = async () => (await records.list('users/')).map(publicUser).sort((a, b) => a.email.localeCompare(b.email));

  let secret;
  async function csrfSecret() {
    if (secret) return secret;
    let found = await storage.get('csrf.key');
    if (!found) {
      await storage.verify();
      await storage.put('csrf.key', s.token(), { onlyIfNew: true }).catch((e) => {
        if (!(e instanceof Conflict)) throw e;
      });
      found = await storage.get('csrf.key');
    }
    return (secret = found.body.toString());
  }

  async function externalSession(req, context) {
    // Headers only, so getUser can never consume an upload or JSON body.
    const u = await auth.getUser(new Request(req.url, { method: req.method, headers: req.headers }), context);
    // Anything unexpected means "not signed in".
    if (!u || !Object.hasOwn(RANK, u.role) || !['string', 'number'].includes(typeof u.id) || u.id === '') return null;
    const id = String(u.id);
    // The session check value changes every day; the previous day's still works, so an open page keeps working.
    const day = Math.floor(Date.now() / 86400000);
    const mac = async (d) =>
      createHmac('sha256', await csrfSecret())
        .update(`${id}:${d}`)
        .digest('base64url');
    const [csrf, csrfPrevious] = [await mac(day), await mac(day - 1)];
    let scope;
    try {
      scope = cleanScope(u.scope, collections);
    } catch {
      scope = { pages: false, collections: [] };
    } // unreadable limits mean no access
    return { id, email: String(u.email || id).slice(0, 200), role: u.role, csrf, csrfPrevious, scope };
  }

  const tokenPath = (hash) => `tokens/${hash}.json`;
  const CAPS = { read: 'editor', editor: 'editor', publisher: 'publisher', admin: 'admin' };

  /** Agent tokens: act as their owner, never above the cap, and stop when the owner changes password or is disabled. */
  async function bearer(token, ip) {
    const hash = s.sha256(token);
    const rec = token.length <= 100 ? await records.read(tokenPath(hash)) : null;
    // A token made for an AI app stops working as soon as its connection is removed.
    const alive = rec && rec.expires > Date.now() && !rec.kind && (!rec.parent || (await records.read(tokenPath(rec.parent))));
    const u = alive ? await records.read(userPath(rec.userId)) : null;
    if (!u || u.disabled || u.epoch !== rec.epoch) {
      await limits.hit(`tokfail:${ip}`, 30);
      return null;
    }
    const role = RANK[u.role] <= RANK[CAPS[rec.cap]] ? u.role : CAPS[rec.cap];
    const csrf = createHmac('sha256', await csrfSecret())
      .update(`token:${hash}`)
      .digest('base64url');
    return {
      id: u.id,
      email: `${u.email} via ${rec.name}`.slice(0, 200),
      role,
      csrf,
      cap: rec.cap,
      tokenId: hash,
      scope: narrow(u.scope, rec.scope),
    };
  }

  async function session(req, ip) {
    const header = req.headers.get('authorization') ?? '';
    if (/^Bearer cmt_/.test(header)) return bearer(header.slice(7), ip);
    const m = (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='));
    if (!m) return null;
    const tokenHash = s.sha256(m.slice(COOKIE.length + 1));
    const found = await records.read(sessionPath(tokenHash));
    if (!found || !(found.expires > Date.now()) || !found.userId) return null; // a half-written session is no session
    const u = await records.read(userPath(found.userId));
    // Raising a user's epoch ends all of their sessions at once.
    return u && !u.disabled && u.epoch === found.epoch
      ? { id: u.id, email: u.email, role: u.role, csrf: found.csrf, tokenHash, totp: !!u.totp, scope: u.scope }
      : null;
  }

  const cookies = (value, age) => {
    const tail = `Path=/; SameSite=Strict; Max-Age=${age}${secureCookies ? '; Secure' : ''}`;
    // The second cookie is only a hint, so visitors never make an auth request.
    return [`${COOKIE}=${value}; HttpOnly; ${tail}`, `contentment_editor=${age ? 1 : ''}; ${tail}`];
  };

  async function readBody(req, max) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req.body ?? []) {
      if ((size += chunk.length) > max) throw new HttpError(413, 'Upload too large');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  async function readJson(req) {
    if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) throw new HttpError(415, 'Expected JSON');
    try {
      const body = JSON.parse(await readBody(req, 1024 * 1024));
      if (body && typeof body === 'object') return body;
    } catch (e) {
      if (e instanceof HttpError) throw e;
    }
    throw new HttpError(400, 'Invalid JSON');
  }

  const json = (data, status = 200, setCookies = []) => {
    const headers = new Headers({ ...BASE_HEADERS, 'content-type': 'application/json' });
    for (const c of setCookies) headers.append('set-cookie', c);
    return new Response(JSON.stringify(data), { status, headers });
  };

  const routes = [];
  /*
   * access is a role (or null for public routes), or { role, tokens, scope, quiet }:
   * - tokens: true lets API tokens use the route. Routes are closed to tokens unless they say so.
   * - scope: { page: i } or { collection: i } names the URL parameter that a scoped person must have access to.
   */
  const route = (method, pattern, access, fn) => {
    const { role = null, tokens = false, scope, quiet } = access !== null && typeof access === 'object' ? access : { role: access };
    routes.push({ method, pattern, re: new RegExp(`^/api${pattern}$`), role, tokens, scope, quiet, fn });
  };
  // Shorthands for routes that API tokens may use, optionally limited by scope.
  const forTokens = (role, scope) => ({ role, tokens: true, scope });
  const PAGE_SCOPE = { page: 0 },
    COLLECTION_SCOPE = { collection: 0 };
  // Accounts, passwords and sessions exist only with built-in logins.
  const builtIn = (...args) => {
    if (!auth) route(...args);
  };

  // ---- Activity log ------------------------------------------------------------------
  // One small record per change. Only who, what and where are kept: never passwords, tokens or content.
  const auditOn = auditOption !== false;
  const retainMs = (auditOption?.retainDays ?? 365) * 86400000;
  const AUDIT_ID = /^\d{13}-[\w-]{8}$/;
  async function audit(who, ip, action, params = [], extra) {
    if (!auditOn) return;
    try {
      const at = Date.now();
      const id = `${String(at).padStart(13, '0')}-${s.token().slice(0, 8)}`;
      await records.create(`audit/${id}.json`, {
        at,
        by: String(who?.email ?? who ?? 'system').slice(0, 200),
        role: who?.role,
        action: action.replace(/\(\[[^)]*\)\+?|\([^)]*\)/g, ':id'),
        target: params.map((p) => String(p).slice(0, 80)).join(' / ') || undefined,
        ip: auditOption?.ip === false ? undefined : ip,
        ...extra,
      });
      if (Math.random() < 0.02) await pruneAudit();
    } catch (e) {
      console.error('[contentment] could not write the activity log:', e.message);
    }
  }
  async function pruneAudit() {
    const cutoff = String(Date.now() - retainMs).padStart(13, '0');
    const old = (await storage.list('audit/'))
      .map((x) => x.key)
      .filter((k) => k.slice(6, 19) < cutoff)
      .slice(0, 200);
    for (const k of old) await records.remove(k);
  }

  // ---- Export and import ------------------------------------------------------------
  const bundleDeps = () => ({
    collections: new Set(collections.keys()),
    storageKeyOk: validKey,
    sniff: s.sniff,
    sha256: s.sha256,
    checkKey: s.checkKey,
    checkEmail: s.checkEmail,
    roles: Object.keys(RANK),
    entryPath,
    // Every stored value goes through the same cleaning as the API: rich text sanitised, links and pictures checked.
    cleanEntry: (row) => cleanVersions(row, (v) => s.cleanValue(row.type, v, richOpts)),
    cleanItem: (name, row) => cleanVersions(row, (v) => cleanItem(collectionFor(name), v, richOpts)),
  });
  const cleanVersions = (row, clean) => ({
    ...row,
    ...(row.draft !== undefined && row.draft !== null && { draft: clean(row.draft) }),
    releases: (Array.isArray(row.releases) ? row.releases : []).map((v) => ({ ...v, value: clean(v.value) })),
  });
  /** Lines of an export (async iterable of strings without line ends). users: false leaves out accounts and tokens. */
  const exportBundle = ({ users = true } = {}) =>
    exportLines({ storage, collections: [...collections.keys()], users, version: VERSION, sha256: s.sha256 });

  /**
   * Restores an export. openLines() must give the lines afresh each time it is called: the file is checked completely
   * (every line and the checksum) first, and only then written. By default the store must be empty; force merges over it.
   */
  async function importBundle(openLines, { force = false } = {}) {
    const run = async (write) => {
      const state = { n: 0, count: 0, hash: createHash('sha256'), users: false };
      const items = [];
      for await (const text of openLines()) {
        if (!text.trim()) continue;
        state.n++;
        let o;
        try {
          o = JSON.parse(text);
        } catch {
          throw new Error(`Line ${state.n}: not valid JSON`);
        }
        const out = checkLine(o, bundleDeps(), state);
        if (!o.end) state.hash.update(text + '\n');
        if (write && out) {
          await storage.put(out.key, out.body, { type: out.type });
          if (/^items\//.test(out.key) && o.json && !o.json.deleted) items.push([out.key.split('/')[1], o.json]);
        }
      }
      if (!state.ended) throw new Error('The file ends early: it has no end line, so it is incomplete');
      return { state, items };
    };
    await storage.verify();
    const { state } = await run(false);
    if (!force) {
      const used = [
        await storage.list('entries/'),
        await storage.list('users/'),
        ...(await Promise.all([...collections.keys()].map((c) => storage.list(`items/${c}/`)))),
      ];
      if (used.some((l) => l.length))
        throw new Error('This site already has content. Import into an empty store, or use force to merge over it.');
    }
    const { items } = await run(true);
    for (const [name, row] of items)
      await storage.put(`slugs/${name}/${s.sha256(row.slug)}.json`, JSON.stringify({ id: row.id }), { type: 'application/json' });
    await reindexAll();
    await audit('system', undefined, 'IMPORT', [`${state.count} records`]);
    return { records: state.count };
  }

  route('GET', '/export', 'admin', async ({ url, user, ip }) => {
    await audit(user, ip, 'GET /export');
    const it = exportBundle({ users: url.searchParams.get('users') !== '0' })[Symbol.asyncIterator]();
    const enc = new TextEncoder();
    const body = new ReadableStream({
      async pull(c) {
        const { value, done } = await it.next();
        if (done) c.close();
        else c.enqueue(enc.encode(value + '\n'));
      },
      cancel() {
        return it.return?.();
      },
    });
    return new Response(body, {
      headers: {
        ...BASE_HEADERS,
        'content-type': 'application/x-ndjson',
        'cache-control': 'no-store',
        'content-disposition': `attachment; filename="contentment-export-${new Date().toISOString().slice(0, 10)}.ndjson"`,
      },
    });
  });

  // ---- Single sign-on ------------------------------------------------------------------
  const SSO_COOKIE = secureCookies ? '__Host-contentment-sso' : 'contentment-sso';
  const ssoCookie = (value, age) =>
    `${SSO_COOKIE}=${value}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${age}${secureCookies ? '; Secure' : ''}`; // Lax: the return trip is a cross-site link
  const ssoRedirect = (location, cookies = []) => {
    const headers = new Headers({ ...BASE_HEADERS, location, 'cache-control': 'no-store' });
    for (const c of cookies) headers.append('set-cookie', c);
    return new Response(null, { status: 302, headers });
  };
  /** Proof that the first sign-in step passed, for the two-step code to follow (5 minutes). */
  async function twoStepTicket(u) {
    const expires = Date.now() + 5 * 60 * 1000;
    return `${u.id}.${u.epoch}.${expires}.${await sign(`2fa:${u.id}:${u.epoch}:${expires}`)}`;
  }
  const ssoFail = (why) => ssoRedirect(`${base}/admin#sso-error=${why}`, [ssoCookie('', 0)]);
  if (ssoConfig) {
    const redirectUri = `${origin.replace(/\/+$/, '')}${base}/api/sso/callback`;
    route('GET', '/sso/start', null, async ({ ip }) => {
      await limits.hit(`sso:${ip}`, 30);
      const state = s.token(),
        nonce = s.token(),
        verifier = s.token() + s.token();
      await records.create(`sso/${s.sha256(state)}.json`, { nonce, verifier, expires: Date.now() + 10 * 60000 });
      const url = await sso.authorizeUrl({ redirectUri, state, nonce, challenge: sso.pkce(verifier) });
      return ssoRedirect(url, [ssoCookie(state, 600)]);
    });
    route('GET', '/sso/callback', null, async ({ req, url, ip }) => {
      await limits.hit(`sso:${ip}`, 30);
      const state = url.searchParams.get('state') ?? '';
      const mine = (req.headers.get('cookie') ?? '')
        .split(/;\s*/)
        .find((c) => c.startsWith(SSO_COOKIE + '='))
        ?.slice(SSO_COOKIE.length + 1);
      // The state must be the one this browser was given, and works once.
      if (!state || state.length > 100 || mine !== state) return ssoFail('state');
      const path = `sso/${s.sha256(state)}.json`;
      const record = await records.read(path);
      if (!record) return ssoFail('state');
      await records.remove(path);
      if (record.expires < Date.now()) return ssoFail('expired');
      const code = url.searchParams.get('code');
      if (url.searchParams.get('error') || !code || code.length > 2000) return ssoFail('denied');
      let claims;
      try {
        claims = await sso.claims({ code, redirectUri, verifier: record.verifier, nonce: record.nonce });
      } catch (e) {
        console.error('[contentment] single sign-on failed:', e.message);
        return ssoFail('failed');
      }
      let email;
      try {
        email = s.checkEmail(String(claims.email ?? ''));
      } catch {
        return ssoFail('email');
      }
      if (claims.email_verified !== true && !ssoConfig.trustEmail) return ssoFail('unverified');
      // The provider's own id for this person. Emails can be reused or claimed; issuer + subject cannot.
      if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) return ssoFail('failed');
      const identity = `${claims.iss} ${claims.sub}`;
      const id = s.sha256(email);
      let u = await records.read(userPath(id));
      if (u?.disabled) return ssoFail('disabled');
      if (!u) {
        const domain = email.split('@')[1];
        const allowed = ssoConfig.allowedEmails?.includes(email) || ssoConfig.allowedDomains?.includes(domain);
        // Without a list, only people who already have an account can come in.
        if (!ssoConfig.defaultRole || !allowed) return ssoFail('no-account');
        u = {
          id,
          email,
          role: ssoConfig.defaultRole,
          disabled: false,
          epoch: 0,
          hash: await s.hashPassword(s.token()),
          sso: true,
          ssoIdentity: identity,
        };
        if (!(await records.create(userPath(id), u))) u = await records.read(userPath(id));
        await audit(email, ip, 'SSO account created', [ssoConfig.defaultRole]);
      }
      // The first single sign-on ties the account to that provider identity; after that, only it can come in this way.
      if (!u.ssoIdentity) u = await records.update(userPath(id), (row) => ({ ...row, ssoIdentity: row.ssoIdentity ?? identity }));
      if (u.ssoIdentity !== identity) {
        await audit(email, ip, 'SSO refused: a different provider identity', []);
        return ssoFail('mismatch');
      }
      // Someone who turned on two-step sign-in still has to give a code.
      if (u.totp) return ssoRedirect(`${base}/admin#sso-2fa=${await twoStepTicket(u)}`, [ssoCookie('', 0)]);
      const started = await startSession(u, ip);
      return ssoRedirect(`${base}/admin`, [...started.headers.getSetCookie(), ssoCookie('', 0)]);
    });
  }

  // ---- Redirects -----------------------------------------------------------------
  const REDIRECT_FROM = /^\/[a-zA-Z0-9._~/-]*$/;
  const redirectPath = (path) => `redirects/${s.sha256(path)}.json`;
  const MAX_REDIRECTS = 2000;

  /** { to, status } if this address has been moved, else null. */
  async function redirectFor(url) {
    const { path } = parseUrl(url);
    if (path === '/' || path.startsWith(`${base}/`) || path === base) return null;
    const row = await records.read(redirectPath(path), publicAge);
    return exists(row) ? { to: row.to, status: row.status } : null;
  }

  const cleanRedirect = async ({ from, to, status = 301 }) => {
    if (typeof from !== 'string' || typeof to !== 'string') throw new HttpError(400, 'Give an old and a new address');
    const old = parseUrl(from).path;
    if (!REDIRECT_FROM.test(from.split(/[?#]/)[0]) || old === '/' || old.length > 300)
      throw new HttpError(400, 'The old address must be a path such as /old-page');
    if (old === base || old.startsWith(`${base}/`)) throw new HttpError(400, `Addresses under ${base} cannot be redirected`);
    if (![301, 302, 307, 308].includes(status)) throw new HttpError(400, 'Status must be 301, 302, 307 or 308');
    let target;
    if (to.startsWith('/') && !to.startsWith('//')) {
      const u = parseUrl(to);
      if (!REDIRECT_FROM.test(to.split(/[?#]/)[0]) || to.length > 600) throw new HttpError(400, 'The new address is not valid');
      if (u.path === old) throw new HttpError(400, 'An address cannot redirect to itself');
      target = to.split('#')[0];
      // Follow the chain: it must end, and must not come back here.
      let at = u.path;
      for (let hop = 0; hop < 6; hop++) {
        const next = await records.read(redirectPath(at));
        if (!exists(next)) break;
        if (!next.to.startsWith('/')) break;
        at = parseUrl(next.to).path;
        if (at === old) throw new HttpError(400, 'That would make a loop of redirects');
        if (hop === 5) throw new HttpError(400, 'Too many redirects in a row');
      }
    } else {
      try {
        target = s.safeUrl(to);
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
    return json({ id: s.sha256(r.from), ...r }, 201);
  });
  route('DELETE', '/redirects/([a-f0-9]{64})', forTokens('publisher'), async ({ params: [id] }) => {
    if (!exists(await records.read(`redirects/${id}.json`))) throw new HttpError(404, 'No such redirect');
    await records.remove(`redirects/${id}.json`);
    return json({ ok: true });
  });

  route('GET', '/reviews', forTokens('publisher'), async ({ user }) => {
    const mine = user.role === 'admin';
    const out = [];
    for (const r of (await records.list('entries/')).filter(exists)) {
      if (r.review?.state === 'requested' && (mine || allowsPage(user.scope, r.key)))
        out.push({ kind: 'page', key: r.key, title: r.key, ...r.review, stale: r.review.rev !== r.rev });
    }
    for (const c of collections.values()) {
      if (!mine && !allowsCollection(user.scope, c.name)) continue;
      for (const r of (await records.list(`items/${c.name}/`)).filter(exists)) {
        if (r.review?.state === 'requested')
          out.push({
            kind: 'item',
            collection: c.name,
            id: r.id,
            title: String(r.draft[c.titleField] ?? r.slug),
            ...r.review,
            stale: r.review.rev !== r.rev,
          });
      }
    }
    return json(out.sort((a, b) => b.at - a.at));
  });
  route('GET', '/audit', forTokens('admin'), async ({ url }) => {
    const before = url.searchParams.get('before');
    if (before !== null && !AUDIT_ID.test(before)) throw new HttpError(400, 'Bad page marker');
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 50));
    const keys = (await storage.list('audit/'))
      .map((x) => x.key)
      .sort()
      .reverse()
      .filter((k) => !before || k.slice(6, -5) < before);
    const page = keys.slice(0, limit);
    const rows = (await Promise.all(page.map((k) => records.read(k)))).filter(Boolean);
    return json({ events: rows, next: keys.length > limit ? page.at(-1).slice(6, -5) : null });
  });
  route('GET', '/content', null, async ({ url }) => {
    const keys = url.searchParams.get('keys')?.split(',').filter(Boolean);
    if (keys?.length > 50) throw new HttpError(400, 'Ask for at most 50 keys');
    return json(await getContent(keys, { draft: await previewOk(url.searchParams.get('preview')) }));
  });
  route('POST', '/previews', forTokens('editor'), async ({ req, user }) => {
    // A preview link shows every draft on the site, so people limited to some content cannot make one.
    if (user.scope && user.role !== 'admin')
      throw new HttpError(403, 'Your access is limited to some content, so you cannot create preview links');
    const { hours = 24 } = await readJson(req);
    if (!Number.isInteger(hours) || hours < 1 || hours > 168) throw new HttpError(400, 'Choose 1 to 168 hours');
    const token = s.token();
    const expires = Date.now() + hours * 3600000;
    await records.create(previewPath(token), { expires, by: user.email });
    return json({ token, expires }, 201);
  });
  route('DELETE', '/previews', forTokens('publisher'), async () => {
    for (const { key } of await storage.list('previews/')) await records.remove(key);
    return json({ ok: true });
  });
  route('GET', '/me', null, ({ user }) =>
    json({
      user: user && { id: user.id, email: user.email, role: user.role, scope: user.role === 'admin' ? undefined : user.scope },
      csrf: user?.csrf,
      cap: user?.cap,
      totp: user?.totp,
      sso: ssoConfig && { label: ssoConfig.label },
      embeds: !!richText?.embeds,
      direct: !!storage.presign,
      canReset: !!mail,
      external: !!auth,
      loginUrl: auth?.loginUrl,
      logoutUrl: auth?.logoutUrl,
    }),
  );

  const startSession = async (u, ip) => {
    await audit(u, ip, 'LOGIN');
    const t = s.token();
    await records.create(sessionPath(s.sha256(t)), { userId: u.id, epoch: u.epoch, csrf: s.token(), expires: Date.now() + SESSION_MS });
    await sweepSessions();
    return json({ ok: true }, 200, cookies(t, SESSION_MS / 1000));
  };
  const sign = async (text) =>
    createHmac('sha256', await csrfSecret())
      .update(text)
      .digest('base64url');

  builtIn('POST', '/login', null, async ({ req, ip }) => {
    const body = await readJson(req);
    const email = String(body.email ?? '')
      .trim()
      .toLowerCase()
      .slice(0, 200);
    const password = String(body.password ?? '').slice(0, 200);
    // Counted before the slow hash so parallel guesses cannot slip past.
    await limits.hit(`ip:${ip}`, 50);
    await limits.hit(`pair:${ip}:${email}`, 5);
    await limits.hit(`email:${email}`, 30);
    if (ssoConfig?.onlySso) throw new HttpError(403, 'Sign in with single sign-on');
    const u = await records.read(userPath(s.sha256(email)));
    const ok = await s.verifyPassword(password, u?.hash ?? (await dummyHash));
    if (!ok || !u || u.disabled) throw new HttpError(401, 'Wrong email or password');
    await limits.clear(`pair:${ip}:${email}`);
    // The password was right; a short-lived ticket lets the code step follow without it.
    if (u.totp) return json({ needs2fa: true, ticket: await twoStepTicket(u) });
    return startSession(u, ip);
  });

  builtIn('POST', '/login/2fa', null, async ({ req, ip }) => {
    const { ticket, code } = await readJson(req);
    const [id, epoch, expires, mac] = String(ticket).split('.');
    if (!mac || !(Number(expires) >= Date.now()) || !s.sameSecret(await sign(`2fa:${id}:${epoch}:${expires}`), mac))
      throw new HttpError(401, 'Sign in again');
    await limits.hit(`2fa:${id}`, 5);
    await limits.hit(`2fa-ip:${ip}`, 30);
    const given = String(code ?? '')
      .replace(/[\s-]/g, '')
      .toLowerCase()
      .slice(0, 40);
    const u = await records.update(userPath(id), (row) => {
      if (!row?.totp || row.disabled || String(row.epoch) !== epoch) throw new HttpError(401, 'Sign in again');
      const step = totp.verify(row.totp.secret, given);
      // A step can be used once, so a code seen by someone else cannot be replayed.
      if (step !== null && step > row.totp.last) return { ...row, totp: { ...row.totp, last: step } };
      const hash = s.sha256(given);
      if (row.totp.recovery.includes(hash)) return { ...row, totp: { ...row.totp, recovery: row.totp.recovery.filter((h) => h !== hash) } };
      throw new HttpError(401, 'That code is not right');
    });
    await limits.clear(`2fa:${id}`);
    return startSession(u, ip);
  });

  // Two-factor setup: a pending secret is confirmed with one working code.
  builtIn('POST', '/2fa/setup', 'editor', async ({ user }) => {
    const secret = totp.newSecret();
    await records.update(userPath(user.id), (row) => {
      if (row.totp) throw new HttpError(400, 'Two-factor login is already on');
      return { ...row, pending: { secret, expires: Date.now() + 15 * 60 * 1000 } };
    });
    const uri = totp.otpauth(secret, user.email, 'Contentment');
    const qr = qrcode(0, 'M');
    qr.addData(uri);
    qr.make();
    return json({ secret, uri, qr: qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) });
  });
  builtIn('POST', '/2fa/enable', 'editor', async ({ req, user }) => {
    const { code } = await readJson(req);
    await limits.hit(`2fa-setup:${user.id}`, 10);
    const recovery = Array.from({ length: 10 }, () => randomBytes(5).toString('hex'));
    await records.update(userPath(user.id), (row) => {
      const step = row.pending && row.pending.expires > Date.now() ? totp.verify(row.pending.secret, code) : null;
      if (step === null) throw new HttpError(400, 'That code is not right, or setup timed out. Start again.');
      const { pending, ...rest } = row;
      return { ...rest, totp: { secret: pending.secret, last: step, recovery: recovery.map(s.sha256) } };
    });
    return json({ recovery: recovery.map((r) => `${r.slice(0, 5)}-${r.slice(5)}`) });
  });
  builtIn('POST', '/2fa/disable', 'editor', async ({ req, user }) => {
    const { password, code } = await readJson(req);
    await limits.hit(`2fa-off:${user.id}`, 5);
    const row = await records.read(userPath(user.id));
    if (!(await s.verifyPassword(String(password), row.hash))) throw new HttpError(403, 'Password is wrong');
    const given = String(code ?? '')
      .replace(/[\s-]/g, '')
      .toLowerCase();
    if (!row.totp || (totp.verify(row.totp.secret, given) === null && !row.totp.recovery.includes(s.sha256(given))))
      throw new HttpError(403, 'That code is not right');
    await records.update(userPath(user.id), ({ totp: _, ...rest }) => rest);
    return json({ ok: true });
  });

  // Password reset by email. The answer is identical whether or not the address has an account.
  const RESET_MS = 60 * 60 * 1000;
  if (mail) {
    builtIn('POST', '/password/forgot', null, async ({ req, ip }) => {
      const email = String((await readJson(req)).email ?? '')
        .trim()
        .toLowerCase()
        .slice(0, 200);
      await limits.hit(`forgot-ip:${ip}`, 10);
      await limits.hit(`forgot:${email}`, 3);
      const u = await records.read(userPath(s.sha256(email)));
      if (u && !u.disabled) {
        const token = s.token();
        await records.create(`resets/${s.sha256(token)}.json`, { userId: u.id, epoch: u.epoch, expires: Date.now() + RESET_MS });
        const link = `${origin}${base}/admin#reset=${token}`;
        Promise.resolve(
          mail.send({
            to: u.email,
            subject: 'Reset your password',
            text: `Someone asked to reset the password for ${u.email}.\n\nOpen this link within an hour to choose a new one:\n${link}\n\nIf this was not you, ignore this email.`,
          }),
        ).catch((e) => console.error('[contentment] could not send mail:', e.message));
      }
      return json({ ok: true });
    });
  }
  builtIn('POST', '/password/reset', null, async ({ req, ip }) => {
    const { token, password } = await readJson(req);
    await limits.hit(`reset-ip:${ip}`, 20);
    s.checkPassword(password);
    const path = `resets/${s.sha256(String(token))}.json`;
    const rec = await records.read(path);
    if (!rec || rec.expires < Date.now()) throw new HttpError(400, 'This link has expired. Ask for a new one.');
    const hash = await s.hashPassword(password);
    // Delete first, so a link works once even if two requests race.
    await records.remove(path);
    await records.update(userPath(rec.userId), (row) => {
      if (row.epoch !== rec.epoch) throw new HttpError(400, 'This link has expired. Ask for a new one.');
      return { ...row, hash, epoch: row.epoch + 1 };
    });
    // Proving control of the mailbox ends a lockout that someone else's guessing caused.
    await limits.clear(`email:${(await records.read(userPath(rec.userId)))?.email}`);
    return json({ ok: true });
  });

  let swept = 0;
  async function sweepSessions() {
    if (Date.now() - swept < 60 * 60 * 1000) return;
    swept = Date.now();
    const old = (await storage.list('sessions/')).filter((x) => x.modified < Date.now() - SESSION_MS);
    for (const { key } of old) await records.remove(key);
    for (const prefix of ['limits/', 'resets/']) {
      for (const { key, modified } of await storage.list(prefix)) if (modified < Date.now() - 2 * RESET_MS) await records.remove(key);
    }
    // Expired tokens (OAuth refreshes make a new access token every hour), tokens whose connection was removed,
    // and sign-in attempts through single sign-on that were never finished.
    const tokens = await records.list('tokens/');
    const alive = new Set(tokens.filter((t) => t.expires > Date.now()).map((t) => t.id));
    for (const t of tokens) if (!alive.has(t.id) || (t.parent && !alive.has(t.parent))) await records.remove(tokenPath(t.id));
    for (const { key } of await storage.list('sso/')) {
      const attempt = await records.read(key);
      if (!(attempt?.expires > Date.now())) await records.remove(key);
    }
    // Preview links last up to a week: remove them by their own expiry, not by age.
    for (const { key } of await storage.list('previews/')) {
      const preview = await records.read(key);
      if (!(preview?.expires > Date.now())) await records.remove(key);
    }
  }

  builtIn('POST', '/logout', 'editor', async ({ user }) => {
    await records.remove(sessionPath(user.tokenHash));
    return json({ ok: true }, 200, cookies('', 0));
  });

  builtIn('POST', '/password', 'editor', async ({ req, user }) => {
    const { current, next } = await readJson(req);
    await limits.hit(`pw:${user.id}`, 5);
    if (!(await s.verifyPassword(String(current), (await records.read(userPath(user.id))).hash)))
      throw new HttpError(403, 'Current password is wrong');
    s.checkPassword(next);
    const hash = await s.hashPassword(next);
    const u = await records.update(userPath(user.id), (row) => ({ ...row, hash, epoch: row.epoch + 1 }));
    await records.update(sessionPath(user.tokenHash), (row) => row && { ...row, epoch: u.epoch }); // signed out meanwhile: leave it gone
    return json({ ok: true });
  });

  /** Removes a token and, for an AI app connection, every access token issued under it. */
  async function removeToken(id) {
    await records.remove(tokenPath(id));
    for (const t of await records.list('tokens/')) if (t.parent === id) await records.remove(tokenPath(t.id));
  }

  builtIn('GET', '/tokens', 'editor', async ({ user }) =>
    json(
      (await records.list('tokens/'))
        .filter((t) => t.userId === user.id && !t.parent && !t.kind)
        .map(({ id, name, cap, created, expires }) => ({ id, name, cap, created, expires }))
        .sort((a, b) => b.created - a.created),
    ),
  );
  builtIn('POST', '/tokens', 'editor', async ({ req, user }) => {
    const { name, cap, days = 90, scope } = await readJson(req);
    const tokenScope = scopeOf(scope);
    if (typeof name !== 'string' || !name.trim() || name.length > 60)
      throw new HttpError(400, 'Give the token a name (up to 60 characters)');
    if (!Object.hasOwn(CAPS, cap)) throw new HttpError(400, 'Access must be read, editor, publisher or admin');
    if (RANK[user.role] < RANK[CAPS[cap]]) throw new HttpError(403, `Your role (${user.role}) cannot make a ${cap} token`);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new HttpError(400, 'Expiry must be 1 to 365 days');
    const token = `cmt_${s.token()}`;
    const id = s.sha256(token);
    const u = await records.read(userPath(user.id));
    const created = Date.now();
    await records.create(tokenPath(id), {
      id,
      userId: user.id,
      epoch: u.epoch,
      name: name.trim(),
      cap,
      created,
      expires: created + days * 86400000,
      scope: tokenScope,
    });
    return json({ token, id, name: name.trim(), cap, scope: tokenScope, expires: created + days * 86400000 }, 201);
  });
  builtIn('DELETE', '/tokens/([a-f0-9]{64})', 'editor', async ({ user, params: [id] }) => {
    const rec = await records.read(tokenPath(id));
    if (!rec || (rec.userId !== user.id && user.role !== 'admin')) throw new HttpError(404, 'No such token');
    await removeToken(id);
    return json({ ok: true });
  });

  route('GET', '/entries', forTokens('editor'), async ({ url, user }) => {
    const keys = url.searchParams.get('keys')?.split(',').filter(Boolean).slice(0, 50);
    const rows = keys ? await Promise.all(keys.map((k) => records.read(entryPath(s.checkKey(k))))) : await records.list('entries/');
    return json(
      rows
        .filter(exists)
        .map(describe)
        .filter((e) => user.role === 'admin' || allowsPage(user.scope, e.key))
        .sort((a, b) => a.key.localeCompare(b.key)),
    );
  });

  const change = async (key, fn) => records.update(entryPath(s.checkKey(key)), fn);

  route('PUT', '/entries/([^/]+)', forTokens('editor', PAGE_SCOPE), async ({ req, user, params: [key] }) => {
    const { type, value, rev } = await readJson(req);
    return json(
      describe(
        await change(key, (row) => {
          if (exists(row)) checkRev(row, rev);
          else if (rev !== 0) throw new HttpError(409, 'This content no longer exists');
          const t = exists(row) ? row.type : type;
          const [base, lang] = key.split('@');
          if (lang !== undefined && !languages?.others.includes(lang)) throw new HttpError(400, 'That language is not set up');
          if ((t === 'seo') !== (base === 'seo-default' || base.startsWith('seo:')))
            throw new HttpError(400, 'Keys starting "seo" are for SEO settings');
          const clean = s.cleanValue(t, value, richOpts);
          // A discarded item keeps counting, so an old revision number can never match again.
          return setDraft(exists(row) ? row : { key, type: t, rev: row?.rev ?? 0, releases: [] }, clean, user);
        }),
      ),
    );
  });

  /*
   * Publishing, history and discard work the same for page content and collection items.
   * resolve() says where a document lives and what is particular to it.
   */
  function documentRoutes(pattern, params, scope, resolve) {
    const on = (method, suffix, role, fn) =>
      route(method, pattern + suffix, forTokens(role, scope), (ctx) =>
        fn(ctx, resolve(...ctx.params.slice(0, params)), ...ctx.params.slice(params)),
      );
    const change = (doc, fn) => records.update(doc.path, fn);

    on('POST', '/publish', 'publisher', async ({ req, user }, doc) => {
      const { rev, at } = await readJson(req);
      const row = await change(doc, async (row) => {
        mustExist(row);
        checkRev(row, rev);
        await doc.publishable?.(row.draft);
        const now = Date.now();
        if (at !== undefined && (!Number.isSafeInteger(at) || at <= now)) throw new HttpError(400, 'Scheduled time must be in the future');
        row.firstPublished ??= at ?? now;
        if (at === undefined) delete row.review; // approved by publishing
        row.releases.push({ id: versionId(at ?? now), value: row.draft, publishAt: at ?? now, by: user.email });
        // The document keeps what is live or scheduled; replaced versions become history files.
        const [live, ...replaced] = row.releases.filter((v) => v.publishAt <= now).sort(newestFirst);
        for (const v of replaced) await records.create(`${doc.history}${v.id}.json`, v);
        row.releases = [...row.releases.filter((v) => v.publishAt > now), ...(live ? [live] : [])];
        return row;
      });
      await prune(doc);
      await doc.changed?.();
      if (at === undefined) await hooks.emit({ event: 'published', ...doc.identify(row), by: user.email });
      return json(describe(row));
    });

    on('POST', '/discard', 'editor', async ({ req, user }, doc) => {
      const { rev } = await readJson(req);
      const row = await change(doc, (row) => {
        mustExist(row);
        checkRev(row, rev);
        const live = liveOf(row);
        if (live) return setDraft(row, live.value, user);
        if (row.releases.length) throw new HttpError(400, 'Cancel the scheduled publish first');
        if (!doc.discardRemoves) throw new HttpError(400, 'There is no published version to go back to');
        return { key: row.key, deleted: true, rev: row.rev };
      });
      return json(row.deleted ? { removed: true } : describe(row));
    });

    // Asking a publisher to look at a draft. Editors cannot publish, so this is how their work goes live.
    const note = (text) => {
      if (text !== undefined && (typeof text !== 'string' || text.length > 1000))
        throw new HttpError(400, 'A note can be up to 1000 characters');
      return (text ?? '').trim();
    };
    on('POST', '/review', 'editor', async ({ req, user }, doc) => {
      const { rev, note: text } = await readJson(req);
      const row = await change(doc, (row) => {
        mustExist(row);
        checkRev(row, rev);
        return { ...row, review: { state: 'requested', by: user.email, at: Date.now(), rev: row.rev, note: note(text) } };
      });
      await hooks.emit({ event: 'review_requested', ...doc.identify(row), by: user.email });
      return json(describe(row));
    });
    on('POST', '/review/decline', 'publisher', async ({ req, user }, doc) => {
      const { note: text } = await readJson(req);
      const row = await change(doc, (row) => {
        mustExist(row);
        if (row.review?.state !== 'requested') throw new HttpError(400, 'Nobody has asked for a review');
        return { ...row, review: { ...row.review, state: 'changes', decidedBy: user.email, decidedAt: Date.now(), response: note(text) } };
      });
      await hooks.emit({ event: 'changes_requested', ...doc.identify(row), by: user.email });
      return json(describe(row));
    });
    on('POST', '/comments', 'editor', async ({ req, user }, doc) => {
      const { text } = await readJson(req);
      if (typeof text !== 'string' || !text.trim() || text.length > 2000) throw new HttpError(400, 'A comment is 1 to 2000 characters');
      const row = await change(doc, (row) => {
        mustExist(row);
        return {
          ...row,
          comments: [...(row.comments ?? []), { id: s.token().slice(0, 12), by: user.email, at: Date.now(), text: text.trim() }].slice(
            -100,
          ),
        };
      });
      return json(describe(row), 201);
    });
    on('DELETE', '/comments/([\\w-]+)', 'editor', async ({ user }, doc, id) => {
      const row = await change(doc, (row) => {
        mustExist(row);
        const mine = (row.comments ?? []).find((c) => c.id === id);
        if (!mine) throw new HttpError(404, 'No such comment');
        if (mine.by !== user.email && user.role !== 'admin') throw new HttpError(403, 'Only the author or an admin can remove a comment');
        return { ...row, comments: row.comments.filter((c) => c.id !== id) };
      });
      return json(describe(row));
    });

    on('GET', '/versions', 'editor', async (ctx, doc) => {
      const row = mustExist(await records.read(doc.path));
      const liveId = liveOf(row)?.id;
      const all = new Map([...(await records.list(doc.history)), ...row.releases].map((v) => [v.id, v]));
      return json(
        [...all.values()]
          .sort(newestFirst)
          .slice(0, MAX_VERSIONS)
          .map((v) => ({
            id: v.id,
            value: v.value,
            at: v.publishAt,
            by: v.by,
            state: v.publishAt > Date.now() ? 'scheduled' : v.id === liveId ? 'live' : 'old',
          })),
      );
    });

    on('POST', '/restore', 'editor', async ({ req, user }, doc) => {
      const { rev, versionId: wanted } = await readJson(req);
      if (typeof wanted !== 'string' || !/^[\w-]{1,40}$/.test(wanted)) throw new HttpError(404, 'No such version');
      return json(
        describe(
          await change(doc, async (row) => {
            mustExist(row);
            checkRev(row, rev);
            const v = row.releases.find((x) => x.id === wanted) ?? (await records.read(`${doc.history}${wanted}.json`));
            if (!v) throw new HttpError(404, 'No such version');
            // Fields may have been added or removed since that version.
            return setDraft(row, doc.restore(v.value, row), user);
          }),
        ),
      );
    });

    on('DELETE', '/scheduled/([\\w-]+)', 'publisher', async (ctx, doc, id) => {
      await change(doc, (row) => {
        mustExist(row);
        const i = row.releases.findIndex((v) => v.id === id && v.publishAt > Date.now());
        if (i < 0) throw new HttpError(404, 'No such scheduled version');
        row.releases.splice(i, 1);
        return row;
      });
      await doc.changed?.();
      return json({ ok: true });
    });
  }

  async function prune(doc) {
    const past = (await storage.list(doc.history))
      .map((x) => x.key)
      .sort()
      .reverse();
    for (const old of past.slice(MAX_VERSIONS - 1)) await records.remove(old);
  }

  documentRoutes('/entries/([^/]+)', 1, PAGE_SCOPE, (key) => ({
    path: entryPath(s.checkKey(key)),
    history: historyPrefix(key),
    discardRemoves: true,
    identify: () => ({ kind: 'page', key }),
    // Old versions are cleaned again on the way back, as the rules may have changed (or the file was imported).
    restore: (value, row) => s.cleanValue(row.type, value, richOpts),
  }));

  const itemDoc = (name, id) => {
    const c = collectionFor(name);
    const path = itemPath(c.name, id);
    return {
      c,
      path,
      history: `history/${s.sha256(path)}/`,
      publishable: async (value) => {
        const clean = cleanItem(c, value, richOpts);
        checkRequired(c, clean);
        for (const { field, id } of relationIds(c, clean)) {
          if (!exists(await records.read(itemPath(field.collection, id))))
            throw new HttpError(400, `${field.label} points to something that no longer exists`);
        }
      },
      restore: (value) => cleanItem(c, value, richOpts),
      changed: () => reindex(c, path),
      identify: (row) => ({ kind: 'item', collection: c.name, id, slug: row.slug, url: c.seo ? itemUrl(c, row.slug) : undefined }),
    };
  };
  const ITEMS = '/collections/([a-z][a-z0-9_-]*)/items';
  // Which item fields are rich text, per collection. The page script reads this header so only those become HTML.
  const richSets = new Map([...collections.keys()].map((name) => [name, new Set(richPaths(collections, name))]));
  const withRich = (response, name) => {
    response.headers.set('x-contentment-rich', [...(richSets.get(name) ?? [])].join(','));
    return response;
  };
  documentRoutes(`${ITEMS}/([\\w-]+)`, 2, COLLECTION_SCOPE, itemDoc);

  route('GET', '/collections', forTokens('editor'), ({ user }) =>
    json(
      [...collections.values()]
        .filter((c) => user.role === 'admin' || allowsCollection(user.scope, c.name))
        .map((c) => ({
          name: c.name,
          label: c.label,
          titleField: c.titleField,
          fields: fieldsOut(c.fields),
          url: c.seo?.url ?? c.previewUrl,
        })),
    ),
  );
  // Id and title of every item, for relation pickers.
  route('GET', '/collections/([a-z][a-z0-9_-]*)/options', forTokens('editor', COLLECTION_SCOPE), async ({ params: [name] }) => {
    const c = collectionFor(name);
    return json(
      (await records.list(`items/${c.name}/`))
        .filter(exists)
        .slice(0, 500)
        .map((r) => ({ id: r.id, title: String(r.draft[c.titleField] ?? '') || r.slug }))
        .sort((a, b) => a.title.localeCompare(b.title)),
    );
  });

  // The dashboard's list: drafts, newest first.
  route('GET', ITEMS, forTokens('editor', COLLECTION_SCOPE), async ({ url, params: [name] }) => {
    const c = collectionFor(name);
    const term = (url.searchParams.get('search') ?? '').toLowerCase();
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    if (!term) {
      // No search: order by last change using the listing alone and read only the rows on this page.
      const names = (await records.keys(`items/${c.name}/`)).slice().sort((a, b) => b.modified - a.modified || (a.key < b.key ? 1 : -1));
      const page = (await Promise.all(names.slice(offset, offset + PAGE).map(({ key }) => records.read(key)))).filter(exists);
      return json({ total: names.length, items: page.map(describe) });
    }
    const rows = (await records.list(`items/${c.name}/`))
      .filter(exists)
      .filter((r) => `${r.slug} ${JSON.stringify(r.draft)}`.toLowerCase().includes(term))
      .sort((a, b) => b.createdAt - a.createdAt);
    return json({ total: rows.length, items: rows.slice(offset, offset + PAGE).map(describe) });
  });

  route('GET', `${ITEMS}/([\\w-]+)`, forTokens('editor', COLLECTION_SCOPE), async ({ params: [name, id] }) =>
    json(describe(mustExist(await records.read(itemDoc(name, id).path)))),
  );

  async function claimSlug(c, wanted, id) {
    for (let n = 1; n <= 30; n++) {
      const slug = n === 1 ? wanted : `${wanted}-${n}`;
      if (await records.create(`slugs/${c.name}/${s.sha256(slug)}.json`, { id })) return slug;
    }
    const slug = `${wanted}-${randomBytes(4).toString('hex')}`;
    await records.create(`slugs/${c.name}/${s.sha256(slug)}.json`, { id });
    return slug;
  }

  route('POST', ITEMS, forTokens('editor', COLLECTION_SCOPE), async ({ req, user, params: [name] }) => {
    const c = collectionFor(name);
    const { value, slug: wanted } = await readJson(req);
    const clean = cleanItem(c, value, richOpts);
    const id = randomBytes(12).toString('hex');
    // The slug is fixed for good, so links to the item keep working.
    const slug = await claimSlug(c, slugify(wanted || clean[c.titleField]), id);
    const row = setDraft({ id, slug, createdAt: Date.now(), rev: 0, releases: [] }, clean, user);
    await records.create(itemPath(c.name, id), row);
    await reindex(c, itemPath(c.name, id));
    return json(describe(row), 201);
  });

  route('PUT', `${ITEMS}/([\\w-]+)`, forTokens('editor', COLLECTION_SCOPE), async ({ req, user, params: [name, id] }) => {
    const doc = itemDoc(name, id);
    const { value, rev } = await readJson(req);
    return json(
      describe(
        await records.update(doc.path, (row) => {
          mustExist(row);
          checkRev(row, rev);
          return setDraft(row, cleanItem(doc.c, value, richOpts), user);
        }),
      ),
    );
  });

  route('POST', `${ITEMS}/([\\w-]+)/unpublish`, forTokens('publisher', COLLECTION_SCOPE), async ({ req, user, params: [name, id] }) => {
    const doc = itemDoc(name, id);
    const { rev } = await readJson(req);
    const row = await records.update(doc.path, async (row) => {
      mustExist(row);
      checkRev(row, rev);
      for (const v of row.releases.filter((x) => x.publishAt <= Date.now())) await records.create(`${doc.history}${v.id}.json`, v);
      row.releases = [];
      return row;
    });
    await doc.changed();
    await hooks.emit({ event: 'unpublished', ...doc.identify(row), by: user.email });
    return json(describe(row));
  });

  route('DELETE', `${ITEMS}/([\\w-]+)`, forTokens('editor', COLLECTION_SCOPE), async ({ req, user, params: [name, id] }) => {
    const doc = itemDoc(name, id);
    const { rev } = await readJson(req);
    let slug,
      wasLive = false;
    await records.update(doc.path, (row) => {
      mustExist(row);
      checkRev(row, rev);
      wasLive = !!liveOf(row);
      // Editors may delete their drafts; anything visitors have seen or will see needs a publisher.
      if (row.firstPublished && RANK[user.role] < RANK.publisher) throw new HttpError(403, 'Only a publisher can delete this');
      slug = row.slug;
      return { deleted: true, rev: row.rev };
    });
    await doc.changed();
    for (const { key } of await storage.list(doc.history)) await records.remove(key);
    await records.remove(`slugs/${doc.c.name}/${s.sha256(slug)}.json`);
    await records.remove(doc.path);
    if (wasLive) await hooks.emit({ event: 'deleted', ...doc.identify({ slug }), by: user.email });
    return json({ removed: true });
  });

  route('GET', '/public/([a-z][a-z0-9_-]*)', null, async ({ url, params: [name] }) => {
    const options = {};
    const where = [];
    for (const [k, v] of url.searchParams) {
      if (['search', 'sort', 'limit', 'offset', 'expand'].includes(k)) options[k] = v;
      else if (k.startsWith('where.')) where.push([k.slice(6), v]);
    }
    // fromEntries keeps names like "__proto__" as ordinary keys, so they are rejected too.
    options.where = Object.fromEntries(where);
    return withRich(json(await find(name, options, { draft: await previewOk(url.searchParams.get('preview')) })), name);
  });
  route('GET', '/public/([a-z][a-z0-9_-]*)/([a-z0-9-]+)', null, async ({ url, params: [name, slug] }) => {
    const item = await findBySlug(
      name,
      slug,
      { expand: url.searchParams.get('expand') ?? undefined },
      { draft: await previewOk(url.searchParams.get('preview')) },
    );
    if (!item) throw new HttpError(404, 'Not found');
    return withRich(json(item), name);
  });

  const mediaRow = (m) => ({
    id: m.id,
    name: m.name,
    mime: m.mime,
    size: m.size,
    width: m.width,
    height: m.height,
    alt: m.alt,
    url: `${base}/media/${m.file}`,
  });
  route('GET', '/media', forTokens('editor'), async () =>
    json(
      (await records.list('meta/'))
        .filter((m) => !m.pending)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(mediaRow),
    ),
  );

  // ---- Direct uploads: the browser sends the file straight to the bucket (S3 and R2 only) ----------
  const PENDING_MS = 60 * 60 * 1000;
  route('POST', '/media/direct', forTokens('editor'), async ({ req, user }) => {
    if (!storage.presign) throw new HttpError(400, 'Direct uploads need media stored in an S3-compatible bucket');
    const b = await readJson(req);
    const size = Number(b.size);
    if (!Number.isInteger(size) || size < 1 || size > maxUploadBytes)
      throw new HttpError(413, `Files can be at most ${Math.floor(maxUploadBytes / 1048576)} MB`);
    // Forget abandoned attempts, so unfinished uploads do not pile up in the bucket.
    for (const m of (await records.list('meta/')).filter((m) => m.pending && Date.now() - m.createdAt > PENDING_MS)) {
      await storage.delete(`media/${m.id}.upload`).catch(() => {});
      await records.remove(`meta/${m.id}.json`).catch(() => {});
    }
    await storage.verify();
    const id = s.token();
    await records.create(`meta/${id}.json`, {
      id,
      pending: true,
      by: user?.id ?? null,
      size,
      createdAt: Date.now(),
      file: `${id}.upload`,
      mime: 'application/octet-stream',
      name: String(b.name ?? id).slice(0, 200),
      alt: String(b.alt ?? '').slice(0, 500),
    });
    return json(
      {
        id,
        method: 'PUT',
        url: await storage.presign(`media/${id}.upload`, { expires: 600 }),
        headers: { 'content-type': 'application/octet-stream' },
      },
      201,
    );
  });

  route('POST', '/media/direct/([\\w-]+)/finish', forTokens('editor'), async ({ user, params: [id] }) => {
    const pending = await records.read(`meta/${id}.json`);
    if (!pending?.pending || (pending.by ?? null) !== (user?.id ?? null)) throw new HttpError(404, 'No upload is waiting with that id');
    const staged = `media/${id}.upload`;
    const drop = async () => {
      await storage.delete(staged).catch(() => {});
      await records.remove(`meta/${id}.json`).catch(() => {});
    };
    // The signed address cannot limit the size, so the real size is checked here and anything too big is deleted,
    // before it is downloaded: someone could have put gigabytes there.
    const tooBig = (size) => size > maxUploadBytes || size !== pending.size;
    const info = storage.head ? await storage.head(staged) : undefined;
    if (info === null) {
      await records.remove(`meta/${id}.json`);
      throw new HttpError(400, 'The file never arrived. Try again');
    }
    if (info && (!Number.isFinite(info.size) || tooBig(info.size))) {
      await drop();
      throw new HttpError(413, 'The file is not the size that was announced, or is too big');
    }
    const object = await storage.get(staged);
    if (!object) {
      await records.remove(`meta/${id}.json`);
      throw new HttpError(400, 'The file never arrived. Try again');
    }
    if (tooBig(object.body.length)) {
      await drop();
      throw new HttpError(413, 'The file is not the size that was announced, or is too big');
    }
    const kind = s.sniff(object.body);
    if (!kind) {
      await drop();
      throw new HttpError(415, 'Only PNG, JPEG, GIF, WebP and PDF files are allowed');
    }
    const images = await imagesReady;
    let size = {};
    let body = object.body;
    if (images && kind.mime.startsWith('image/')) {
      try {
        ({ buffer: body, ...size } = await images.inspect(object.body, kind.ext));
      } catch (e) {
        await drop();
        throw new HttpError(400, e.message);
      }
    }
    const file = `${id}.${kind.ext}`;
    await storage.put(`media/${file}`, body, { type: kind.mime, onlyIfNew: true });
    await storage.delete(staged).catch(() => {});
    const m = { id, file, mime: kind.mime, size: body.length, ...size, createdAt: Date.now(), name: pending.name, alt: pending.alt };
    await records.update(`meta/${id}.json`, () => m);
    return json(mediaRow(m), 201);
  });

  route('POST', '/media', forTokens('editor'), async ({ req, url }) => {
    const buf = await readBody(req, maxUploadBytes);
    const kind = s.sniff(buf);
    if (!kind) throw new HttpError(415, 'Only PNG, JPEG, GIF, WebP and PDF files are allowed');
    const id = s.token();
    const file = `${id}.${kind.ext}`;
    const images = await imagesReady;
    let size = {};
    let body = buf;
    if (images && kind.mime.startsWith('image/')) {
      try {
        ({ buffer: body, ...size } = await images.inspect(buf, kind.ext));
      } catch (e) {
        throw new HttpError(400, e.message);
      }
    }
    await storage.verify();
    await storage.put(`media/${file}`, body, { type: kind.mime, onlyIfNew: true });
    const m = {
      id,
      file,
      mime: kind.mime,
      size: body.length,
      ...size,
      createdAt: Date.now(),
      name: (url.searchParams.get('name') || file).slice(0, 200),
      alt: (url.searchParams.get('alt') ?? '').slice(0, 500),
    };
    await records.create(`meta/${id}.json`, m);
    return json(mediaRow(m), 201);
  });

  route('DELETE', '/media/([\\w-]+)', forTokens('publisher'), async ({ params: [id] }) => {
    const gone = await records.read(`meta/${id}.json`);
    if (!gone) throw new HttpError(404, 'No such file');
    await records.remove(`meta/${id}.json`);
    await storage.delete(`media/${gone.file}`);
    // Smaller copies, if any were made.
    for (const w of (await imagesReady)?.widths ?? []) await storage.delete(`media/${id}-${w}.webp`);
    return json({ ok: true });
  });

  builtIn('GET', '/users', forTokens('admin'), async () => json(await allUsers()));
  builtIn('POST', '/users', 'admin', async ({ req, user }) => {
    // Adding people means choosing their password (and maybe making an admin): dashboard only, never an API token.
    if (user.tokenId) throw new HttpError(403, 'An API token cannot add people. Use the dashboard');
    const { email, password, role, scope } = await readJson(req);
    const wanted = scope === undefined ? undefined : scopeOf(scope);
    const id = await createUser(email, password, role);
    if (wanted && role !== 'admin') await records.update(userPath(id), (row) => ({ ...row, scope: wanted }));
    return json(await allUsers(), 201);
  });
  builtIn('PATCH', '/users/([a-f0-9]{64})', forTokens('admin'), async ({ req, user, params: [id] }) => {
    const { role, disabled, password, resetTotp, scope } = await readJson(req);
    // An admin-level API token may manage people, but never hand out admin rights, set passwords, touch two-step sign-in or edit itself.
    if (user.tokenId && (password !== undefined || resetTotp || role === 'admin' || id === user.id))
      throw new HttpError(403, 'An API token cannot do that. Use the dashboard');
    const newScope = scope === undefined ? undefined : scopeOf(scope);
    if (role !== undefined && !Object.hasOwn(RANK, role)) throw new HttpError(400, 'Unknown role');
    let hash;
    if (password !== undefined) {
      s.checkPassword(password);
      hash = await s.hashPassword(password);
    }
    const u = await records.read(userPath(id));
    if (!u) throw new HttpError(404, 'No such user');
    // Nor may a token demote, disable or re-enable an admin (a disabled admin is still an admin).
    if (user.tokenId && u.role === 'admin') throw new HttpError(403, 'An API token cannot change an admin. Use the dashboard');
    const willAdmin = (role ?? u.role) === 'admin' && !(disabled ?? u.disabled);
    if (!willAdmin && u.role === 'admin' && !u.disabled) await removeAdmin(id);
    await records.update(userPath(id), (row) => ({
      ...row,
      role: role ?? row.role,
      disabled: disabled === undefined ? row.disabled : !!disabled,
      hash: hash ?? row.hash,
      epoch: row.epoch + 1,
      ...(resetTotp && { totp: undefined }),
      ...(scope !== undefined && { scope: newScope }),
      // Admins are never limited.
      ...((role ?? row.role) === 'admin' && { scope: undefined }),
    }));
    if (willAdmin) await addAdmin(id);
    return json(await allUsers());
  });

  // ---- Hosted MCP endpoint and its OAuth sign-in ----------------------------------------------
  const mcpOn = !!mcpOption;
  if (mcpOn && auth)
    throw new TypeError(
      'The hosted MCP endpoint needs the built-in accounts (it signs AI apps in as one of them), so it cannot be used together with the auth option',
    );
  if (mcpOn && !origin)
    throw new TypeError('The hosted MCP endpoint needs the origin option (the public address of the site, such as https://example.com)');
  const issuer = `${origin}${base}/oauth`;
  const mcpUrl = `${origin}${base}/mcp`;
  const mcpOrigins = new Set([origin, ...(mcpOption?.allowedOrigins ?? [])]);
  // Anyone can register an AI app under any name. The site owner can list the only places apps may send people back to.
  const redirectHosts = mcpOption?.redirectHosts;
  if (
    redirectHosts !== undefined &&
    (!Array.isArray(redirectHosts) || !redirectHosts.every((h) => typeof h === 'string' && /^[a-z0-9.-]+(:\d+)?$/i.test(h)))
  ) {
    throw new TypeError('mcp.redirectHosts must be a list of host names, such as ["claude.ai"]');
  }
  const hostAllowed = (uri) => {
    if (!redirectHosts) return true;
    const u = new URL(uri);
    return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || redirectHosts.some((h) => h.toLowerCase() === u.host.toLowerCase());
  };
  const OAUTH_HEADERS = {
    ...BASE_HEADERS,
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
  };
  const oauthJson = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { ...OAUTH_HEADERS, 'content-type': 'application/json' } });
  const oauthError = (error, description, status = 400) => oauthJson({ error, error_description: description }, status);
  const codePath = (code) => `oauth/code_${s.sha256(code)}.json`;
  const refreshPath = (rt) => `oauth/rt_${s.sha256(rt)}.json`;
  const ACCESS_MS = 60 * 60 * 1000;
  const REFRESH_MS = 30 * 86400000;
  const resourceMetadata = () => ({
    resource: mcpUrl,
    authorization_servers: [issuer],
    scopes_supported: Object.keys(oauth.SCOPES),
    bearer_methods_supported: ['header'],
  });

  async function readForm(req) {
    const text = (await readBody(req, 16 * 1024)).toString();
    return Object.fromEntries(new URLSearchParams(text));
  }

  async function mintTokens(family, { clientName }) {
    const u = await records.read(userPath(family.userId));
    if (!u || u.disabled || u.epoch !== family.epoch) throw new HttpError(400, 'invalid_grant');
    const now = Date.now();
    const access = `cmt_${s.token()}`;
    const refresh = `cmr_${s.token()}`;
    await records.create(tokenPath(s.sha256(access)), {
      id: s.sha256(access),
      parent: family.id,
      userId: family.userId,
      epoch: family.epoch,
      name: clientName,
      cap: family.cap,
      created: now,
      expires: now + ACCESS_MS,
      scope: family.scope,
    });
    await records.create(refreshPath(refresh), { family: family.id, created: now, expires: now + REFRESH_MS });
    await records.update(tokenPath(family.id), (row) => row && { ...row, expires: now + REFRESH_MS });
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: ACCESS_MS / 1000,
      refresh_token: refresh,
      scope: Object.entries(oauth.SCOPES).find(([, v]) => v === family.cap)[0],
    };
  }

  async function pruneOauth() {
    const now = Date.now();
    for (const r of await storage.list('oauth/')) {
      if (r.modified < now - REFRESH_MS - 86400000) await storage.delete(r.key).catch(() => {});
    }
  }

  route('POST', '/oauth/approve', 'editor', async ({ req, user }) => {
    if (!mcpOn || auth) throw new HttpError(404, 'Not found');
    const b = await readJson(req);
    const client = oauth.readClientId(await csrfSecret(), b.client_id);
    if (!client || !client.redirects.includes(b.redirect_uri) || !hostAllowed(b.redirect_uri))
      throw new HttpError(400, 'This app is not registered correctly');
    if (!/^[\w-]{43}$/.test(String(b.code_challenge))) throw new HttpError(400, 'The app did not send a valid code challenge');
    if (!Object.hasOwn(CAPS, b.cap)) throw new HttpError(400, 'Choose what the app may do');
    if (RANK[user.role] < RANK[CAPS[b.cap]]) throw new HttpError(403, `Your role (${user.role}) cannot give ${b.cap} access`);
    const code = s.token();
    await records.create(codePath(code), {
      client: client.id,
      redirect: b.redirect_uri,
      challenge: b.code_challenge,
      userId: user.id,
      cap: b.cap,
      expires: Date.now() + 60000,
    });
    await pruneOauth().catch(() => {});
    const target = new URL(b.redirect_uri);
    target.searchParams.set('code', code);
    if (b.state) target.searchParams.set('state', String(b.state).slice(0, 500));
    return json({ redirect: target.href });
  });

  async function oauthRoutes(req, url, ip, path) {
    if (req.method === 'OPTIONS')
      return new Response(null, { status: 204, headers: { ...OAUTH_HEADERS, 'access-control-max-age': '600' } });
    if (req.method === 'GET' && ['/oauth/.well-known/openid-configuration', '/oauth/.well-known/oauth-authorization-server'].includes(path))
      return oauthJson(oauth.metadata({ issuer, mcp: mcpUrl }));
    if (req.method === 'GET' && path === '/oauth/resource-metadata') return oauthJson(resourceMetadata());
    if (req.method === 'POST' && path === '/oauth/register') {
      await limits.hit(`oauth-register:${ip}`, 30);
      let b;
      try {
        b = JSON.parse((await readBody(req, 8 * 1024)).toString());
      } catch {
        return oauthError('invalid_client_metadata', 'Send JSON');
      }
      const id = oauth.makeClientId(await csrfSecret(), { name: b?.client_name, redirects: b?.redirect_uris });
      if (!id) return oauthError('invalid_redirect_uri', 'Give 1 to 5 redirect addresses, each https (or http on localhost)');
      const c = oauth.readClientId(await csrfSecret(), id);
      if (!c.redirects.every(hostAllowed))
        return oauthError('invalid_redirect_uri', 'This site only connects AI apps that return to the addresses its owner allowed');
      return oauthJson(
        {
          client_id: id,
          client_name: c.name,
          redirect_uris: c.redirects,
          token_endpoint_auth_method: 'none',
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
        },
        201,
      );
    }
    if (req.method === 'GET' && path === '/oauth/authorize') {
      const q = url.searchParams;
      const page = (status, body, extra = {}) =>
        new Response(body, {
          status,
          headers: {
            ...BASE_HEADERS,
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'x-frame-options': 'DENY',
            'content-security-policy':
              "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            ...extra,
          },
        });
      const client = oauth.readClientId(await csrfSecret(), q.get('client_id'));
      // Until the client and its return address are known, nothing is redirected: the person sees an error instead.
      if (!client || !client.redirects.includes(q.get('redirect_uri')))
        return page(400, oauth.errorPage('The app is not registered here, or its return address does not match.'));
      if (!hostAllowed(q.get('redirect_uri')))
        return page(400, oauth.errorPage('This site only connects AI apps that return to the addresses its owner allowed.'));
      if (
        q.get('response_type') !== 'code' ||
        q.get('code_challenge_method') !== 'S256' ||
        !/^[\w-]{43}$/.test(q.get('code_challenge') ?? '')
      )
        return page(400, oauth.errorPage('The app did not use a secure sign-in request (authorization code with PKCE S256).'));
      return page(
        200,
        oauth.consentPage(base, {
          client,
          checked: !!redirectHosts,
          redirect: q.get('redirect_uri'),
          challenge: q.get('code_challenge'),
          state: (q.get('state') ?? '').slice(0, 500),
          cap: oauth.capFromScope(q.get('scope')),
        }),
      );
    }
    if (req.method === 'POST' && path === '/oauth/token') {
      await limits.hit(`oauth-token:${ip}`, 120);
      let f;
      try {
        f = await readForm(req);
      } catch {
        return oauthError('invalid_request', 'Send a form');
      }
      const secretKey = await csrfSecret();
      const client = oauth.readClientId(secretKey, f.client_id);
      if (!client) return oauthError('invalid_client', 'Unknown client', 401);
      try {
        if (f.grant_type === 'authorization_code') {
          // A code works once: marking it used is a single compare-and-swap, so two requests cannot both win.
          let replayed;
          const row = await records
            .update(codePath(String(f.code)), (r) => {
              if (!r) throw new HttpError(400, 'invalid_grant');
              if (r.used) {
                replayed = r;
                throw new HttpError(400, 'invalid_grant');
              }
              return { ...r, used: true };
            })
            .catch(async (e) => {
              // A code used twice may have been stolen: the connection it made is ended too.
              if (replayed?.family) {
                await removeToken(replayed.family);
                await audit('system', ip, 'OAuth code reused: connection ended', [replayed.family.slice(0, 12)]);
              }
              throw e;
            });
          const bad =
            !(row.expires >= Date.now()) ||
            row.client !== client.id ||
            row.redirect !== f.redirect_uri ||
            !oauth.pkceOk(row.challenge, f.code_verifier);
          if (bad) {
            await records.remove(codePath(String(f.code))).catch(() => {});
            return oauthError('invalid_grant', 'The code is expired or does not match');
          }
          const u = await records.read(userPath(row.userId));
          if (!u || u.disabled) return oauthError('invalid_grant', 'The account is not available');
          const now = Date.now();
          const family = {
            id: s.sha256(`cmc_${s.token()}`),
            userId: u.id,
            epoch: u.epoch,
            name: `AI app: ${client.name}`.slice(0, 60),
            cap: row.cap,
            created: now,
            expires: now + REFRESH_MS,
            scope: scopeOf(undefined),
            clientId: client.id,
          };
          await records.create(tokenPath(family.id), family);
          // The used code is kept (until old OAuth records are pruned) so a replay can find and end this connection.
          await records.update(codePath(String(f.code)), (r) => r && { ...r, family: family.id }).catch(() => {});
          return oauthJson(await mintTokens(family, { clientName: family.name }));
        }
        if (f.grant_type === 'refresh_token') {
          const rt = String(f.refresh_token ?? '');
          if (!/^cmr_[\w-]+$/.test(rt) || rt.length > 100) return oauthError('invalid_grant', 'Unknown refresh token');
          let reused;
          const old = await records
            .update(refreshPath(rt), (r) => {
              if (!r) throw new HttpError(400, 'invalid_grant');
              if (r.used) {
                reused = r;
                throw new HttpError(400, 'invalid_grant');
              }
              return { ...r, used: true };
            })
            .catch(async (e) => {
              // Each refresh token works once. Seeing one again means two parties hold it, so the whole connection ends.
              if (reused) {
                const fam = await records.read(tokenPath(reused.family));
                await removeToken(reused.family);
                if (fam) await audit('system', ip, 'OAuth refresh token reused: connection ended', [fam.name]);
              }
              throw e;
            });
          // Used refresh tokens stay (marked used) until old OAuth records are pruned, so reuse is recognised.
          const family = await records.read(tokenPath(old.family));
          if (!family || old.expires < Date.now() || family.clientId !== client.id)
            return oauthError('invalid_grant', 'The connection was removed or has expired');
          return oauthJson(await mintTokens(family, { clientName: family.name }));
        }
      } catch (e) {
        if (e instanceof HttpError && e.message === 'invalid_grant') return oauthError('invalid_grant', 'The code or token is not valid');
        throw e;
      }
      return oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token');
    }
    return null;
  }

  /** MCP over HTTP: one JSON-RPC message (or batch) per POST, answered as JSON. Runs as the token's owner through the normal API. */
  async function mcpEndpoint(req, ip) {
    const challenge = { 'www-authenticate': `Bearer resource_metadata="${origin}${base}/oauth/resource-metadata"` };
    const fail = (status, message, headers = {}) =>
      new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message } }), {
        status,
        headers: { ...BASE_HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
      });
    // Browsers from other sites must not be able to drive this (DNS rebinding and similar).
    const from = req.headers.get('origin');
    if (from && !mcpOrigins.has(from)) return fail(403, 'Origin not allowed');
    if (req.method !== 'POST') return fail(405, 'Use POST', { allow: 'POST' });
    const header = req.headers.get('authorization') ?? '';
    if (!/^Bearer cmt_[\w-]{1,90}$/.test(header)) return fail(401, 'Authorization needed', challenge);
    const user = await bearer(header.slice(7), ip);
    if (!user) return fail(401, 'The token is not valid', challenge);
    if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return fail(415, 'Send application/json');
    let msg;
    try {
      msg = JSON.parse((await readBody(req, 1024 * 1024)).toString());
    } catch (e) {
      return fail(e.status === 413 ? 413 : 400, 'Not valid JSON');
    }
    await limits.hit(`mcp:${user.tokenId}`, 600);
    const site = new SiteClient({
      url: `${origin}${base}`,
      token: header.slice(7),
      fetch: async (target, init) => (await handle(new Request(target, init), { ip })) ?? new Response('{}', { status: 404 }),
    });
    const run = createMcpServer(site, { uploadDir: undefined });
    const out = [];
    for (const m of Array.isArray(msg) ? msg.slice(0, 20) : [msg]) {
      if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') {
        out.push({ jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32600, message: 'Invalid request' } });
        continue;
      }
      const r = await run(m);
      if (r) out.push(r);
    }
    if (!out.length) return new Response(null, { status: 202, headers: { ...BASE_HEADERS, 'cache-control': 'no-store' } });
    return new Response(JSON.stringify(Array.isArray(msg) ? out : out[0]), {
      headers: { ...BASE_HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }

  async function serve(req, url, ip, context) {
    const path = url.pathname.slice(base.length);
    if (mcpOn) {
      if (path === '/mcp') return mcpEndpoint(req, ip);
      if (path.startsWith('/oauth/') && path !== '/oauth/approve') {
        const r = await oauthRoutes(req, url, ip, path);
        if (r) return r;
      }
    }
    if (req.method === 'GET' && Object.hasOwn(STATIC, path)) {
      const [file, type] = STATIC[path];
      const headers = { ...BASE_HEADERS, 'content-type': `${type}; charset=utf-8` };
      let body = await readFile(file, 'utf8');
      if (path === '/admin') {
        // Uploads to an S3-compatible bucket go straight from the browser to the bucket.
        const connect = storage.presignOrigin ? `connect-src 'self' ${storage.presignOrigin}; ` : '';
        headers['content-security-policy'] =
          `default-src 'self'; ${connect}img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; ${richText?.embeds ? 'frame-src https://www.youtube-nocookie.com https://player.vimeo.com; ' : ''}object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`;
        body = body.replaceAll('__BASE__', base);
      }
      // Built-in logins set a hint cookie; with host logins the browser has to ask.
      if (path === '/client.js' && auth) body = body.replace('const ALWAYS_CHECK = false;', 'const ALWAYS_CHECK = true;');
      if (path === '/client.js' && languages)
        body = body.replace(
          'const LANGUAGES = null;',
          `const LANGUAGES = ${JSON.stringify({ default: languages.default, all: languages.all })};`,
        );
      if (path === '/client.js')
        body = body.replace('const WIDTHS = [];', `const WIDTHS = ${JSON.stringify((await imagesReady)?.widths ?? [])};`);
      return new Response(body, { headers });
    }
    const media = /^\/media\/([\w-]+\.(png|jpg|gif|webp|pdf))$/.exec(path);
    if (req.method === 'GET' && media) {
      // Served through here so the bucket or folder can stay private.
      const m = await records.read(`meta/${media[1].split('.')[0]}.json`, publicAge);
      const object = m && !m.pending && m?.file === media[1] && (await storage.get(`media/${m.file}`));
      if (!object) throw new HttpError(404, 'Not found');
      let { body, mime } = { body: object.body, mime: m.mime };
      // ?w=640 gives a smaller copy, made once and kept. Only the listed widths are allowed, and never an enlargement.
      const w = Number(url.searchParams.get('w'));
      const images = Number.isInteger(w) && m.mime.startsWith('image/') && m.mime !== 'image/gif' ? await imagesReady : null;
      if (images?.widths.includes(w) && m.width > w) {
        const key = `media/${m.id}-${w}.webp`;
        let made = await storage.get(key);
        if (!made) {
          try {
            const bytes = await images.variant(object.body, w);
            await storage.put(key, bytes, { type: 'image/webp', onlyIfNew: true }).catch((e) => {
              if (!(e instanceof Conflict)) throw e;
            });
            made = { body: bytes };
          } catch (e) {
            console.error('[contentment] could not resize an image:', e.message);
          }
        }
        if (made) ({ body, mime } = { body: made.body, mime: 'image/webp' });
      }
      return new Response(body, {
        headers: {
          ...BASE_HEADERS,
          'content-type': mime,
          'cache-control': 'public, max-age=86400',
          'content-security-policy': "default-src 'none'; sandbox",
          ...(m.mime === 'application/pdf' && { 'content-disposition': 'attachment' }),
        },
      });
    }
    for (const r of routes) {
      const match = r.method === req.method && r.re.exec(path);
      if (!match) continue;
      // CSRF: every state change must come from this origin, and signed-in ones need the token.
      const mutating = req.method !== 'GET';
      if (mutating && req.headers.get('origin') !== (origin ?? url.origin)) throw new HttpError(403, 'Cross-origin request refused');
      // Public content needs no session lookup.
      const user =
        path === '/api/content' || path.startsWith('/api/public/')
          ? null
          : auth
            ? await externalSession(req, context)
            : await session(req, ip);
      if (r.role) {
        if (!user) throw new HttpError(401, 'Please sign in');
        if (RANK[user.role] < RANK[r.role]) throw new HttpError(403, `Your role (${user.role}) cannot do this`);
        if (user.cap === 'read' && mutating) throw new HttpError(403, 'This token is read-only');
        // Tokens only reach routes that allow them (never sign-out, passwords, tokens, 2FA, export, adding people...).
        if (user.tokenId && !r.tokens) throw new HttpError(403, 'Not available to API tokens');
        const sent = req.headers.get('x-csrf-token');
        if (mutating && !s.sameSecret(sent, user.csrf) && !s.sameSecret(sent, user.csrfPrevious))
          throw new HttpError(403, 'Session check failed. Reload the page.');
      }
      let params;
      try {
        params = match.slice(1).map(decodeURIComponent);
      } catch {
        throw new HttpError(400, 'Bad URL');
      }
      if (r.scope && user?.scope && user.role !== 'admin') {
        if (r.scope.page !== undefined && !allowsPage(user.scope, params[r.scope.page]))
          throw new HttpError(403, 'You do not have access to this page content');
        if (r.scope.collection !== undefined && !allowsCollection(user.scope, params[r.scope.collection]))
          throw new HttpError(403, 'You do not have access to this collection');
      }
      const response = await r.fn({ req, url, user, ip, params });
      if (mutating && user && response.status < 400 && !r.quiet) await audit(user, ip, `${req.method} ${r.pattern}`, params);
      return response;
    }
    throw new HttpError(404, 'Not found');
  }

  /** Web-standard handler. Returns null for URLs outside basePath. */
  let warnedIp = false;
  async function handle(req, { ip, context } = {}) {
    const url = new URL(req.url);
    ip = s.clientAddress(req.headers, ip, trustProxy);
    if (ip === 'unknown' && !warnedIp && req.method === 'POST' && /\/(api\/(login|password|sso)|oauth\/)/.test(url.pathname)) {
      warnedIp = true;
      console.warn(
        '[contentment] No visitor address: all visitors share one sign-in limit. Pass { ip } to handle(), or set trustProxy behind a proxy.',
      );
    }
    const wantsSitemap = seo && req.method === 'GET' && url.pathname === '/sitemap.xml';
    if (mcpOn && req.method === 'GET' && /^\/\.well-known\/oauth-(protected-resource|authorization-server)(\/|$)/.test(url.pathname)) {
      const resource = url.pathname.includes('protected-resource');
      if (url.pathname.endsWith(`${base}/mcp`) || url.pathname.endsWith(`${base}/oauth`) || /well-known\/oauth-[a-z-]+$/.test(url.pathname))
        return resource ? oauthJson(resourceMetadata()) : oauthJson(oauth.metadata({ issuer, mcp: mcpUrl }));
    }
    if (!wantsSitemap && !url.pathname.startsWith(base + '/')) return null;
    try {
      if (wantsSitemap)
        return new Response(await sitemap(), {
          headers: { ...BASE_HEADERS, 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' },
        });
      return await serve(req, url, ip, context);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error('[contentment]', e);
      return json({ error: 'Something went wrong' }, 500);
    }
  }

  /** Every content entry with its draft and status, for tools and scripts. */
  const entries = async () =>
    (await records.list('entries/'))
      .filter(exists)
      .map(describe)
      .sort((a, b) => a.key.localeCompare(b.key));
  const userCount = async () => (await records.list('users/')).length;
  async function setPassword(email, password) {
    s.checkPassword(password);
    const hash = await s.hashPassword(password);
    const u = await records.update(userPath(s.sha256(s.checkEmail(email))), (row) => {
      if (!row) throw new HttpError(404, 'No such user');
      return { ...row, hash, epoch: row.epoch + 1 };
    });
    await limits.clear(`email:${u.email}`);
    return u.id;
  }
  async function resetTotp(email) {
    await records.update(userPath(s.sha256(s.checkEmail(email))), (row) => {
      if (!row) throw new HttpError(404, 'No such user');
      const { totp: _, pending: __, ...rest } = row;
      return { ...rest, epoch: row.epoch + 1 };
    });
  }
  const checkStorage = async () => {
    await storage.verify();
    await storage.list('users/');
  };
  // Releases database connections, for scripts and graceful shutdown.
  const close = async () => {
    await hooks.settle();
    await storage.close?.();
  };
  return {
    handle,
    getContent,
    find,
    findBySlug,
    reindex: reindexAll,
    renderPage,
    metadata,
    headTags,
    sitemap,
    createUser,
    checkStorage,
    exportBundle,
    importBundle,
    entries,
    userCount,
    redirect: redirectFor,
    languages,
    settleWebhooks: () => hooks.settle(),
    previewOk,
    imagesEnabled: async () => !!(await imagesReady),
    setPassword,
    resetTotp,
    close,
    basePath: base,
  };
}
