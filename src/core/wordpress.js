/*
 * Importing a WordPress site (contentment import-wordpress, cms.importWordPress): posts into a collection, pages into
 * the Pages screen, categories and tags into the collections the posts point to, pictures and files through the
 * usual upload checks, authors matched to people here (or kept as names), and redirects from the old addresses.
 * Everything goes through the same cleaning as the API. Items already here (the same slug) are left alone, so an
 * import can be run again. Imports are drafts unless publish is set.
 */
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fetchPublic } from '../fetchpublic.js';
import { slugify, PAGE_PATH } from '../collections.js';
import { itemUrl } from '../seo.js';
import { parseWxr, readRestApi, convertHtml, baseUploadUrl, pathOf } from '../wordpress.js';
import { ownerOf } from './drafts.js';
import { PAGES } from './pages.js';

const MAX_JSON = 20 * 1024 * 1024;

/** Which field of the posts' collection takes which part of a WordPress post. */
function fieldsFor(c, chosen = {}, collections) {
  const fs = [...c.fields.values()];
  const named = (names, types) => fs.find((f) => names.includes(f.name) && types.includes(f.type));
  const rel = (re) => fs.find((f) => f.type === 'relation' && re.test(f.collection));
  const auto = {
    title: c.fields.get(c.titleField),
    body:
      named(['body', 'content', 'text'], ['rich', 'sections']) ??
      fs.find((f) => f.type === 'rich') ??
      fs.find((f) => f.type === 'sections'),
    excerpt: named(['excerpt', 'summary', 'intro', 'description', 'teaser'], ['text', 'rich']),
    date: named(['date', 'published', 'publishedOn', 'publishDate', 'day'], ['date']),
    image:
      named(['image', 'photo', 'cover', 'picture', 'featured', 'featuredImage', 'thumbnail'], ['image']) ??
      fs.find((f) => f.type === 'image'),
    category: rel(/categ/),
    tags: rel(/tag/),
    author: rel(/author|writer|people|person|staff|team/) ?? named(['author', 'writer', 'by'], ['text']),
  };
  for (const [part, name] of Object.entries(chosen)) {
    if (!(part in auto))
      throw new Error(`fields.${part}: WordPress posts have title, body, excerpt, date, image, category, tags and author`);
    if (name === null || name === false) auto[part] = undefined;
    else if (!c.fields.has(name)) throw new Error(`fields.${part}: ${c.name} has no field "${name}"`);
    else auto[part] = c.fields.get(name);
  }
  for (const part of ['category', 'tags'])
    if (auto[part] && auto[part].type !== 'relation') throw new Error(`fields.${part} must be a relation field`);
  if (auto.author?.type === 'relation' && !collections.get(auto.author.collection)?.titleField)
    throw new Error(`fields.author: ${auto.author.collection} needs a text field for the name`);
  return auto;
}

export function setupWordPress(ctx) {
  const { collections, records, auth, maxUploadBytes } = ctx;

  async function importer(person) {
    if (!person || typeof person !== 'string')
      throw new Error('Say who is importing (as: an email address of someone with publisher access)');
    const email = person.trim().toLowerCase();
    if (auth) return { owner: email, by: email };
    const user = (await records.list('users/')).find((u) => u.email?.toLowerCase() === email);
    if (!user) throw new Error(`No one signs in as ${email} here: create them first (contentment create-user)`);
    if (!['publisher', 'admin'].includes(user.role)) throw new Error(`${email} is an editor: importing needs a publisher or admin`);
    return { owner: ownerOf(user), by: user.email };
  }

  /**
   * importWordPress({ xml } | { url }, { as, collection = 'posts', fields, publish, dryRun, uploads, media, redirects })
   * Returns a report: what was (or, with dryRun, would be) added, what was already here and what was skipped and why.
   */
  async function importWordPress(source, options = {}) {
    const { collection = 'posts', publish = false, dryRun = false, uploads, media = true, redirects = true } = options;
    const who = await importer(options.as);
    const getJson = options.getJson ?? (async (u) => JSON.parse((await fetchPublic(u, { maxBytes: MAX_JSON })).body.toString('utf8')));
    const getFile = options.getFile ?? (async (u) => (await fetchPublic(u, { maxBytes: maxUploadBytes })).body);
    const wp = source?.xml !== undefined ? parseWxr(source.xml) : source?.url ? await readRestApi(source.url, getJson) : null;
    if (!wp) throw new Error('Give a WordPress export file or the address of a WordPress site');

    const report = { dryRun, posts: 0, pages: 0, terms: 0, authors: 0, files: 0, redirects: 0, existing: 0, skipped: [] };
    const skip = (kind, title, reason) => report.skipped.push({ kind, title: String(title || '(untitled)').slice(0, 200), reason });
    const posts = collections.get(collection);
    const pages = collections.get(PAGES);
    const wanted = wp.posts.filter((p) => ['publish', 'draft', 'pending', 'future'].includes(p.status));
    for (const p of wp.posts) if (!wanted.includes(p)) skip(p.type, p.title, `${p.status} in WordPress: not imported`);
    if (!posts && wanted.some((p) => p.type === 'post'))
      throw new Error(`There is no "${collection}" collection for the posts: set collection`);
    const f = posts ? fieldsFor(posts, options.fields, collections) : {};
    const now = Date.now();
    const add = async (c, value, { slug, publishAt = null, owner = who.owner }) => {
      const got = await ctx.importItem(c, value, { slug, owner, by: who.by, createdAt: publishAt ?? now, publishAt, dryRun });
      if (got.existed) report.existing++;
      return got;
    };

    // Files first, so posts can point at their new addresses.
    const files = new Map(); // WordPress id -> { url, alt }
    const moved = new Map(); // old address (without size) -> new address
    if (media)
      for (const a of wp.attachments) {
        let rel;
        try {
          rel = decodeURIComponent(new URL(a.url).pathname).split('/wp-content/uploads/')[1] ?? null;
        } catch {
          skip('file', a.title, 'Its address is not valid');
          continue;
        }
        const name = (a.title || a.url.split('/').pop()).slice(0, 200);
        if (dryRun) {
          report.files++;
          continue;
        }
        try {
          let bytes;
          if (uploads) {
            if (!rel) throw new Error('It is not in wp-content/uploads');
            const root = resolve(uploads);
            const at = resolve(root, rel);
            if (!at.startsWith(root + sep)) throw new Error('Its address leaves the uploads folder');
            bytes = await readFile(at);
          } else bytes = await getFile(a.url);
          const m = await ctx.importFile(bytes, { name, alt: a.alt, path: rel });
          if (m.existed) report.existing++;
          else report.files++;
          files.set(a.id, { url: m.url, alt: a.alt || m.alt || '' });
          moved.set(baseUploadUrl(a.url), m.url);
        } catch (e) {
          skip('file', name, e.message);
        }
      }

    // Categories and tags, into the collections the posts point to.
    const termIds = { category: new Map(), tags: new Map() };
    for (const [part, list] of [
      ['category', wp.categories],
      ['tags', wp.tags],
    ]) {
      const target = f[part] && collections.get(f[part].collection);
      if (!target) {
        if (list.length) skip(part === 'tags' ? 'tags' : 'categories', `${list.length} of them`, `${collection} has no field for them`);
        continue;
      }
      for (const t of list) {
        if (part === 'category' && t.slug === 'uncategorized') continue;
        const value = { [target.titleField]: t.name };
        const d = target.fields.get('description');
        if (t.description && (d?.type === 'text' || d?.type === 'rich'))
          value.description = d.type === 'rich' ? `<p>${t.description}</p>` : t.description;
        try {
          const got = await add(target, value, { slug: t.slug, publishAt: publish ? now : null });
          if (!got.existed) report.terms++;
          termIds[part].set(t.slug, got.id);
        } catch (e) {
          skip(part === 'tags' ? 'tag' : 'category', t.name, e.message);
        }
      }
    }

    // Authors: people here with the same email own their posts; the name goes in an author field if there is one.
    const people = new Map(); // login -> { owner, name, id }
    const here = auth ? [] : await records.list('users/');
    const authorTarget = f.author?.type === 'relation' ? collections.get(f.author.collection) : null;
    for (const a of wp.authors) {
      const user = a.email && here.find((u) => u.email?.toLowerCase() === a.email);
      const entry = { owner: user ? ownerOf(user) : who.owner, name: a.name, id: null };
      if (authorTarget && wanted.some((p) => p.author === a.login))
        try {
          const got = await add(authorTarget, { [authorTarget.titleField]: a.name }, { slug: a.login, publishAt: publish ? now : null });
          if (!got.existed) report.authors++;
          entry.id = got.id;
        } catch (e) {
          skip('author', a.name, e.message);
        }
      people.set(a.login, entry);
    }

    // Where each post and page will be, so links between them point at their new addresses.
    const links = new Map();
    const pagePath = (p) => {
      const old = /[?&]page_id=/.test(p.link) ? null : pathOf(p.link);
      return old && PAGE_PATH.test(old) ? old : `/${slugify(p.slug || p.title)}`;
    };
    for (const p of wanted) {
      const key = (() => {
        try {
          const u = new URL(p.link);
          return `${u.host}${u.pathname.replace(/\/+$/, '') || '/'}`.toLowerCase();
        } catch {
          return null;
        }
      })();
      if (!key) continue;
      if (p.type === 'page') links.set(key, pagePath(p));
      else if (posts?.seo) links.set(key, itemUrl(posts, slugify(p.slug || p.title)));
    }
    const html = (s) => convertHtml(s, { media: moved, links });
    const asRich = (field, text) => (field.type === 'rich' ? `<p>${text.replace(/[&<>]/g, (ch) => `&#${ch.charCodeAt(0)};`)}</p>` : text);

    const live = (p) => (publish && p.status === 'publish' ? Math.min(p.date ?? now, now) : null);
    for (const p of wanted.filter((x) => x.type === 'post')) {
      const v = { [f.title.name]: p.title };
      const body = html(p.content);
      if (f.body) v[f.body.name] = f.body.type === 'sections' ? [{ type: 'text', html: body }] : body;
      if (f.excerpt && p.excerpt) v[f.excerpt.name] = asRich(f.excerpt, p.excerpt);
      if (f.date && p.date) v[f.date.name] = new Date(p.date).toISOString().slice(0, 10);
      if (f.image && p.thumbnail && files.has(p.thumbnail))
        v[f.image.name] = { src: files.get(p.thumbnail).url, alt: files.get(p.thumbnail).alt };
      for (const part of ['category', 'tags']) {
        if (!f[part]) continue;
        const ids = p[part === 'category' ? 'categories' : 'tags'].map((s) => termIds[part].get(s)).filter(Boolean);
        v[f[part].name] = f[part].many ? ids.slice(0, 100) : (ids[0] ?? null);
      }
      const person = people.get(p.author);
      if (f.author) v[f.author.name] = f.author.type === 'relation' ? (person?.id ?? null) : (person?.name ?? p.author);
      try {
        const got = await add(posts, v, { slug: p.slug || p.title, publishAt: live(p), owner: person?.owner ?? who.owner });
        if (got.existed) continue;
        report.posts++;
        const from = /[?&]p=\d/.test(p.link) ? null : pathOf(p.link);
        // Only what is published gets a redirect: a draft has no page to send anyone to yet.
        if (redirects && posts.seo && from && from !== '/' && live(p) !== null) {
          const to = itemUrl(posts, got.slug);
          if (to !== from && (dryRun || (await ctx.importRedirect({ from, to, status: 301 }, who.by)))) report.redirects++;
        }
      } catch (e) {
        skip('post', p.title, e.message);
      }
    }

    for (const p of wanted.filter((x) => x.type === 'page')) {
      if (!pages) {
        skip('page', p.title, 'The pages option is off, so pages have nowhere to go');
        continue;
      }
      const value = {
        title: p.title,
        path: pagePath(p),
        description: p.excerpt.slice(0, 300),
        body: [{ type: 'text', html: html(p.content) }],
      };
      try {
        const got = await add(pages, value, {
          slug: p.slug || p.title,
          publishAt: live(p),
          owner: people.get(p.author)?.owner ?? who.owner,
        });
        if (!got.existed) report.pages++;
      } catch (e) {
        skip('page', p.title, e.message);
      }
    }

    // The old category and tag pages move to the new archives.
    if (redirects && publish)
      for (const [part, base] of [
        ['category', 'category'],
        ['tags', 'tag'],
      ]) {
        const target = f[part] && collections.get(f[part].collection);
        if (!target?.seo) continue;
        for (const slug of termIds[part].keys()) {
          const from = `/${base}/${slug}`;
          const to = itemUrl(target, slug);
          if (to !== from && (dryRun || (await ctx.importRedirect({ from, to, status: 301 }, who.by)))) report.redirects++;
        }
      }

    if (!dryRun) {
      await ctx.reindexAll();
      await ctx.audit('system', undefined, 'IMPORT WORDPRESS', [`${report.posts} posts`, `${report.pages} pages`, `${report.files} files`]);
    }
    return report;
  }

  return { importWordPress };
}
