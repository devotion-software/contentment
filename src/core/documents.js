// Page content and publishing: entries, drafts, history, reviews, comments, scheduled releases and preview links.
import * as s from '../security.js';
import { allowsPage, allowsCollection } from '../access.js';
import {
  HttpError,
  MAX_VERSIONS,
  newestFirst,
  liveOf,
  entryPath,
  historyPrefix,
  exists,
  versionId,
  describe,
  mustExist,
  checkRev,
  setDraft,
  json,
  readJson,
  forTokens,
  PAGE_SCOPE,
  COLLECTION_SCOPE,
} from './shared.js';
import { ITEMS } from './items.js';

export function setupDocuments(ctx) {
  const { route, storage, records, collections, languages, hooks, richOpts, publicAge } = ctx;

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
      route(method, pattern + suffix, forTokens(role, scope), (rc) =>
        fn(rc, resolve(...rc.params.slice(0, params)), ...rc.params.slice(params)),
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

    on('GET', '/versions', 'editor', async (rc, doc) => {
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

    on('DELETE', '/scheduled/([\\w-]+)', 'publisher', async (rc, doc, id) => {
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
  documentRoutes(`${ITEMS}/([\\w-]+)`, 2, COLLECTION_SCOPE, (name, id) => ctx.itemDoc(name, id));

  /** Every content entry with its draft and status, for tools and scripts. */
  const entries = async () =>
    (await records.list('entries/'))
      .filter(exists)
      .map(describe)
      .sort((a, b) => a.key.localeCompare(b.key));

  return { getContent, previewOk, entries };
}
