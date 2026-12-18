// The dashboard's home page: what needs doing, for the person asking, in one request; and their own layout of it.
import { allowsPage, allowsCollection, allowsItem } from '../access.js';
import { VERSION } from '../version.js';
import { HttpError, RANK, exists, liveOf, userPath, json, readJson } from './shared.js';
import { describeFor, draftsOf, ownerOf } from './drafts.js';

/** The home page's widgets, as the dashboard knows them. A layout may only name these. */
export const WIDGETS = ['todo', 'drafts', 'scheduled', 'content', 'activity', 'health', 'shortcuts', 'updates'];
const SIZES = ['small', 'medium', 'large'];
const LIST = 8;
const UPDATE_MS = 12 * 60 * 60 * 1000;

/** Compares dotted versions: 1 when a is newer than b. Pre-releases count as older than the release. */
export function newer(a, b) {
  const parse = (v) => String(v).split('-')[0].split('.').map(Number);
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

export function setupOverview(ctx) {
  const { route, builtIn, records, collections, auth, updateCheck } = ctx;

  // The newest published version, asked of npm at most twice a day, and only with updateCheck on.
  let latest = { at: 0, version: null };
  async function latestVersion() {
    if (!updateCheck) return null;
    if (Date.now() - latest.at < UPDATE_MS) return latest.version;
    latest = { at: Date.now(), version: latest.version };
    try {
      const res = await fetch('https://registry.npmjs.org/contentment/latest', {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
      const version = res.ok ? (await res.json()).version : null;
      if (typeof version === 'string' && /^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) latest.version = version;
    } catch {
      // Offline or blocked: say nothing rather than something wrong.
    }
    return latest.version;
  }

  route('GET', '/overview', 'editor', async ({ user }) => {
    const admin = user.role === 'admin';
    const publisher = RANK[user.role] >= RANK.publisher;
    const mine = [];
    const changes = [];
    const shared = [];
    const scheduled = [];
    let reviews = 0;
    const note = (row, e, where) => {
      if (e.mine) mine.push({ ...where, at: e.updatedAt, status: e.status, review: e.review?.state ?? null });
      if (e.review?.state === 'changes') changes.push({ ...where, at: e.review.decidedAt, by: e.review.decidedBy });
      for (const d of e.shared) shared.push({ ...where, at: d.at, by: d.by });
      for (const s of e.scheduled) scheduled.push({ ...where, at: s.at });
      if (publisher) for (const d of Object.values(draftsOf(row))) if (d.review?.state === 'requested') reviews++;
    };
    let pages = 0;
    for (const r of (await records.list('entries/')).filter(exists)) {
      if (!admin && !allowsPage(user.scope, r.key)) continue;
      pages++;
      note(r, describeFor(r, user), { kind: 'page', key: r.key, title: r.key });
    }
    const counts = [];
    for (const c of collections.values()) {
      if (!admin && !allowsCollection(user.scope, c.name)) continue;
      let live = 0;
      let all = 0;
      for (const r of (await records.list(`items/${c.name}/`)).filter(exists)) {
        if (!admin && !allowsItem(user.scope, c.name, r.id, r, ownerOf(user))) continue;
        all++;
        if (liveOf(r)) live++;
        const e = describeFor(r, user);
        const value = e.value ?? e.shared[0]?.value ?? {};
        note(r, e, { kind: 'item', collection: c.name, id: r.id, title: String(value[c.titleField] ?? '') || r.slug });
      }
      counts.push({ name: c.name, label: c.label, live, all });
    }
    const media = (await records.list('meta/')).filter((m) => !m.pending && !m.binned).length;
    const recent = (list) => list.sort((a, b) => b.at - a.at).slice(0, LIST);
    const update = admin ? await latestVersion() : null;
    return json({
      mine: { total: mine.length, items: recent(mine) },
      changes: { total: changes.length, items: recent(changes) },
      shared: { total: shared.length, items: recent(shared) },
      scheduled: { total: scheduled.length, items: scheduled.sort((a, b) => a.at - b.at).slice(0, LIST) },
      reviews: publisher ? reviews : null,
      // Form responses this person has not looked at yet (only forms they may read).
      responses: user.tokenId ? [] : await ctx.unseenResponses(user),
      counts,
      texts: pages,
      media,
      version: VERSION,
      ...(admin && { updateCheck: !!updateCheck, latest: update, newer: !!update && newer(update, VERSION) }),
    });
  });

  // A person's own home page layout: which widgets, in what order, how big. Kept on their account.
  // Quiet: a person tidying their own home page is not site activity.
  builtIn('PUT', '/me/home', { role: 'editor', quiet: true }, async ({ req, user }) => {
    if (user.tokenId) throw new HttpError(403, 'An API token cannot do that. Use the dashboard');
    const { widgets } = await readJson(req);
    if (widgets !== null) {
      const ok =
        Array.isArray(widgets) &&
        widgets.length <= WIDGETS.length &&
        new Set(widgets.map((w) => w?.id)).size === widgets.length &&
        widgets.every((w) => WIDGETS.includes(w?.id) && SIZES.includes(w.size) && typeof w.hidden === 'boolean');
      if (!ok) throw new HttpError(400, 'That layout is not valid');
    }
    await records.update(userPath(user.id), (row) => {
      const { home: _, ...rest } = row;
      return widgets ? { ...rest, home: widgets.map(({ id, size, hidden }) => ({ id, size, hidden })) } : rest;
    });
    return json({ ok: true });
  });

  return { homeLayout: async (user) => (auth || !user ? null : ((await records.read(userPath(user.id)))?.home ?? null)) };
}
