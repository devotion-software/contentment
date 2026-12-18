/*
 * The 404 log: addresses visitors asked for that do not exist, so publishers can send them somewhere with a redirect.
 * Only the address (no query string) and how often it was asked for are kept: never who asked, their address or what
 * page they came from. Counts are gathered in memory and written at most every few seconds, the list holds at most
 * MAX addresses (new ones are dropped once it is full) and addresses not asked for in KEEP_DAYS are removed, so a
 * flood of made-up addresses cannot fill storage.
 */
import * as s from '../security.js';
import { HttpError, exists, json, forTokens } from './shared.js';

const PATH = /^\/[a-zA-Z0-9._~/-]{1,300}$/;
// Probes for other software (WordPress logins, PHP files, secrets): noise, never pages of this site.
const NOISE = /\.(php\d?|aspx?|jsp|cgi|env|ini|sql|bak|ya?ml|git)(\/|$)|^\/(wp-|xmlrpc|\.git|\.env|cgi-bin|phpmyadmin)/i;
const MAX = 1000;
const PENDING_MAX = 500;
const FLUSH_MS = 5000;
const KEEP_DAYS = 90;
const DAY = 86400000;

/** How alike two addresses are, from 0 to 1, by edit distance over the longer one. */
function likeness(a, b) {
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  if (!m || !n) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const row = [i];
    for (let j = 1; j <= n; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return 1 - prev[n] / Math.max(m, n);
}
const wordsOf = (p) =>
  p
    .toLowerCase()
    .split(/[/._~-]+/)
    .filter((w) => w.length > 2);

/** Up to three existing addresses that look like the missing one, best first: [{ path, score }]. */
export function suggestFor(missing, known) {
  const lower = missing.toLowerCase();
  const last = wordsOf(missing.split('/').filter(Boolean).pop() ?? '');
  const words = new Set(wordsOf(missing));
  // Only addresses sharing a word with it are compared closely (a site may have tens of thousands).
  let pool = known.filter((k) => wordsOf(k).some((w) => words.has(w)));
  if (!pool.length) pool = known.slice(0, 5000);
  return pool
    .map((k) => {
      const end = wordsOf(k.split('/').filter(Boolean).pop() ?? '');
      // The same last part (a post moved to another folder) counts for more than the folder.
      const sameEnd = last.length && end.length && last.join('-') === end.join('-') ? 0.35 : 0;
      return { path: k, score: Math.min(1, likeness(lower, k.toLowerCase()) + sameEnd) };
    })
    .filter((x) => x.score >= 0.5 && x.path !== missing)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, 3)
    .map((x) => ({ path: x.path, score: Math.round(x.score * 100) / 100 }));
}

export function setupNotFound(ctx) {
  const { route, records, storage, base, adminUrl, seo } = ctx;
  const on = ctx.notFoundLogOption !== false;
  const keyOf = (path) => `notfound/${s.sha256(path)}.json`;
  const pending = new Map();
  let timer = null;
  let flushing = Promise.resolve();
  let pruned = 0;

  /** Notes that an address was not found. Cheap: counted in memory, written a few seconds later. */
  function noteNotFound(url) {
    if (!on) return;
    let path;
    try {
      path = new URL(String(url), 'http://local.invalid').pathname;
    } catch {
      return;
    }
    if (path.length > 1) path = path.replace(/\/+$/, '');
    if (!PATH.test(path) || path.includes('//') || NOISE.test(path)) return;
    if (
      path === base ||
      path.startsWith(`${base}/`) ||
      path === adminUrl ||
      path.startsWith(`${adminUrl}/`) ||
      path.startsWith('/.well-known/')
    )
      return;
    if (!pending.has(path) && pending.size >= PENDING_MAX) return;
    pending.set(path, (pending.get(path) ?? 0) + 1);
    if (!timer) {
      timer = setTimeout(() => void flushNotFound(), FLUSH_MS);
      timer.unref?.();
    }
  }

  /** Writes what was counted. Runs one at a time; failures are logged, never thrown at visitors. */
  function flushNotFound() {
    if (timer) clearTimeout(timer);
    timer = null;
    const batch = [...pending];
    pending.clear();
    flushing = flushing.then(async () => {
      try {
        const now = Date.now();
        let count = null;
        for (const [path, n] of batch) {
          const key = keyOf(path);
          if (!exists(await records.read(key, 0))) {
            count ??= (await storage.list('notfound/')).length;
            if (count >= MAX) continue;
            count++;
          }
          await records.update(key, (old) => ({
            path,
            count: (exists(old) ? old.count : 0) + n,
            first: exists(old) ? old.first : now,
            last: now,
          }));
        }
        if (now - pruned > DAY / 24) {
          pruned = now;
          for (const r of await records.list('notfound/'))
            if (exists(r) && r.last < now - KEEP_DAYS * DAY) await records.remove(keyOf(r.path));
        }
      } catch (e) {
        console.error('[contentment] could not keep the 404 log:', e.message);
      }
    });
    return flushing;
  }

  /** Addresses the site has: pages, items with seo.url and pages made in the dashboard. */
  async function knownPaths() {
    if (seo) {
      const groups = await ctx.sitemapGroups();
      return [...new Set(groups.flatMap((g) => g.urls.map((u) => new URL(u.loc).pathname)))];
    }
    return (await ctx.livePages()).map((p) => p.path);
  }

  route('GET', '/not-found', forTokens('publisher'), async () => {
    await flushNotFound();
    const rows = (await records.list('notfound/')).filter(exists).sort((a, b) => b.count - a.count || b.last - a.last);
    const known = rows.length ? await knownPaths() : [];
    return json({
      enabled: on,
      max: MAX,
      keepDays: KEEP_DAYS,
      addresses: rows.slice(0, 200).map((r) => ({
        id: s.sha256(r.path),
        path: r.path,
        count: r.count,
        first: r.first,
        last: r.last,
        suggestions: suggestFor(r.path, known),
      })),
      total: rows.length,
    });
  });
  route('DELETE', '/not-found/([a-f0-9]{64})', forTokens('publisher'), async ({ params: [id] }) => {
    if (!exists(await records.read(`notfound/${id}.json`))) throw new HttpError(404, 'That address is not in the log');
    await records.remove(`notfound/${id}.json`);
    return json({ ok: true });
  });
  route('DELETE', '/not-found', forTokens('publisher'), async () => {
    await flushNotFound();
    for (const { key } of await storage.list('notfound/')) await records.remove(key);
    return json({ ok: true });
  });

  /** Takes an address out of the log once a redirect sends it somewhere. */
  const forgetNotFound = async (path) => {
    if (exists(await records.read(keyOf(path), 0))) await records.remove(keyOf(path));
  };

  return { noteNotFound, flushNotFound, forgetNotFound };
}
