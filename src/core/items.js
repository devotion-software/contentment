// Collections and their items: queries for pages and the public API, the database index, and the item routes.
import { randomBytes } from 'node:crypto';
import * as s from '../security.js';
import { Conflict } from '../storage.js';
import { allowsCollection } from '../access.js';
import { itemUrl } from '../seo.js';
import {
  cleanItem,
  checkRequired,
  slugify,
  indexDoc,
  parseQuery,
  queryInMemory,
  relationIds,
  fieldsOut,
  richPaths,
  checkTree,
  nestItems,
} from '../collections.js';
import { HttpError, RANK, PAGE, liveOf, exists, itemPath, json, readJson, forTokens, COLLECTION_SCOPE } from './shared.js';
import { ownerOf, draftsOf, personal, checkOwnRev, checkSeenRev, setOwnDraft, describeFor, visibleTo, previewValue } from './drafts.js';

export const ITEMS = '/collections/([a-z][a-z0-9_-]*)/items';

export function setupItems(ctx) {
  const { route, storage, records, collections, hooks, richOpts, publicAge } = ctx;

  const collectionFor = (name) => {
    const c = collections.get(name);
    if (!c) throw new HttpError(404, 'No such collection');
    return c;
  };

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

  // Only the published fields: never drafts or who wrote them. A preview link ({ by }) shows its maker's drafts.
  const publicItem = (row, draft = false) => {
    if (!exists(row)) return null;
    if (draft) {
      const value = previewValue(row, draft);
      return value
        ? { ...value, id: row.id, slug: row.slug, createdAt: row.createdAt, publishedAt: row.firstPublished ?? row.createdAt }
        : null;
    }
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

  // The searchable form of each stored item, worked out once per version. Cached records are never changed in
  // place, so the record object itself is the key; a doc with a scheduled change is redone once that time comes.
  // Kept per person whose drafts a preview shows ('' for what is published).
  const docs = new Map();
  function docOf(c, row, draft, now) {
    const who = draft ? draft.by : '';
    if (!docs.has(who)) {
      if (docs.size > 50) docs.clear();
      docs.set(who, new WeakMap());
    }
    const known = docs.get(who).get(row);
    if (known && (known.nextAt === null || known.nextAt > now)) return known;
    const doc = indexDoc(c, row, now, { draft: draft ? draftsOf(row)[draft.by]?.value : undefined });
    docs.get(who).set(row, doc);
    return doc;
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
      const now = Date.now();
      found = queryInMemory(
        rows.map((row) => ({ key: itemPath(c.name, row.id), doc: docOf(c, row, draft, now) })),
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

  /** Where an item lives, for the publishing, history and review routes (see documents.js). */
  const itemDoc = (name, id) => {
    const c = collectionFor(name);
    const path = itemPath(c.name, id);
    return {
      c,
      path,
      history: `history/${s.sha256(path)}/`,
      personal: true,
      publishable: async (value) => {
        const clean = cleanItem(c, value, richOpts);
        checkRequired(c, clean);
        if (c.name === 'site-pages' && ctx.checkPagePath) await ctx.checkPagePath(id, clean);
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
  // Which item fields are rich text, per collection. The page script reads this header so only those become HTML.
  const richSets = new Map([...collections.keys()].map((name) => [name, new Set(richPaths(collections, name))]));
  const withRich = (response, name) => {
    response.headers.set('x-contentment-rich', [...(richSets.get(name) ?? [])].join(','));
    return response;
  };

  route('GET', '/collections', forTokens('editor'), ({ user }) =>
    json(
      [...collections.values()]
        .filter((c) => user.role === 'admin' || allowsCollection(user.scope, c.name))
        .map((c) => ({
          name: c.name,
          label: c.label,
          icon: c.icon,
          titleField: c.titleField,
          fields: fieldsOut(c.fields),
          url: c.seo?.url ?? c.previewUrl,
          nested: !!c.nested,
          ...(c.name === 'site-pages' && ctx.pagesOption && { served: true }),
        })),
    ),
  );
  // Id and title of every item, for relation pickers.
  route('GET', '/collections/([a-z][a-z0-9_-]*)/options', forTokens('editor', COLLECTION_SCOPE), async ({ user, params: [name] }) => {
    const c = collectionFor(name);
    return json(
      (await records.list(`items/${c.name}/`))
        .filter((r) => exists(r) && visibleTo(r, user))
        .slice(0, 500)
        .map((r) => {
          const e = describeFor(r, user);
          const value = e.value ?? e.shared[0]?.value ?? {};
          return { id: r.id, title: String(value[c.titleField] ?? '') || r.slug };
        })
        .sort((a, b) => a.title.localeCompare(b.title)),
    );
  });

  // The dashboard's list: drafts, newest first.
  route('GET', ITEMS, forTokens('editor', COLLECTION_SCOPE), async ({ url, user, params: [name] }) => {
    const c = collectionFor(name);
    const term = (url.searchParams.get('search') ?? '').toLowerCase();
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    if (!term) {
      // No search: order by last change using the listing alone and read only the rows on this page.
      const names = (await records.keys(`items/${c.name}/`)).slice().sort((a, b) => b.modified - a.modified || (a.key < b.key ? 1 : -1));
      // Items nobody has published and whose drafts are not shared with this person stay out of sight.
      const page = (await Promise.all(names.slice(offset, offset + PAGE).map(({ key }) => records.read(key)))).filter(exists);
      const seen = page.filter((r) => visibleTo(r, user));
      return json({ total: names.length - (page.length - seen.length), items: seen.map((r) => describeFor(r, user)) });
    }
    const rows = (await records.list(`items/${c.name}/`))
      .filter((r) => exists(r) && visibleTo(r, user))
      .map((r) => describeFor(r, user))
      .filter((e) => `${e.slug} ${JSON.stringify([e.value, e.shared.map((d) => d.value)])}`.toLowerCase().includes(term))
      .sort((a, b) => b.createdAt - a.createdAt);
    return json({ total: rows.length, items: rows.slice(offset, offset + PAGE) });
  });

  /** The row, if it exists and this person can see something of it. */
  const seeable = (row, user) => {
    if (!exists(row) || !visibleTo(row, user)) throw new HttpError(404, 'No such content');
    return row;
  };
  route('GET', `${ITEMS}/([\\w-]+)`, forTokens('editor', COLLECTION_SCOPE), async ({ user, params: [name, id] }) =>
    json(describeFor(seeable(await records.read(itemDoc(name, id).path), user), user)),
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
    // A new item is its maker's draft until they share or publish it.
    const row = setOwnDraft({ id, slug, createdAt: Date.now(), rev: 0, releases: [], drafts: {} }, clean, user);
    await records.create(itemPath(c.name, id), row);
    await reindex(c, itemPath(c.name, id));
    return json(describeFor(row, user), 201);
  });

  route('PUT', `${ITEMS}/([\\w-]+)`, forTokens('editor', COLLECTION_SCOPE), async ({ req, user, params: [name, id] }) => {
    const doc = itemDoc(name, id);
    const { value, rev } = await readJson(req);
    return json(
      describeFor(
        await records.update(doc.path, (old) => {
          // Saving changes the person's own draft, so only their own earlier saves can clash with it.
          const row = personal(seeable(old, user));
          checkOwnRev(row, ownerOf(user), rev);
          return setOwnDraft(row, cleanItem(doc.c, value, richOpts), user);
        }),
        user,
      ),
    );
  });

  route('POST', `${ITEMS}/([\\w-]+)/unpublish`, forTokens('publisher', COLLECTION_SCOPE), async ({ req, user, params: [name, id] }) => {
    const doc = itemDoc(name, id);
    const { rev } = await readJson(req);
    const row = await records.update(doc.path, async (old) => {
      const row = personal(seeable(old, user));
      const me = ownerOf(user);
      checkSeenRev(row, me, rev);
      const live = liveOf(row);
      for (const v of row.releases.filter((x) => x.publishAt <= Date.now())) await records.create(`${doc.history}${v.id}.json`, v);
      row.releases = [];
      row.rev += 1;
      // What was live stays as a draft everyone who edits can see, so the item is not lost from view.
      if (live && !row.drafts[me]) row.drafts[me] = { value: live.value, rev: row.rev, at: Date.now(), by: user.email, share: 'all' };
      return row;
    });
    await doc.changed();
    await hooks.emit({ event: 'unpublished', ...doc.identify(row), by: user.email });
    return json(describeFor(row, user));
  });

  route('DELETE', `${ITEMS}/([\\w-]+)`, forTokens('editor', COLLECTION_SCOPE), async ({ req, user, params: [name, id] }) => {
    const doc = itemDoc(name, id);
    const { rev } = await readJson(req);
    let slug,
      wasLive = false;
    await records.update(doc.path, (row) => {
      seeable(row, user);
      checkSeenRev(row, ownerOf(user), rev);
      wasLive = !!liveOf(row);
      // Editors may delete their drafts; anything visitors have seen or will see, or others are working on, needs a publisher.
      if (row.firstPublished && RANK[user.role] < RANK.publisher) throw new HttpError(403, 'Only a publisher can delete this');
      if (RANK[user.role] < RANK.publisher && Object.keys(draftsOf(row)).some((o) => o !== ownerOf(user)))
        throw new HttpError(403, 'Others have drafts of this, so only a publisher can delete it');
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
    return withRich(json(await find(name, options, { draft: await ctx.previewOk(url.searchParams.get('preview')) })), name);
  });
  route('GET', '/public/([a-z][a-z0-9_-]*)/([a-z0-9-]+)', null, async ({ url, params: [name, slug] }) => {
    const item = await findBySlug(
      name,
      slug,
      { expand: url.searchParams.get('expand') ?? undefined },
      { draft: await ctx.previewOk(url.searchParams.get('preview')) },
    );
    if (!item) throw new HttpError(404, 'Not found');
    return withRich(json(item), name);
  });

  // ---- Nested collections: one arrangement per collection (what sits inside what, in order) ----------------------
  const treePath = (c) => `trees/${c.name}.json`;
  const nestedFor = (name) => {
    const c = collectionFor(name);
    if (!c.nested) throw new HttpError(400, `${c.label} is not a nested collection`);
    return c;
  };
  /** Published items as a tree: [{ ...item, children: [...] }]. tree('menu', { expand }, { draft }). */
  async function tree(name, options = {}, { draft = false } = {}) {
    const c = nestedFor(name);
    const age = draft ? 0 : publicAge;
    const rows = await records.list(`items/${c.name}/`, age);
    const items = await expandItems(c, rows.map((r) => publicItem(r, draft)).filter(Boolean), options.expand, draft);
    return nestItems(items, (await records.read(treePath(c), age))?.nodes);
  }

  // For the dashboard: every item (published or not) with its title, and the arrangement.
  route('GET', '/collections/([a-z][a-z0-9_-]*)/tree', forTokens('editor', COLLECTION_SCOPE), async ({ user, params: [name] }) => {
    const c = nestedFor(name);
    const saved = await records.read(treePath(c));
    const rows = (await records.list(`items/${c.name}/`)).filter(exists);
    const me = ownerOf(user);
    const items = rows.map((row) => {
      const live = liveOf(row);
      const mine = draftsOf(row)[me]?.value;
      const title = String((live?.value ?? mine)?.[c.titleField] ?? '') || row.slug;
      return { id: row.id, title, live: !!live, createdAt: row.createdAt };
    });
    return json({ nodes: saved?.nodes ?? [], rev: saved?.rev ?? 0, maxDepth: c.nested.maxDepth, items });
  });

  // Arranging is a publishing act: it changes the live site at once, like redirects.
  route(
    'PUT',
    '/collections/([a-z][a-z0-9_-]*)/tree',
    forTokens('publisher', COLLECTION_SCOPE),
    async ({ req, user, ip, params: [name] }) => {
      const c = nestedFor(name);
      const { nodes, rev } = await readJson(req);
      const existing = new Set((await records.list(`items/${c.name}/`)).filter(exists).map((r) => r.id));
      const checked = checkTree(c, nodes, existing);
      const saved = await records.update(treePath(c), (row) => {
        if ((row?.rev ?? 0) !== rev) throw new HttpError(409, 'Someone else changed this arrangement. Reload to see it.');
        return { nodes: checked, rev: (row?.rev ?? 0) + 1, at: Date.now(), by: user.email };
      });
      await ctx.audit(user, ip, 'Arranged', [c.name]);
      return json({ nodes: saved.nodes, rev: saved.rev });
    },
  );

  route('GET', '/trees/([a-z][a-z0-9_-]*)', null, async ({ url, params: [name] }) =>
    withRich(
      json(
        await tree(
          name,
          { expand: url.searchParams.get('expand') ?? undefined },
          { draft: await ctx.previewOk(url.searchParams.get('preview')) },
        ),
      ),
      name,
    ),
  );

  return { collectionFor, reindex, reindexAll, search, find, findBySlug, itemDoc, richSets, tree };
}
