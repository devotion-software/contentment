// The bin: deleted items, pages made on the Pages screen and uploads wait here for the bin option's days (30 by
// default), then are erased. Until then they can be brought back as they were.
import { allowsCollection, allowsItem, allowsMedia } from '../access.js';
import { ownerOf } from './drafts.js';
import { HttpError, RANK, json, forTokens, ITEM_SCOPE, MEDIA_SCOPE } from './shared.js';

const DAY = 86400000;

export function setupBin(ctx) {
  const { route, records, collections } = ctx;
  const days = ctx.binDays;
  const purgeAt = (binned) => binned.at + days * DAY;

  const binnedItems = async () => {
    const out = [];
    for (const c of collections.values()) for (const row of await records.list(`items/${c.name}/`)) if (row?.binned) out.push({ c, row });
    return out;
  };
  const binnedMedia = async () => (await records.list('meta/')).filter((m) => m?.binned);

  /** Erases what has been in the bin longer than the bin keeps things. At most once an hour per process. */
  let lastPurge = 0;
  async function purgeBin({ force = false } = {}) {
    if (!days || (!force && Date.now() - lastPurge < 60 * 60 * 1000)) return;
    lastPurge = Date.now();
    for (const { c, row } of await binnedItems()) if (purgeAt(row.binned) <= Date.now()) await ctx.eraseItem(c, row.id);
    for (const m of await binnedMedia()) if (purgeAt(m.binned) <= Date.now()) await ctx.eraseMedia(m.id);
  }
  // Started by a request without holding it up; close() waits for it, so it never reopens storage after closing.
  let purging = null;
  const purgeSoon = () => {
    if (purging || !days || Date.now() - lastPurge < 60 * 60 * 1000) return;
    purging = purgeBin()
      .catch((e) => console.error('[contentment] could not empty old things from the bin:', e.message))
      .finally(() => (purging = null));
  };
  const settleBin = () => purging ?? Promise.resolve();

  const noBin = () => {
    if (!days) throw new HttpError(404, 'There is no bin: deleting erases at once (the bin option is off)');
  };
  const sees = (user, c, row) =>
    user.role === 'admin' || (allowsCollection(user.scope, c.name) && allowsItem(user.scope, c.name, row.id, row, ownerOf(user)));
  const seesMedia = (user, m) => RANK[user.role] >= RANK.publisher && (user.role === 'admin' || allowsMedia(user.scope, m, user.id));
  const titleOf = (c, row) => {
    const v = row.releases?.at(-1)?.value ?? Object.values(row.drafts ?? {})[0]?.value ?? {};
    return String(v[c.titleField] ?? row.slug ?? row.id);
  };

  // What is in the bin, for this person: items they may see, and (publishers) uploads.
  route('GET', '/bin', forTokens('editor'), async ({ user }) => {
    noBin();
    await purgeBin({ force: true });
    const items = (await binnedItems())
      .filter(({ c, row }) => sees(user, c, row))
      .map(({ c, row }) => ({
        collection: c.name,
        label: c.label,
        id: row.id,
        title: titleOf(c, row),
        slug: row.slug,
        published: !!row.firstPublished,
        at: row.binned.at,
        by: row.binned.by,
        purgeAt: purgeAt(row.binned),
      }))
      .sort((a, b) => b.at - a.at);
    const media = (await binnedMedia())
      .filter((m) => seesMedia(user, m))
      .map((m) => ({ ...ctx.mediaRow(m), at: m.binned.at, by: m.binned.by, purgeAt: purgeAt(m.binned) }))
      .sort((a, b) => b.at - a.at);
    return json({ days, items, media });
  });

  const BIN_ITEM = '/bin/items/([a-z][a-z0-9_-]*)/([\\w-]+)';
  route('POST', `${BIN_ITEM}/restore`, forTokens('editor', ITEM_SCOPE), async ({ user, params: [name, id] }) => {
    noBin();
    const row = await ctx.unbinItem(ctx.collectionFor(name), id, user);
    return json({ ok: true, id: row.id, slug: row.slug });
  });
  // Erasing for good: publishers only.
  route('DELETE', BIN_ITEM, forTokens('publisher', ITEM_SCOPE), async ({ params: [name, id] }) => {
    noBin();
    const c = ctx.collectionFor(name);
    if (!(await records.read(`items/${c.name}/${id}.json`))?.binned) throw new HttpError(404, 'That is not in the bin');
    await ctx.eraseItem(c, id);
    return json({ ok: true });
  });
  route('POST', '/bin/media/([\\w-]+)/restore', forTokens('publisher', MEDIA_SCOPE), async ({ params: [id] }) => {
    noBin();
    return json(ctx.mediaRow(await ctx.unbinMedia(id)));
  });
  route('DELETE', '/bin/media/([\\w-]+)', forTokens('publisher', MEDIA_SCOPE), async ({ params: [id] }) => {
    noBin();
    if (!(await records.read(`meta/${id}.json`))?.binned) throw new HttpError(404, 'That is not in the bin');
    await ctx.eraseMedia(id);
    return json({ ok: true });
  });
  // Emptying the bin erases everything in it this person may see.
  route('DELETE', '/bin', forTokens('publisher'), async ({ user }) => {
    noBin();
    let n = 0;
    for (const { c, row } of await binnedItems())
      if (sees(user, c, row)) {
        await ctx.eraseItem(c, row.id);
        n++;
      }
    for (const m of await binnedMedia())
      if (seesMedia(user, m)) {
        await ctx.eraseMedia(m.id);
        n++;
      }
    return json({ ok: true, removed: n });
  });

  return { purgeBin, purgeSoon, settleBin };
}
