// Export and import: the glue between the site and the file format in ../backup.js.
import { createHash } from 'node:crypto';
import * as s from '../security.js';
import { validKey } from '../storage.js';
import { exportLines, checkLine } from '../backup.js';
import { VERSION } from '../version.js';
import { cleanItem, cleanTranslation } from '../collections.js';
import { RANK, BASE_HEADERS, entryPath } from './shared.js';
import { cleanCommentRecord } from './comments.js';
import { cleanStarterRecord } from './starters.js';

export function setupBundle(ctx) {
  const { route, storage, collections, richOpts, languages } = ctx;

  const bundleDeps = () => ({
    collections: new Set(collections.keys()),
    languages: languages?.others ?? [],
    storageKeyOk: validKey,
    sniff: s.sniff,
    sha256: s.sha256,
    checkKey: s.checkKey,
    checkEmail: s.checkEmail,
    roles: Object.keys(RANK),
    entryPath,
    // Every stored value goes through the same cleaning as the API: rich text sanitised, links and pictures checked.
    cleanEntry: (row) => cleanVersions(row, (v) => s.cleanValue(row.type, v, richOpts)),
    // Settings are checked as if an admin had saved them (only the known fields are kept).
    cleanSettings: (row) => ({
      ...ctx.cleanSettings(row, {}),
      ...(Number.isFinite(row.updatedAt) && { updatedAt: row.updatedAt }),
      ...(typeof row.by === 'string' && { by: row.by.slice(0, 254) }),
    }),
    cleanItem: (name, row) => cleanVersions(row, (v) => cleanItem(ctx.collectionFor(name), v, richOpts)),
    cleanTranslation: (name, row) => cleanVersions(row, (v) => cleanTranslation(ctx.collectionFor(name), v, richOpts)),
    cleanCodeRecord: (row) => ctx.cleanCodeRecord(row),
    cleanForm: (row) => ctx.cleanFormRecord(row),
    cleanResponse: (formId, row) => ctx.cleanResponseRecord(formId, row),
    cleanComment: (row, name) => cleanCommentRecord(row, name),
    cleanStarter: (row) => cleanStarterRecord(row, ctx.richOpts),
  });
  const cleanVersions = (row, clean) => ({
    ...row,
    ...(row.draft !== undefined && row.draft !== null && { draft: clean(row.draft) }),
    // Personal drafts are cleaned like every other value; anything that is not one is dropped.
    ...(row.drafts &&
      typeof row.drafts === 'object' && {
        drafts: Object.fromEntries(
          Object.entries(row.drafts)
            .filter(([, d]) => d && typeof d === 'object' && d.value !== undefined && d.value !== null)
            .map(([by, d]) => [by, { ...d, value: clean(d.value) }]),
        ),
      }),
    releases: (Array.isArray(row.releases) ? row.releases : []).map((v) => ({ ...v, value: clean(v.value) })),
  });
  /** Lines of an export (async iterable of strings without line ends). users: false leaves out accounts and tokens. */
  const exportBundle = ({ users = true } = {}) =>
    exportLines({ storage, collections: [...collections.keys()], languages: languages?.others, users, version: VERSION, sha256: s.sha256 });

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
          // Items in the bin keep their address too, for when they come back.
          if (/^items\//.test(out.key) && o.json && (!o.json.deleted || o.json.binned)) items.push([out.key.split('/')[1], o.json]);
          if (/^translations\//.test(out.key) && o.json?.slug && !o.json.deleted)
            items.push([out.key.split('/')[2], o.json, out.key.split('/')[1]]);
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
    // Slugs point at their items again (a translation's slug is claimed in its language).
    for (const [name, row, lang] of items)
      await storage.put(`slugs/${name}/${s.sha256(lang ? `${lang}\n${row.slug}` : row.slug)}.json`, JSON.stringify({ id: row.id }), {
        type: 'application/json',
      });
    await ctx.reindexAll();
    ctx.forgetSettings();
    ctx.forgetCode();
    await ctx.audit('system', undefined, 'IMPORT', [`${state.count} records`]);
    return { records: state.count };
  }

  route('GET', '/export', 'admin', async ({ url, user, ip }) => {
    await ctx.audit(user, ip, 'GET /export');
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

  return { exportBundle, importBundle };
}
