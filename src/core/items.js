// Collections and their items: queries for pages and the public API, the database index, and the item routes.
import { randomBytes } from 'node:crypto';
import * as s from '../security.js';
import { Conflict } from '../storage.js';
import { allowsCollection, allowsItem, limitsItems } from '../access.js';
import { itemUrl, prefixPath } from '../seo.js';
import { toCsv, parseCsv, cellOf, valueOf } from '../csv.js';
import { withDerived } from '../derived.js';
import {
  cleanItem,
  checkRequired,
  slugify,
  indexDoc,
  dashboardText,
  parseQuery,
  whereFrom,
  queryInMemory,
  matchingKeys,
  relationIds,
  fieldsOut,
  richPaths,
  checkTree,
  nestItems,
  translatedFields,
  cleanTranslation,
  mergeTranslation,
} from '../collections.js';
import {
  HttpError,
  RANK,
  PAGE,
  liveOf,
  exists,
  itemPath,
  json,
  publicJson,
  readJson,
  readBody,
  forTokens,
  COLLECTION_SCOPE,
  ITEM_SCOPE,
  NEW_ITEM_SCOPE,
  versionId,
} from './shared.js';
import { ownerOf, draftsOf, personal, checkOwnRev, checkSeenRev, setOwnDraft, describeFor, visibleTo, previewValue } from './drafts.js';

export const ITEMS = '/collections/([a-z][a-z0-9_-]*)/items';

export function setupItems(ctx) {
  const { route, storage, records, collections, hooks, richOpts, publicAge, languages } = ctx;

  // ---- Languages: a translation of an item is a document of its own, beside it -----------------------------------
  const translationPath = (name, lang, id) => `translations/${lang}/${name}/${id}.json`;
  /** Where a slug is claimed: per collection, and per language for translated slugs. */
  const slugKey = (c, slug, lang = null) => `slugs/${c.name}/${s.sha256(lang ? `${lang}\n${slug}` : String(slug))}.json`;
  /** A language other than the default, or null for the default (or when none is asked for). */
  const otherLang = (lang) => {
    if (lang === undefined || lang === null || lang === '') return null;
    if (!languages?.all.includes(lang)) throw new HttpError(400, 'Unknown language');
    return lang === languages.default ? null : lang;
  };
  /** The value of a translation that visitors (or a preview link's maker) see, or null. */
  const translationValue = (row, draft) => {
    if (!exists(row)) return null;
    return (draft ? previewValue(row, draft) : null) ?? liveOf(row)?.value ?? null;
  };
  /** Every translation of a collection's items into one language, by item id. */
  const translationsOf = async (c, lang, age) =>
    new Map((await records.list(`translations/${lang}/${c.name}/`, age)).filter(exists).map((r) => [r.id, r]));

  const collectionFor = (name) => {
    const c = collections.get(name);
    if (!c) throw new HttpError(404, 'No such collection');
    return c;
  };

  /**
   * Brings the database index in line with the stored item, again if it changed meanwhile: its own rows and, with
   * languages, its rows in each other language (the item as it reads there), kept under its translation's key.
   * key: the item's key, or one of its translations' (as due() may give).
   */
  async function reindex(c, key) {
    if (!storage.index) return;
    const id = key
      .split('/')
      .pop()
      .replace(/\.json$/, '');
    const path = itemPath(c.name, id);
    const langs = [null, ...(languages?.others ?? [])];
    const same = async (k, before) => {
      const now = await records.read(k);
      return now === before || JSON.stringify(now) === JSON.stringify(before);
    };
    for (let attempt = 0; attempt < 5; attempt++) {
      // The item is read once for every language.
      const row = await records.read(path);
      const trs = await Promise.all(langs.map((lang) => (lang ? records.read(translationPath(c.name, lang, id)) : null)));
      let clash = false;
      for (const [i, lang] of langs.entries()) {
        const at = lang ? translationPath(c.name, lang, id) : path;
        const tr = trs[i];
        const doc = indexDoc(c, row, Date.now(), { translation: translationValue(tr) ?? undefined });
        // The item's own row also holds what the dashboard searches, drafts included.
        if (doc && !lang) doc.dashboard = dashboardText(row);
        // A scheduled translation changes the item in that language when it goes live.
        const coming = exists(tr) ? tr.releases.filter((v) => v.publishAt > Date.now()).map((v) => v.publishAt) : [];
        if (doc && coming.length) doc.nextAt = Math.min(doc.nextAt ?? Infinity, ...coming);
        try {
          // Rows already made from the same doc stay as they are: a draft saved leaves the other languages' rows alone.
          await storage.index.sync(at, doc, s.sha256(JSON.stringify(doc)));
        } catch (e) {
          if (!(e instanceof Conflict)) throw e;
          clash = true;
        }
      }
      // Changed meanwhile: index it again as it is now.
      if (
        !clash &&
        (await same(path, row)) &&
        (await Promise.all(langs.map((lang, i) => !lang || same(translationPath(c.name, lang, id), trs[i])))).every(Boolean)
      )
        break;
    }
  }
  /** Indexes many items, a few at a time. */
  async function reindexEach(c, keys) {
    for (let i = 0; i < keys.length; i += 12) await Promise.all(keys.slice(i, i + 12).map(({ key }) => reindex(c, key)));
  }

  // Every write to an item or a translation (a draft saved, shared or discarded too) brings its index rows up to date.
  if (storage.index)
    records.watch(/^(items|translations\/[a-z]{2,3})\/[^/]+\/[\w-]+\.json$/, async (key) => {
      const c = collections.get(key.split('/').at(-2));
      if (c) await reindex(c, key);
    });

  // Rebuilds a collection's index when its fields have changed since it was built.
  const prepared = new Map();
  function prepare(c) {
    if (!prepared.has(c.name)) {
      prepared.set(
        c.name,
        (async () => {
          const path = `schema/${c.name}.json`;
          // Languages count too: each has its own rows, and a field's translate setting changes what they hold.
          // "dashboard": rows hold the dashboard's search text, "links" the ids of relations to several items (indexes
          // built before either are rebuilt).
          const hash = s.sha256(
            JSON.stringify([
              [...c.fields.values()].map((f) => [f.name, f.type, f.translate, !!f.many]),
              languages?.all ?? [],
              'dashboard',
              'links',
            ]),
          );
          if ((await records.read(path))?.hash === hash) return;
          await storage.index.clear(c.name);
          await reindexEach(c, await storage.list(`items/${c.name}/`));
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
      await reindexEach(c, await storage.list(`items/${c.name}/`));
    }
  }

  // Only the published fields: never drafts or who wrote them. A preview link ({ by }) shows its maker's drafts.
  // In another language (lang), the published translation (tr, its row) takes the place of the fields it fills in,
  // and its own slug the item's once it is published.
  // An item merged with its translation, kept per (value, translation) pair so its derived values are reused too.
  const merged = new WeakMap();
  const publicItem = (row, draft = false, c = null, lang = null, tr = null) => {
    if (!exists(row)) return null;
    const translated = lang ? translationValue(tr, draft) : null;
    const inLang = (value) => {
      if (!translated) return value;
      if (!value || typeof value !== 'object' || typeof translated !== 'object') return mergeTranslation(c, value, translated);
      let pairs = merged.get(value);
      if (!pairs) merged.set(value, (pairs = new WeakMap()));
      let out = pairs.get(translated);
      if (!out) pairs.set(translated, (out = mergeTranslation(c, value, translated)));
      return out;
    };
    const slug = translated && tr.slug ? tr.slug : row.slug;
    const language = lang ? { lang } : {};
    if (draft) {
      const value = previewValue(row, draft);
      return value
        ? {
            ...withDerived(c, inLang(value)),
            id: row.id,
            slug,
            createdAt: row.createdAt,
            publishedAt: row.firstPublished ?? row.createdAt,
            ...language,
          }
        : null;
    }
    const live = liveOf(row);
    return live
      ? {
          ...withDerived(c, inLang(live.value)),
          id: row.id,
          slug,
          createdAt: row.createdAt,
          publishedAt: row.firstPublished ?? live.publishAt,
          modifiedAt: live.publishAt,
          ...language,
        }
      : null;
  };

  /** Replaces relation ids with the published items they point to (one level). */
  async function expandItems(c, items, expand, draft, lang = null) {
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
      // The related items and their translations, read together.
      const age = draft ? 0 : publicAge;
      const read = await records.readMany(
        [...ids.map((id) => itemPath(f.collection, id)), ...(lang ? ids.map((id) => translationPath(f.collection, lang, id)) : [])],
        age,
      );
      const found = new Map(
        ids.map((id, i) => [id, publicItem(read[i], draft, collections.get(f.collection), lang, lang ? read[ids.length + i] : null)]),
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

  /*
   * The published items' keys for each query, in order, while the collection is unchanged: the record cache hands
   * out the same objects until something changes, and a scheduled version coming due starts again. Every page of a
   * list, and every page showing the same list, then skips the filter and sort.
   */
  const queried = new Map(); // collection -> { rows, nextAt, byQuery: Map(query -> keys) }
  function keptKeys(c, rows, q) {
    const now = Date.now();
    let kept = queried.get(c.name);
    const same = kept && kept.rows.length === rows.length && now < kept.nextAt && rows.every((r, i) => r === kept.rows[i]);
    if (!same) {
      const docsNow = rows.map((row) => ({ key: itemPath(c.name, row.id), doc: docOf(c, row, false, now) }));
      const nextAt = docsNow.reduce((n, d) => Math.min(n, d.doc?.nextAt ?? Infinity), Infinity);
      queried.set(c.name, (kept = { rows, docs: docsNow, nextAt, byQuery: new Map() }));
    }
    const name = JSON.stringify([q.where, q.search, q.sort]);
    let keys = kept.byQuery.get(name);
    if (!keys) {
      if (kept.byQuery.size >= 100) kept.byQuery.clear();
      kept.byQuery.set(name, (keys = matchingKeys(kept.docs, q)));
    }
    return keys;
  }

  /**
   * What a collection's published items are made from, from one listing: the records (items, and translations in
   * another language), when a scheduled version next comes due, and items() to build the published items. The
   * record cache hands out the same objects while nothing changes, so a caller can tell an unchanged collection.
   */
  async function publishedSource(c, { draft = false, lang = null } = {}) {
    const other = otherLang(lang);
    const age = draft ? 0 : publicAge;
    const trs = other ? await translationsOf(c, other, age) : null;
    const rows = await records.list(`items/${c.name}/`, age);
    const parts = trs ? [...rows, ...trs.values()] : rows;
    const now = Date.now();
    let nextAt = Infinity;
    for (const r of parts) for (const v of r.releases ?? []) if (v.publishAt > now && v.publishAt < nextAt) nextAt = v.publishAt;
    const items = () => rows.map((r) => publicItem(r, draft, c, other, trs?.get(r.id))).filter(Boolean);
    return { parts, nextAt, items };
  }

  /**
   * Every published item of a collection (or what a preview shows), in no particular order, from one listing: for
   * counting and the site search, which need all of them and no sorting.
   */
  const allPublished = async (c, options) => (await publishedSource(c, options)).items();

  async function search(c, options, { draft = false, counts = true } = {}) {
    const q = parseQuery(c, options);
    const lang = otherLang(options.lang);
    const age = draft ? 0 : publicAge;
    let trs = null; // id -> translation in lang
    let found;
    // Searched in memory, the rows just listed are the records themselves: no need to read them again.
    let listed = null;
    if (lang && storage.index && !draft) {
      // Each language has its own rows in the index, under its translations' keys.
      await prepare(c);
      for (const key of await storage.index.due(c.name, Date.now())) await reindex(c, key);
      const hit = await storage.index.query(c.name, q, `translations/${lang}/${c.name}/`);
      found = {
        ...hit,
        keys: hit.keys.map((k) =>
          itemPath(
            c.name,
            k
              .split('/')
              .pop()
              .replace(/\.json$/, ''),
          ),
        ),
      };
      // Only the translations of the items on this page.
      const ids = found.keys.map((k) => k.slice(`items/${c.name}/`.length, -'.json'.length));
      const read = await records.readMany(
        ids.map((id) => translationPath(c.name, lang, id)),
        age,
      );
      trs = new Map(ids.map((id, i) => [id, read[i]]).filter(([, r]) => exists(r)));
    } else if (lang) {
      // In another language, what is searched and sorted is the item as it reads in that language.
      trs = await translationsOf(c, lang, age);
      const rows = await records.list(`items/${c.name}/`, age);
      listed = new Map(rows.map((row) => [itemPath(c.name, row.id), row]));
      const now = Date.now();
      found = queryInMemory(
        rows.map((row) => {
          const preview = draft ? draftsOf(row)[draft.by]?.value : undefined;
          const translation = translationValue(trs.get(row.id), draft) ?? undefined;
          return { key: itemPath(c.name, row.id), doc: indexDoc(c, row, now, { draft: preview, translation }) };
        }),
        q,
      );
    } else if (storage.index && !draft) {
      await prepare(c);
      for (const key of await storage.index.due(c.name, Date.now())) await reindex(c, key);
      found = await storage.index.query(c.name, q);
    } else {
      const rows = await records.list(`items/${c.name}/`, age);
      listed = new Map(rows.map((row) => [itemPath(c.name, row.id), row]));
      const keys = draft ? null : keptKeys(c, rows, q);
      found = keys
        ? { keys: keys.slice(q.offset, q.offset + q.limit), total: keys.length }
        : queryInMemory(
            rows.map((row) => ({ key: itemPath(c.name, row.id), doc: docOf(c, row, draft, Date.now()) })),
            q,
          );
    }
    // The record itself decides what is published, so a stale index cannot leak a draft.
    const rows = listed ? found.keys.map((k) => listed.get(k)) : await records.readMany(found.keys, age);
    const items = await expandItems(
      c,
      rows.map((r) => r && publicItem(r, draft, c, lang, trs?.get(r.id))).filter(Boolean),
      options.expand,
      draft,
      lang,
    );
    // A taxonomy's terms say where their archive is and how many items each holds.
    const out = c.archive && counts ? await ctx.termCounts(c, items, { draft, lang }) : items;
    return { items: out, total: found.total, limit: q.limit, offset: q.offset };
  }

  /** Published items: find('posts', { where, search, sort, limit, offset, expand }). */
  const find = async (name, options = {}, mode) => search(collectionFor(name), options, mode);
  /** findBySlug('posts', slug, { expand, lang }). In another language, its own slug finds the item once that
   *  translation is published; the default language's slug finds it too. */
  async function findBySlug(name, slug, options = {}, { draft = false } = {}) {
    const c = collectionFor(name);
    const lang = otherLang(options.lang);
    const age = draft ? 0 : publicAge;
    const look = async (ref) => {
      const row = ref && (await records.read(itemPath(c.name, ref.id), age));
      const tr = row && lang ? await records.read(translationPath(c.name, lang, row.id), age) : null;
      return row ? { row, tr } : null;
    };
    let found = lang ? await look(await records.read(slugKey(c, slug, lang), age)) : null;
    // A translated slug counts only once its translation is published (or previewed), and only as that translation's.
    if (found && (found.tr?.slug !== String(slug) || !translationValue(found.tr, draft))) found = null;
    found ??= await look(await records.read(slugKey(c, slug), age));
    const item = found && publicItem(found.row, draft, c, lang, found.tr);
    return item ? (await expandItems(c, [item], options.expand, draft, lang))[0] : null;
  }

  /** Each language's slug for an item, for addresses in other languages (hreflang, the sitemap). */
  /** Every translation record of a collection in each other language: Map(lang -> Map(id -> record)), one listing each. */
  async function translationTable(c, age = publicAge) {
    const langs = languages?.others ?? [];
    const lists = await Promise.all(langs.map((lang) => records.list(`translations/${lang}/${c.name}/`, age)));
    return new Map(langs.map((lang, i) => [lang, new Map(lists[i].map((r) => [r.id, r]))]));
  }

  /** An item's slug in each language. table: from translationTable, to look many items up without a read each. */
  async function slugsOf(c, row, age = publicAge, table = null) {
    const out = languages ? { [languages.default]: row.slug } : {};
    for (const lang of languages?.others ?? []) {
      const tr = table ? table.get(lang)?.get(row.id) : await records.read(translationPath(c.name, lang, row.id), age);
      out[lang] = tr?.slug && liveOf(tr) ? tr.slug : row.slug;
    }
    return out;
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
      identify: (row) => ({ kind: 'item', collection: c.name, id, slug: row.slug, url: c.seo ? itemUrl(c, row.slug) : undefined }),
    };
  };

  /** Where an item's translation into `lang` lives, for the same routes. Only the translated fields are kept. */
  const translationDoc = (name, id, lang) => {
    const c = collectionFor(name);
    if (!languages?.others.includes(lang)) throw new HttpError(404, 'No such language');
    if (!translatedFields(c).length) throw new HttpError(400, `${c.label} has nothing to translate`);
    const path = translationPath(c.name, lang, id);
    return {
      c,
      lang,
      path,
      history: `history/${s.sha256(path)}/`,
      personal: true,
      publishable: async (value) => {
        if (!exists(await records.read(itemPath(c.name, id)))) throw new HttpError(404, 'No such content');
        cleanTranslation(c, value, richOpts);
      },
      restore: (value) => cleanTranslation(c, value, richOpts),
      identify: (row) => {
        const slug = row.slug ?? row.itemSlug;
        return { kind: 'item', collection: c.name, id, lang, slug, url: c.seo ? prefixPath(languages, lang, itemUrl(c, slug)) : undefined };
      },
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
          derived: c.derived ? ['excerpt', 'readingTime'] : [],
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

  /** For the dashboard's lists: each item's status in each other language (null: not translated). */
  async function withTranslations(c, entries, user) {
    if (!languages || !translatedFields(c).length) return entries;
    // Every translation of every item listed, in one go.
    const pairs = entries.flatMap((e) => languages.others.map((lang) => [e, lang]));
    const read = await records.readMany(pairs.map(([e, lang]) => translationPath(c.name, lang, e.id)));
    const byItem = new Map(entries.map((e) => [e, {}]));
    pairs.forEach(([e, lang], i) => {
      const tr = read[i];
      byItem.get(e)[lang] = exists(tr) && visibleTo(tr, user) ? describeFor(tr, user).status : null;
    });
    return entries.map((e) => ({ ...e, translations: byItem.get(e) }));
  }

  // The dashboard's list: drafts, newest first.
  route('GET', ITEMS, forTokens('editor', COLLECTION_SCOPE), async ({ url, user, params: [name] }) => {
    const c = collectionFor(name);
    const term = (url.searchParams.get('search') ?? '').toLowerCase();
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    // limit: how many on a page, up to 200 (the dashboard reads every page made there at once).
    const size = Math.min(200, Math.max(1, Math.floor(Number(url.searchParams.get('limit'))) || PAGE));
    // Someone limited to some items sees only those, so the list is read whole and filtered.
    const limited = user.role !== 'admin' && limitsItems(user.scope, c.name);
    const theirs = (r) => !limited || allowsItem(user.scope, c.name, r.id, r, ownerOf(user));
    if (!term && !limited) {
      // No search: order by last change using the listing alone and read only the rows on this page.
      const names = (await records.keys(`items/${c.name}/`)).slice().sort((a, b) => b.modified - a.modified || (a.key < b.key ? 1 : -1));
      // Items nobody has published and whose drafts are not shared with this person stay out of sight.
      const page = (await records.readMany(names.slice(offset, offset + size).map(({ key }) => key))).filter(exists);
      const seen = page.filter((r) => visibleTo(r, user));
      return json({
        total: names.length - (page.length - seen.length),
        items: await withTranslations(
          c,
          seen.map((r) => describeFor(r, user)),
          user,
        ),
      });
    }
    // On a database, it narrows the search to the items whose text holds the term, drafts included; each is then checked
    // here as before (what this person may see). Terms with JSON punctuation are searched the long way.
    let candidates;
    if (term && storage.index && !/["\\[\]{},:]/.test(term)) {
      await prepare(c);
      candidates = (await records.readMany(await storage.index.dashboard(c.name, term))).filter(Boolean);
    }
    const rows = (candidates ?? (await records.list(`items/${c.name}/`)))
      .filter((r) => exists(r) && visibleTo(r, user) && theirs(r))
      .map((r) => describeFor(r, user))
      .filter((e) => !term || `${e.slug} ${JSON.stringify([e.value, e.shared.map((d) => d.value)])}`.toLowerCase().includes(term))
      .sort((a, b) => (term ? b.createdAt - a.createdAt : b.updatedAt - a.updatedAt || b.createdAt - a.createdAt));
    return json({ total: rows.length, items: await withTranslations(c, rows.slice(offset, offset + size), user) });
  });

  // ---- CSV: a collection to a spreadsheet and back --------------------------------------------------

  const MAX_IMPORT_ROWS = 1000;

  // Every item this person can see, as they see it (their own draft, or what is live).
  route('GET', '/collections/([a-z][a-z0-9_-]*)/export\\.csv', forTokens('editor', COLLECTION_SCOPE), async ({ user, params: [name] }) => {
    const c = collectionFor(name);
    const limited = user.role !== 'admin' && limitsItems(user.scope, c.name);
    const rows = (await records.list(`items/${c.name}/`))
      .filter((r) => exists(r) && visibleTo(r, user) && (!limited || allowsItem(user.scope, c.name, r.id, r, ownerOf(user))))
      .map((r) => describeFor(r, user))
      .sort((a, b) => a.createdAt - b.createdAt);
    const fields = [...c.fields.values()];
    const body = toCsv([
      ['id', 'slug', 'status', ...fields.map((f) => f.name)],
      ...rows.map((e) => [e.id, e.slug, e.status, ...fields.map((f) => cellOf(f, e.value?.[f.name]))]),
    ]);
    return new Response(body, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${c.name}.csv"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  });

  /**
   * Rows of a CSV file become new items, each a draft of the person importing, cleaned like any saved value. A row
   * whose slug an item already has is skipped, so importing a file twice adds nothing twice. ?dryRun=1 only checks.
   * Reports { added, skipped, errors: [{ row, error }] }; with any error nothing is added.
   */
  route(
    'POST',
    '/collections/([a-z][a-z0-9_-]*)/import',
    forTokens('editor', NEW_ITEM_SCOPE),
    async ({ req, url, user, params: [name] }) => {
      const c = collectionFor(name);
      const dryRun = url.searchParams.get('dryRun') === '1';
      let table;
      try {
        table = parseCsv(await readBody(req, 4 * 1024 * 1024));
      } catch (e) {
        throw e instanceof HttpError ? e : new HttpError(400, `This is not a CSV file: ${e.message}`);
      }
      const [head = [], ...lines] = table;
      if (!lines.length) throw new HttpError(400, 'The file has no rows under its heading row');
      if (lines.length > MAX_IMPORT_ROWS) throw new HttpError(400, `A file can add at most ${MAX_IMPORT_ROWS} items at once`);
      const names = head.map((h) => h.trim());
      const fields = [...c.fields.values()].filter((f) => names.includes(f.name));
      if (!fields.length) throw new HttpError(400, `The heading row names none of the fields (${[...c.fields.keys()].join(', ')})`);
      const unknown = names.filter((n) => n && !['id', 'slug', 'status'].includes(n) && !c.fields.has(n));
      const errors = [];
      const planned = [];
      const slugs = new Set();
      for (const [i, cells] of lines.entries()) {
        const at = (n) => cells[names.indexOf(n)] ?? '';
        try {
          const raw = Object.fromEntries(fields.map((f) => [f.name, valueOf(f, at(f.name))]));
          const clean = cleanItem(c, raw, richOpts);
          const slug = slugify(at('slug') || clean[c.titleField]);
          if (!slug) throw new HttpError(400, 'It has no title or slug');
          if (slugs.has(slug)) throw new HttpError(400, `The slug ${slug} is in the file twice`);
          slugs.add(slug);
          planned.push({ row: i + 2, slug, clean, existed: !!(await records.read(slugKey(c, slug))) });
        } catch (e) {
          errors.push({ row: i + 2, error: e.message });
        }
      }
      const skipped = planned.filter((p) => p.existed).map((p) => ({ row: p.row, slug: p.slug }));
      const toAdd = planned.filter((p) => !p.existed);
      if (dryRun || errors.length) return json({ dryRun, added: dryRun && !errors.length ? toAdd.length : 0, skipped, errors, unknown });
      for (const p of toAdd) {
        const id = randomBytes(12).toString('hex');
        const slug = await claimSlug(c, p.slug, id);
        const row = setOwnDraft(
          { id, slug, createdAt: Date.now(), createdBy: ownerOf(user), rev: 0, releases: [], drafts: {} },
          p.clean,
          user,
        );
        await records.create(itemPath(c.name, id), row);
      }
      return json({ dryRun, added: toAdd.length, skipped, errors, unknown });
    },
  );

  /** The row, if it exists and this person can see something of it. */
  const seeable = (row, user) => {
    if (!exists(row) || !visibleTo(row, user)) throw new HttpError(404, 'No such content');
    return row;
  };
  route('GET', `${ITEMS}/([\\w-]+)`, forTokens('editor', ITEM_SCOPE), async ({ user, params: [name, id] }) =>
    json(describeFor(seeable(await records.read(itemDoc(name, id).path), user), user)),
  );

  // ---- Translations: /collections/<name>/items/<id>/translations/<lang> -----------------------------------------
  const TRANSLATION = `${ITEMS}/([\\w-]+)/translations/([a-z]{2,3})`;
  /** A translation as one person sees it, with the item's own slug. One nobody has started is empty. */
  const describeTranslation = (doc, row, user) => ({
    ...describeFor(row ?? { id: doc.path, rev: 0, releases: [], drafts: {} }, user),
    id: doc.path
      .split('/')
      .pop()
      .replace(/\.json$/, ''),
    lang: doc.lang,
    slug: row?.slug ?? null,
  });
  route('GET', TRANSLATION, forTokens('editor', ITEM_SCOPE), async ({ user, params: [name, id, lang] }) => {
    const doc = translationDoc(name, id, lang);
    seeable(await records.read(itemPath(doc.c.name, id)), user);
    const row = await records.read(doc.path);
    return json(describeTranslation(doc, exists(row) ? row : null, user));
  });
  // Several items at once, for the page editor (a list of cards would otherwise be a request each): what GET of each
  // item (and its translation, with lang) gives, or null for one this person may not see. The same checks as there.
  route(
    'GET',
    '/collections/([a-z][a-z0-9_-]*)/items-by-id',
    forTokens('editor', COLLECTION_SCOPE),
    async ({ url, user, params: [name] }) => {
      const c = collectionFor(name);
      const ids = [...new Set((url.searchParams.get('ids') ?? '').split(',').filter(Boolean))];
      if (!ids.length || ids.length > 100 || ids.some((id) => !/^[\w-]{1,64}$/.test(id)))
        throw new HttpError(400, 'Give between 1 and 100 item ids');
      const lang = url.searchParams.get('lang');
      const docs = lang ? ids.map((id) => translationDoc(c.name, id, lang)) : null;
      const limited = user.role !== 'admin' && limitsItems(user.scope, c.name);
      const rows = await records.readMany(ids.map((id) => itemPath(c.name, id)));
      const trs = docs ? await records.readMany(docs.map((d) => d.path)) : [];
      const items = {};
      ids.forEach((id, i) => {
        const row = rows[i];
        // As the router checks one item: only a well-formed id names one of theirs.
        const allowed = !limited || allowsItem(user.scope, c.name, id, /^[a-f0-9]{24}$/.test(id) ? row : null, ownerOf(user));
        if (!exists(row) || !visibleTo(row, user) || !allowed) {
          items[id] = null;
          return;
        }
        items[id] = {
          item: describeFor(row, user),
          ...(docs && { translation: describeTranslation(docs[i], exists(trs[i]) ? trs[i] : null, user) }),
        };
      });
      return json({ items });
    },
  );

  // Saving changes the person's own draft of the translation. Its slug is chosen the first time one is given (or
  // the title is translated) and then kept for good, like the item's own.
  route('PUT', TRANSLATION, forTokens('editor', ITEM_SCOPE), async ({ req, user, params: [name, id, lang] }) => {
    const doc = translationDoc(name, id, lang);
    const item = seeable(await records.read(itemPath(doc.c.name, id)), user);
    const { value, rev, slug: wanted } = await readJson(req);
    const clean = cleanTranslation(doc.c, value, richOpts);
    const title = doc.c.fields.get(doc.c.titleField)?.translate ? clean[doc.c.titleField] : '';
    const before = await records.read(doc.path);
    const slug = !before?.slug && (wanted || title) ? await claimSlug(doc.c, slugify(wanted || title), id, lang) : null;
    const row = await records.update(doc.path, (old) => {
      const row =
        old && !old.deleted ? personal(old) : { id, lang, itemSlug: item.slug, createdAt: Date.now(), rev: 0, releases: [], drafts: {} };
      if (old && !old.deleted) checkOwnRev(row, ownerOf(user), rev);
      else if ((rev ?? 0) !== 0) throw new HttpError(409, 'This was changed meanwhile. Reload to see the latest version');
      row.slug ??= slug;
      return setOwnDraft(row, clean, user);
    });
    return json(describeTranslation(doc, row, user));
  });
  // Takes one language's translation off the site: that language shows the default language's text again.
  route('POST', `${TRANSLATION}/unpublish`, forTokens('publisher', ITEM_SCOPE), async ({ req, user, params: [name, id, lang] }) => {
    const doc = translationDoc(name, id, lang);
    const { rev } = await readJson(req);
    const row = await records.update(doc.path, async (old) => {
      const row = personal(seeable(old, user));
      const me = ownerOf(user);
      checkSeenRev(row, me, rev);
      const live = liveOf(row);
      for (const v of row.releases.filter((x) => x.publishAt <= Date.now())) await records.create(`${doc.history}${v.id}.json`, v);
      row.releases = [];
      row.rev += 1;
      if (live && !row.drafts[me]) row.drafts[me] = { value: live.value, rev: row.rev, at: Date.now(), by: user.email, share: 'all' };
      return row;
    });
    await hooks.emit({ event: 'unpublished', ...doc.identify(row), by: user.email });
    return json(describeTranslation(doc, row, user));
  });

  /**
   * Claims a slug for an item in one language. With languages, an address must mean one item in every language (an
   * item without a slug of its own in a language uses its default one there), so a slug another item holds in any
   * language is taken.
   */
  async function claimSlug(c, wanted, id, lang = null) {
    const others = [null, ...(languages?.others ?? [])].filter((l) => l !== lang);
    const free = async (slug) => {
      for (const l of others) {
        const ref = await records.read(slugKey(c, slug, l));
        if (ref && ref.id !== id) return false;
      }
      return records.create(slugKey(c, slug, lang), { id });
    };
    for (let n = 1; n <= 30; n++) {
      const slug = n === 1 ? wanted : `${wanted}-${n}`;
      if (await free(slug)) return slug;
    }
    const slug = `${wanted}-${randomBytes(4).toString('hex')}`;
    await records.create(slugKey(c, slug, lang), { id });
    return slug;
  }

  route('POST', ITEMS, forTokens('editor', NEW_ITEM_SCOPE), async ({ req, user, params: [name] }) => {
    const c = collectionFor(name);
    const { value, slug: wanted } = await readJson(req);
    const clean = cleanItem(c, value, richOpts);
    const id = randomBytes(12).toString('hex');
    // The slug is fixed for good, so links to the item keep working.
    const slug = await claimSlug(c, slugify(wanted || clean[c.titleField]), id);
    // A new item is its maker's draft until they share or publish it.
    // createdBy: whose item it is, for people limited to their own items.
    const row = setOwnDraft({ id, slug, createdAt: Date.now(), createdBy: ownerOf(user), rev: 0, releases: [], drafts: {} }, clean, user);
    await records.create(itemPath(c.name, id), row);
    return json(describeFor(row, user), 201);
  });

  route('PUT', `${ITEMS}/([\\w-]+)`, forTokens('editor', ITEM_SCOPE), async ({ req, user, params: [name, id] }) => {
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

  route('POST', `${ITEMS}/([\\w-]+)/unpublish`, forTokens('publisher', ITEM_SCOPE), async ({ req, user, params: [name, id] }) => {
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
    await hooks.emit({ event: 'unpublished', ...doc.identify(row), by: user.email });
    return json(describeFor(row, user));
  });

  // Deleting puts an item in the bin (the bin option): gone from visitors and lists, its history, translations and address
  // kept so it can come back as it was. Without a bin, or when the bin is emptied, it is erased.
  route('DELETE', `${ITEMS}/([\\w-]+)`, forTokens('editor', ITEM_SCOPE), async ({ req, user, params: [name, id] }) => {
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
      if (ctx.binDays) return { ...row, deleted: true, binned: { at: Date.now(), by: user.email }, rev: row.rev + 1 };
      return { deleted: true, rev: row.rev };
    });
    if (!ctx.binDays) await eraseItem(doc.c, id, slug);
    if (wasLive) await hooks.emit({ event: 'deleted', ...doc.identify({ slug }), by: user.email });
    return json({ removed: true, binned: !!ctx.binDays });
  });

  /**
   * Adds an item from an import (WordPress): cleaned like any saved value, at its own slug. When that slug is taken the
   * item is left alone and reported as already there, so running an import again adds nothing twice. Published items
   * keep their original date; drafts belong to `owner` and are shared with everyone who edits.
   */
  async function importItem(c, value, { slug: wanted, owner, by, createdAt = Date.now(), publishAt = null, dryRun = false }) {
    const clean = cleanItem(c, value, richOpts);
    const slug = slugify(wanted || clean[c.titleField]);
    if (!slug) throw new HttpError(400, 'It has no title or address');
    const held = await records.read(slugKey(c, slug));
    if (held) return { id: held.id, slug, existed: true };
    if (dryRun) return { id: null, slug, existed: false };
    if (c.name === 'site-pages' && publishAt !== null && ctx.checkPagePath) await ctx.checkPagePath(null, clean);
    const id = randomBytes(12).toString('hex');
    const got = await claimSlug(c, slug, id);
    const now = Date.now();
    const row = { id, slug: got, createdAt, createdBy: owner, rev: 1, releases: [], drafts: {}, updatedAt: now, updatedBy: by };
    if (publishAt !== null) {
      Object.assign(row, { firstPublished: publishAt, seq: 1 });
      row.releases.push({ id: versionId(publishAt), seq: 1, value: clean, publishAt, by });
    } else row.drafts[owner] = { value: clean, rev: 1, at: now, by, share: 'all' };
    await records.create(itemPath(c.name, id), row);
    return { id, slug: got, existed: false };
  }

  /** Removes an item for good: its record, history, address and translations. */
  async function eraseItem(c, id, slug = null) {
    const path = itemPath(c.name, id);
    for (const { key } of await storage.list(`history/${s.sha256(path)}/`)) await records.remove(key);
    const row = await records.read(path);
    slug ??= row?.slug;
    // Its address, unless another item has taken it meanwhile.
    if (slug && (await records.read(slugKey(c, slug)))?.id === id) await records.remove(slugKey(c, slug));
    // Its translations go with it: their drafts, history and slugs.
    for (const lang of languages?.others ?? []) {
      const tpath = translationPath(c.name, lang, id);
      const tr = await records.read(tpath);
      if (!tr) continue;
      for (const { key } of await storage.list(`history/${s.sha256(tpath)}/`)) await records.remove(key);
      if (tr.slug && (await records.read(slugKey(c, tr.slug, lang)))?.id === id) await records.remove(slugKey(c, tr.slug, lang));
      await records.remove(tpath);
    }
    await records.remove(path);
  }

  /** Takes an item out of the bin, as it was (live again if it was live). */
  async function unbinItem(c, id, user) {
    const path = itemPath(c.name, id);
    const row = await records.read(path);
    if (!row?.binned) throw new HttpError(404, 'That is not in the bin');
    if (row.firstPublished && RANK[user.role] < RANK.publisher) throw new HttpError(403, 'Only a publisher can bring this back');
    const live = liveOf(row);
    // A page made on the Pages screen needs its address to be free still.
    if (c.name === 'site-pages' && live && ctx.checkPagePath) await ctx.checkPagePath(id, live.value);
    const restored = await records.update(path, (r) => {
      if (!r?.binned) throw new HttpError(409, 'That is not in the bin any more');
      const { binned: _, deleted: __, ...rest } = r;
      return { ...rest, rev: r.rev + 1 };
    });
    if (live) await hooks.emit({ event: 'published', ...itemDoc(c.name, id).identify(restored), by: user.email });
    return restored;
  }

  route('GET', '/public/([a-z][a-z0-9_-]*)', null, async ({ req, url, params: [name] }) => {
    const options = {};
    for (const [k, v] of url.searchParams) if (['search', 'sort', 'limit', 'offset', 'expand', 'lang'].includes(k)) options[k] = v;
    // A repeated where.<field> asks for any of its values.
    options.where = whereFrom(url.searchParams);
    const draft = await ctx.previewOk(url.searchParams.get('preview'));
    return withRich(publicJson(req, await find(name, options, { draft }), draft), name);
  });
  route('GET', '/public/([a-z][a-z0-9_-]*)/([a-z0-9-]+)', null, async ({ req, url, params: [name, slug] }) => {
    const draft = await ctx.previewOk(url.searchParams.get('preview'));
    const item = await findBySlug(
      name,
      slug,
      { expand: url.searchParams.get('expand') ?? undefined, lang: url.searchParams.get('lang') ?? undefined },
      { draft },
    );
    if (!item) throw new HttpError(404, 'Not found');
    return withRich(publicJson(req, item, draft), name);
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
    const lang = otherLang(options.lang);
    const trs = lang ? await translationsOf(c, lang, age) : null;
    const rows = await records.list(`items/${c.name}/`, age);
    const items = await expandItems(
      c,
      rows.map((r) => publicItem(r, draft, c, lang, trs?.get(r.id))).filter(Boolean),
      options.expand,
      draft,
      lang,
    );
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
      // The arrangement places every item, so someone limited to some of them cannot change it.
      if (user.role !== 'admin' && limitsItems(user.scope, c.name))
        throw new HttpError(403, 'Your access is limited to some items here, so you cannot rearrange them');
      const { nodes, rev } = await readJson(req);
      const existing = new Set((await records.list(`items/${c.name}/`)).filter(exists).map((r) => r.id));
      const checked = checkTree(c, nodes, existing);
      const saved = await records.update(treePath(c), (row) => {
        if ((row?.rev ?? 0) !== rev) throw new HttpError(409, 'Someone else changed this arrangement. Reload to see it.');
        return { nodes: checked, rev: (row?.rev ?? 0) + 1, at: Date.now(), by: user.email };
      });
      return json({ nodes: saved.nodes, rev: saved.rev });
    },
  );

  route('GET', '/trees/([a-z][a-z0-9_-]*)', null, async ({ url, params: [name] }) =>
    withRich(
      json(
        await tree(
          name,
          { expand: url.searchParams.get('expand') ?? undefined, lang: url.searchParams.get('lang') ?? undefined },
          { draft: await ctx.previewOk(url.searchParams.get('preview')) },
        ),
      ),
      name,
    ),
  );

  /** Each language's slug for a published item, by id (for its addresses in every language). */
  const itemSlugs = async (name, id) => {
    const c = collectionFor(name);
    const row = await records.read(itemPath(c.name, id), publicAge);
    return exists(row) ? slugsOf(c, row) : null;
  };

  return {
    collectionFor,
    allPublished,
    publishedSource,
    reindex,
    reindexAll,
    search,
    find,
    findBySlug,
    itemDoc,
    translationDoc,
    slugsOf,
    translationTable,
    itemSlugs,
    richSets,
    tree,
    eraseItem,
    unbinItem,
    importItem,
  };
}
