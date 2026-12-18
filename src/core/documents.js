// Page content and publishing: entries, drafts, history, reviews, comments, scheduled releases and preview links.
import * as s from '../security.js';
import { allowsPage, allowsCollection, allowsItem } from '../access.js';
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
  ITEM_SCOPE,
} from './shared.js';
import { ITEMS } from './items.js';
import { splitKey } from '../sizes.js';
import { ownerOf, draftsOf, personal, canSee, checkOwnRev, setOwnDraft, empty, describeFor, describeAll, parseShare } from './drafts.js';

export function setupDocuments(ctx) {
  const { route, storage, records, collections, languages, hooks, richOpts, publicAge } = ctx;

  /**
   * Published content. Pass the keys you need to avoid reading everything.
   * draft: a preview link's record ({ by }) shows the drafts of the person who made the link, over what is live.
   */
  async function getContent(keys, { draft = false } = {}) {
    const age = draft ? 0 : publicAge;
    const rows = keys
      ? await records.readMany(
          [...new Set(keys)].map((k) => entryPath(s.checkKey(k))),
          age,
        )
      : await records.list('entries/', age);
    const out = {};
    for (const row of rows.filter(exists)) {
      const own = draft && draftsOf(row)[draft.by];
      const v = own ? { value: own.value } : liveOf(row);
      if (v) out[row.key] = { type: row.type, value: v.value };
    }
    return out;
  }

  // Preview links let someone without an account see drafts until the link expires.
  const previewPath = (token) => `previews/${s.sha256(String(token))}.json`;
  async function previewOk(token) {
    if (typeof token !== 'string' || !/^[\w-]{30,60}$/.test(token)) return false;
    const r = await records.read(previewPath(token));
    return r && r.expires > Date.now() ? { by: r.by } : false;
  }

  route('GET', '/reviews', forTokens('publisher'), async ({ user }) => {
    const mine = user.role === 'admin';
    const out = [];
    for (const r of (await records.list('entries/')).filter(exists)) {
      if (!mine && !allowsPage(user.scope, r.key)) continue;
      for (const [owner, d] of Object.entries(draftsOf(r)))
        if (d.review?.state === 'requested')
          out.push({ kind: 'page', key: r.key, title: r.key, ...d.review, by: owner, stale: d.review.rev !== d.rev });
    }
    for (const c of collections.values()) {
      if (!mine && !allowsCollection(user.scope, c.name)) continue;
      for (const r of (await records.list(`items/${c.name}/`)).filter(exists)) {
        if (!mine && !allowsItem(user.scope, c.name, r.id, r, ownerOf(user))) continue;
        for (const [owner, d] of Object.entries(draftsOf(r)))
          if (d.review?.state === 'requested')
            out.push({
              kind: 'item',
              collection: c.name,
              id: r.id,
              title: String(d.value?.[c.titleField] ?? r.slug),
              ...d.review,
              by: owner,
              stale: d.review.rev !== d.rev,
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
    await records.create(previewPath(token), { expires, by: ownerOf(user) });
    return json({ token, expires }, 201);
  });
  route('DELETE', '/previews', forTokens('publisher'), async () => {
    for (const { key } of await storage.list('previews/')) await records.remove(key);
    return json({ ok: true });
  });

  route('GET', '/entries', forTokens('editor'), async ({ url, user }) => {
    const keys = url.searchParams.get('keys')?.split(',').filter(Boolean).slice(0, 50);
    const rows = keys ? await records.readMany(keys.map((k) => entryPath(s.checkKey(k)))) : await records.list('entries/');
    return json(
      rows
        .filter(exists)
        .map((row) => describeFor(row, user))
        .filter((e) => e.value !== null || e.shared.length)
        .filter((e) => user.role === 'admin' || allowsPage(user.scope, e.key))
        .sort((a, b) => a.key.localeCompare(b.key)),
    );
  });

  const change = async (key, fn) => records.update(entryPath(s.checkKey(key)), fn);

  route('PUT', '/entries/([^/]+)', forTokens('editor', PAGE_SCOPE), async ({ req, user, params: [key] }) => {
    const { type, value, rev } = await readJson(req);
    const sized = splitKey(s.checkKey(key));
    const desktopType = sized.size
      ? (await records.read(entryPath(sized.lang ? `${sized.base}@${sized.lang}` : sized.base)))?.type
      : undefined;
    return json(
      describeFor(
        await change(key, (old) => {
          // Saving always changes the person's own draft, so only their own earlier saves can clash with it.
          const row = exists(old) ? personal(old) : { key, type, rev: old?.rev ?? 0, releases: [], drafts: {} };
          checkOwnRev(row, ownerOf(user), rev);
          const t = row.type;
          const { base, lang, size } = splitKey(key);
          if (lang !== null && !languages?.others.includes(lang)) throw new HttpError(400, 'That language is not set up');
          if ((t === 'seo') !== (base === 'seo-default' || base.startsWith('seo:')))
            throw new HttpError(400, 'Keys starting "seo" are for SEO settings');
          if (size && t === 'seo') throw new HttpError(400, 'SEO settings are the same on every screen size');
          // A phone or tablet version is the same kind of content as the desktop one it stands in for.
          if (size && desktopType && desktopType !== t) throw new HttpError(400, `The desktop version of this is ${desktopType}, not ${t}`);
          // A discarded entry keeps counting, so an old revision number can never match again.
          return setOwnDraft(row, s.cleanValue(t, value, richOpts), user);
        }),
        user,
      ),
    );
  });

  // A phone or tablet version taken away: that size shows the desktop content again. It changes the live site at once,
  // so it is for publishers; editors throw away their own unpublished version with Discard.
  route('DELETE', '/entries/([^/]+)', forTokens('publisher', PAGE_SCOPE), async ({ params: [key] }) => {
    if (!splitKey(s.checkKey(key)).size) throw new HttpError(400, 'Only a phone or tablet version can be removed');
    await change(key, (old) => {
      if (!exists(old)) throw new HttpError(404, 'There is no such version');
      return { key, deleted: true, rev: old.rev + 1 };
    });
    return json({ removed: true });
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
    const out = (doc, row, user) => (doc.personal ? describeFor(row, user) : describe(row));
    /** Personal drafts: the draft being acted on, `from` someone who shared it, or the person's own. */
    const draftFor = (row, user, from) => {
      const owner = from ? String(from).toLowerCase() : ownerOf(user);
      const d = row.drafts[owner];
      if (!d || !canSee(d, owner, user)) throw new HttpError(400, from ? 'That draft is not shared with you' : 'You have no draft of this');
      return [owner, d];
    };

    on('POST', '/publish', 'publisher', async ({ req, user }, doc) => {
      const { rev, at, from } = await readJson(req);
      let release;
      let published;
      const row = await change(doc, async (old) => {
        mustExist(old);
        let row = old;
        let value = row.draft;
        if (doc.personal) {
          row = personal(old);
          const [owner, d] = draftFor(row, user, from);
          if (rev !== d.rev) throw new HttpError(409, 'This draft was changed meanwhile. Reload to see the latest version');
          value = d.value;
          delete row.drafts[owner];
          published = owner;
        } else checkRev(row, rev);
        await doc.publishable?.(value);
        const now = Date.now();
        if (at !== undefined && (!Number.isSafeInteger(at) || at <= now)) throw new HttpError(400, 'Scheduled time must be in the future');
        row.firstPublished ??= at ?? now;
        if (at === undefined && !doc.personal) delete row.review; // approved by publishing
        row.seq = (row.seq ?? 0) + 1;
        release = versionId(at ?? now);
        row.releases.push({
          id: release,
          seq: row.seq,
          value,
          publishAt: at ?? now,
          by: user.email,
          ...(published && published !== ownerOf(user) && { draftBy: published }),
        });
        // The document keeps what is live or scheduled; replaced versions become history files.
        const [live, ...replaced] = row.releases.filter((v) => v.publishAt <= now).sort(newestFirst);
        for (const v of replaced) await records.create(`${doc.history}${v.id}.json`, v);
        row.releases = [...row.releases.filter((v) => v.publishAt > now), ...(live ? [live] : [])];
        return row;
      });
      await prune(doc);
      if (at === undefined) await hooks.emit({ event: 'published', ...doc.identify(row), by: user.email });
      else {
        const { kind, key, collection, id, lang } = doc.identify(row);
        await hooks.schedule({ at, release, target: { kind, key, collection, id, lang }, by: user.email });
      }
      return json(out(doc, row, user));
    });

    // Share your draft: with everyone who edits ('all'), with chosen people (email addresses), or nobody.
    on('POST', '/share', 'editor', async ({ req, user }, doc) => {
      const share = parseShare((await readJson(req)).with);
      const row = await change(doc, (old) => {
        const row = personal(mustExist(old));
        const d = row.drafts[ownerOf(user)];
        if (!d) throw new HttpError(400, 'You have no draft of this to share');
        if (share) d.share = share;
        else delete d.share;
        return row;
      });
      return json(out(doc, row, user));
    });

    on('POST', '/discard', 'editor', async ({ req, user }, doc) => {
      const { rev } = await readJson(req);
      const row = await change(doc, (old) => {
        mustExist(old);
        if (doc.personal) {
          // Throws away the person's own draft only; nobody else's.
          const row = personal(old);
          const [, d] = draftFor(row, user);
          if (rev !== d.rev) throw new HttpError(409, 'This draft was changed meanwhile. Reload to see the latest version');
          delete row.drafts[ownerOf(user)];
          if (empty(row)) {
            // Items are removed with Delete, which also frees their address.
            if (!doc.discardRemoves) throw new HttpError(400, 'Nothing would be left of this: delete it instead');
            return { key: row.key, deleted: true, rev: row.rev };
          }
          row.rev += 1;
          return row;
        }
        const row = old;
        checkRev(row, rev);
        const live = liveOf(row);
        if (live) return setDraft(row, live.value, user);
        if (row.releases.length) throw new HttpError(400, 'Cancel the scheduled publish first');
        if (!doc.discardRemoves) throw new HttpError(400, 'There is no published version to go back to');
        return { key: row.key, deleted: true, rev: row.rev };
      });
      if (row.deleted) return json({ removed: true });
      const shown = out(doc, row, user);
      // Nothing of theirs left and nothing live: the page goes back to the text written in its HTML.
      return json(doc.personal && shown.value === null ? { ...shown, removed: true } : shown);
    });

    // Asking a publisher to look at a draft. Editors cannot publish, so this is how their work goes live.
    const note = (text) => {
      if (text !== undefined && (typeof text !== 'string' || text.length > 1000))
        throw new HttpError(400, 'A note can be up to 1000 characters');
      return (text ?? '').trim();
    };
    on('POST', '/review', 'editor', async ({ req, user }, doc) => {
      const { rev, note: text } = await readJson(req);
      const row = await change(doc, (old) => {
        mustExist(old);
        if (doc.personal) {
          // Asking for a review shows the person's draft to publishers.
          const row = personal(old);
          const [, d] = draftFor(row, user);
          if (rev !== d.rev) throw new HttpError(409, 'This draft was changed meanwhile. Reload to see the latest version');
          d.review = { state: 'requested', by: ownerOf(user), at: Date.now(), rev: d.rev, note: note(text) };
          return row;
        }
        const row = old;
        checkRev(row, rev);
        return { ...row, review: { state: 'requested', by: user.email, at: Date.now(), rev: row.rev, note: note(text) } };
      });
      await hooks.emit({ event: 'review_requested', ...doc.identify(row), by: user.email });
      return json(out(doc, row, user));
    });
    on('POST', '/review/decline', 'publisher', async ({ req, user }, doc) => {
      const { note: text, from } = await readJson(req);
      const row = await change(doc, (old) => {
        mustExist(old);
        const decided = (review) => ({ ...review, state: 'changes', decidedBy: user.email, decidedAt: Date.now(), response: note(text) });
        if (doc.personal) {
          const row = personal(old);
          // Without `from`, the only draft waiting for review is meant.
          const waiting = Object.entries(row.drafts).filter(([, x]) => x.review?.state === 'requested');
          const d = from ? row.drafts[String(from).toLowerCase()] : waiting.length === 1 ? waiting[0][1] : null;
          if (d?.review?.state !== 'requested') throw new HttpError(400, 'Nobody has asked for a review');
          d.review = decided(d.review);
          return row;
        }
        if (old.review?.state !== 'requested') throw new HttpError(400, 'Nobody has asked for a review');
        return { ...old, review: decided(old.review) };
      });
      await hooks.emit({ event: 'changes_requested', ...doc.identify(row), by: user.email });
      return json(out(doc, row, user));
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
      return json(out(doc, row, user), 201);
    });
    on('DELETE', '/comments/([\\w-]+)', 'editor', async ({ user }, doc, id) => {
      const row = await change(doc, (row) => {
        mustExist(row);
        const mine = (row.comments ?? []).find((c) => c.id === id);
        if (!mine) throw new HttpError(404, 'No such comment');
        if (mine.by !== user.email && user.role !== 'admin') throw new HttpError(403, 'Only the author or an admin can remove a comment');
        return { ...row, comments: row.comments.filter((c) => c.id !== id) };
      });
      return json(out(doc, row, user));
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
      const row = await change(doc, async (old) => {
        mustExist(old);
        const row = doc.personal ? personal(old) : old;
        if (doc.personal) checkOwnRev(row, ownerOf(user), rev);
        else checkRev(row, rev);
        const v = row.releases.find((x) => x.id === wanted) ?? (await records.read(`${doc.history}${wanted}.json`));
        if (!v) throw new HttpError(404, 'No such version');
        // Fields may have been added or removed since that version. A restored version becomes the person's own draft.
        return doc.personal ? setOwnDraft(row, doc.restore(v.value, row), user) : setDraft(row, doc.restore(v.value, row), user);
      });
      return json(out(doc, row, user));
    });

    on('DELETE', '/scheduled/([\\w-]+)', 'publisher', async (rc, doc, id) => {
      await change(doc, (row) => {
        mustExist(row);
        const i = row.releases.findIndex((v) => v.id === id && v.publishAt > Date.now());
        if (i < 0) throw new HttpError(404, 'No such scheduled version');
        row.releases.splice(i, 1);
        return row;
      });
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

  const pageDoc = (key) => ({
    path: entryPath(s.checkKey(key)),
    history: historyPrefix(key),
    discardRemoves: true,
    personal: true,
    identify: () => ({ kind: 'page', key }),
    // Old versions are cleaned again on the way back, as the rules may have changed (or the file was imported).
    restore: (value, row) => s.cleanValue(row.type, value, richOpts),
  });
  documentRoutes('/entries/([^/]+)', 1, PAGE_SCOPE, pageDoc);
  documentRoutes(`${ITEMS}/([\\w-]+)`, 2, ITEM_SCOPE, (name, id) => ctx.itemDoc(name, id));
  documentRoutes(`${ITEMS}/([\\w-]+)/translations/([a-z]{2,3})`, 3, ITEM_SCOPE, (name, id, lang) => ctx.translationDoc(name, id, lang));

  // A scheduled publication whose time has come is announced only if it is still there: cancelling it, unpublishing
  // or deleting the item removes it from the document (once replaced by a later one it is in the history).
  hooks.setScheduledEvent(async ({ release, target }) => {
    let doc;
    try {
      doc =
        target.kind === 'page'
          ? pageDoc(target.key)
          : target.lang
            ? ctx.translationDoc(target.collection, target.id, target.lang)
            : ctx.itemDoc(target.collection, target.id);
    } catch {
      return null; // the collection or key is no longer accepted
    }
    const row = await records.read(doc.path);
    if (!row || row.deleted) return null;
    const live = row.releases.some((v) => v.id === release && v.publishAt <= Date.now());
    if (!live && !(await records.read(`${doc.history}${release}.json`))) return null;
    return doc.identify(row);
  });

  /** Every content entry with everyone's drafts and its status, for tools and scripts. */
  const entries = async () =>
    (await records.list('entries/'))
      .filter(exists)
      .map(describeAll)
      .sort((a, b) => a.key.localeCompare(b.key));

  return { getContent, previewOk, entries };
}
