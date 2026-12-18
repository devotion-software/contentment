/*
 * Export and import. A bundle is a text file with one JSON object per line, so it can be streamed and
 * checked line by line, and it moves between any two storage types.
 *   {"contentment":"export","format":1,"version":"0.12.0","users":true,"at":...}
 *   {"k":"entries/ab.json","json":{...}}                      records
 *   {"k":"media/x.png","t":"image/png","b64":"..."}           uploads
 *   {"end":true,"count":N,"sha256":"..."}                     proof the file is complete and unchanged
 * Not exported: sessions, sign-in limits, reset links, preview links, the activity log, the signing key, resized copies,
 * and two-step sign-in secrets (a working second factor): people turn two-step sign-in on again after an import.
 * Imports are checked completely (every line, and the checksum) before anything is written.
 */
import { createHash } from 'node:crypto';

export const FORMAT = 1;
const MAX_JSON = 5 * 1024 * 1024;
const MAX_FILE = 100 * 1024 * 1024;
const HEX = /^[a-f0-9]{64}$/;
const ID = /^[\w-]{1,64}$/;
const FORM_ID = /^[0-9a-z]{10}-[0-9a-f]{8}$/;

/**
 * fn(item) for each item, in order, with up to `window` of them under way at once: on remote storage the next reads
 * are on their way while one is written out, and the order (so the checksum) stays as it was.
 */
async function* ahead(items, fn, window = 16) {
  const started = [];
  const start = (i) => {
    if (i >= items.length) return;
    started[i] = fn(items[i]);
    started[i].catch(() => {}); // the export may stop early; the error still reaches whoever waits for it
  };
  for (let i = 0; i < window; i++) start(i);
  for (let i = 0; i < items.length; i++) {
    const result = await started[i];
    started[i] = undefined;
    start(i + window);
    yield result;
  }
}

export async function* exportLines({ storage, collections, languages = [], users, version, sha256 }) {
  const hash = createHash('sha256');
  let count = 0;
  const line = (o) => {
    const text = JSON.stringify(o);
    hash.update(text + '\n');
    return text;
  };
  yield line({ contentment: 'export', format: FORMAT, version, users, at: Date.now() });
  const get = async (key) => {
    const f = await storage.get(key);
    return f ? Buffer.from(f.body) : null;
  };
  /** Writes every record under a prefix (or the listed keys) and returns [key, row] pairs. */
  let seen = [];
  async function* dump(keys) {
    seen = [];
    let i = 0;
    for await (const body of ahead(keys, get)) {
      const key = keys[i++];
      if (!body) continue;
      let row = JSON.parse(body.toString('utf8'));
      if (key.startsWith('users/')) {
        const { totp: _, pending: __, pendingPasskey: ___, ...rest } = row;
        row = rest;
      }
      count++;
      seen.push([key, row]);
      yield line({ k: key, json: row });
    }
  }
  const keysOf = async (prefix) => (await storage.list(prefix)).map((x) => x.key);
  /** Every past version of each of these keys, in order (the listings read ahead too). */
  async function* histories(paths) {
    for await (const keys of ahead(paths, (path) => keysOf(`history/${sha256(path)}/`))) yield* dump(keys);
  }

  if (users) {
    yield* dump(['admins.json']);
    yield* dump(await keysOf('users/'));
    yield* dump(await keysOf('tokens/'));
  }
  yield* dump(await keysOf('redirects/'));
  yield* dump(await keysOf('hidden/'));
  yield* dump(await keysOf('settings/'));
  yield* dump(await keysOf('trees/'));
  yield* dump(await keysOf('starters/'));
  // Forms, and what visitors sent with them (personal details: keep exports private).
  yield* dump(await keysOf('forms/'));
  for (const [, form] of seen.slice()) if (form.id) yield* dump(await keysOf(`submissions/${form.id}/`));
  // Files visitors sent with their responses.
  for (const [key, r] of seen.slice()) {
    if (!key.startsWith('submissions/') || !r.data) continue;
    for (const [field, v] of Object.entries(r.data)) {
      const k = v?.file && `formfiles/${r.form}/${r.id}-${field}.${v.ext}`;
      const bytes = k && (await get(k));
      if (bytes) {
        count++;
        yield line({ k, t: v.mime, b64: bytes.toString('base64') });
      }
    }
  }
  // Visitors' comments (names and email addresses: personal details too).
  for (const name of collections) yield* dump(await keysOf(`comments/${name}/`));
  yield* dump(await keysOf('entries/'));
  yield* histories(seen.filter(([, row]) => row.key).map(([, row]) => row.key));
  for (const name of collections) {
    yield* dump(await keysOf(`items/${name}/`));
    yield* histories(seen.filter(([, row]) => !row.deleted || row.binned).map(([key]) => key));
  }
  // Translations of items (languages other than the default), each with its history.
  for (const lang of languages)
    for (const name of collections) {
      const keys = await keysOf(`translations/${lang}/${name}/`);
      yield* dump(keys);
      yield* histories(keys);
    }
  yield* dump(await keysOf('meta/'));
  for (const [, m] of seen.slice()) {
    const bytes = m.file && (await get(`media/${m.file}`));
    if (bytes) {
      count++;
      yield line({ k: `media/${m.file}`, t: m.mime, b64: bytes.toString('base64') });
    }
  }
  yield JSON.stringify({ end: true, count, sha256: hash.digest('hex') });
}

/**
 * Checks one line and returns what to write: { key, body, type }, or null for the header and end lines.
 * Throws a plain message that names the problem. deps: { collections: Set, storageKeyOk, sniff, sha256, checkKey, checkEmail, roles, entryPath,
 * cleanEntry(row), cleanItem(collection, row) }. Content is cleaned exactly as the API would, so a crafted file cannot carry scripts.
 */
export function checkLine(o, deps, state) {
  const bad = (m) => {
    throw new Error(`Line ${state.n}: ${m}`);
  };
  if (!o || typeof o !== 'object' || Array.isArray(o)) bad('not an object');
  if (state.n === 1) {
    if (o.contentment !== 'export') bad('this is not a Contentment export');
    if (!Number.isInteger(o.format) || o.format < 1) bad('unknown format');
    if (o.format > FORMAT) bad(`this export is from a newer version (format ${o.format}); update Contentment first`);
    // Older formats would be converted here, one step at a time, to the current one.
    state.users = !!o.users;
    return null;
  }
  if (o.end) {
    if (state.ended) bad('more than one end line');
    state.ended = true;
    if (o.count !== state.count) bad(`the file says ${o.count} records but holds ${state.count}: it is incomplete or edited`);
    if (o.sha256 !== state.hash.copy().digest('hex')) bad('the checksum does not match: the file is damaged or edited');
    return null;
  }
  if (state.ended) bad('data after the end');
  const key = o.k;
  if (typeof key !== 'string' || !deps.storageKeyOk(key)) bad('unacceptable key');
  state.count++;
  if (key.startsWith('formfiles/')) {
    if (typeof o.b64 !== 'string' || o.b64.length > MAX_FILE * 1.4) bad('bad or oversized file');
    const bytes = Buffer.from(o.b64, 'base64');
    const kind = deps.sniff(bytes, key);
    if (!kind || kind.group === 'video' || !key.endsWith(`.${kind.ext}`) || o.t !== kind.mime) bad(`file ${key} is not what it says`);
    return { key, body: bytes, type: kind.mime };
  }
  if (key.startsWith('media/')) {
    if (typeof o.b64 !== 'string' || o.b64.length > MAX_FILE * 1.4) bad('bad or oversized upload');
    const bytes = Buffer.from(o.b64, 'base64');
    const kind = deps.sniff(bytes, key);
    if (!kind || !/^media\/[\w-]+\.[a-z0-9]+$/.test(key) || !key.endsWith(`.${kind.ext}`) || o.t !== kind.mime)
      bad(`upload ${key} is not what it says`);
    return { key, body: bytes, type: kind.mime };
  }
  const row = o.json;
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    if (key === 'admins.json' && Array.isArray(row) && row.every((x) => typeof x === 'string')) {
      if (!state.users) bad('the list of admins is in a file that says it has no users');
      return { key, body: JSON.stringify(row), type: 'application/json' };
    }
    bad(`${key} is not a record`);
  }
  if (JSON.stringify(row).length > MAX_JSON) bad(`${key} is too large`);
  const [kind, second, third] = key.split('/');
  const need = (cond, m) => {
    if (!cond) bad(`${key}: ${m}`);
  };
  const cleaned = (fn) => {
    try {
      return fn();
    } catch (e) {
      return bad(`${key}: ${e.message}`);
    }
  };
  let out = row;
  switch (kind) {
    case 'entries':
      need(
        typeof row.key === 'string' &&
          (() => {
            try {
              deps.checkKey(row.key);
              return true;
            } catch {
              return false;
            }
          })(),
        'bad content key',
      );
      need(deps.entryPath(row.key) === key, 'key does not match its address');
      out = cleaned(() => deps.cleanEntry(row));
      break;
    case 'items':
      need(deps.collections.has(second), `unknown collection "${second}" (add it to your configuration first)`);
      // Items in the bin keep their content, so they are checked and cleaned like any other: they can come back.
      if (!row.deleted || row.binned) {
        need(ID.test(row.id ?? '') && `${row.id}.json` === third && /^[a-z0-9-]{1,200}$/.test(row.slug ?? ''), 'bad item');
        out = cleaned(() => deps.cleanItem(second, row));
        if (row.binned) {
          need(Number.isFinite(row.binned.at) && typeof row.binned.by === 'string', 'bad bin entry');
          out = { ...out, deleted: true, binned: { at: row.binned.at, by: row.binned.by.slice(0, 254) } };
        }
      }
      break;
    case 'translations': {
      const [, lang, name, file] = key.split('/');
      need(deps.collections.has(name), `unknown collection "${name}" (add it to your configuration first)`);
      need(deps.languages?.includes(lang), `unknown language "${lang}" (add it to the languages option first)`);
      if (!row.deleted) {
        const slug = (v) => v === null || v === undefined || /^[a-z0-9-]{1,200}$/.test(v);
        need(
          ID.test(row.id ?? '') && `${row.id}.json` === file && row.lang === lang && slug(row.slug) && slug(row.itemSlug),
          'bad translation',
        );
        out = cleaned(() => deps.cleanTranslation(name, row));
      }
      break;
    }
    case 'users':
      need(state.users, 'users are in a file that says it has none');
      need(
        HEX.test(row.id ?? '') && `${row.id}.json` === second && deps.roles.includes(row.role) && typeof row.hash === 'string',
        'bad user',
      );
      need(
        (() => {
          try {
            return deps.sha256(deps.checkEmail(row.email)) === row.id;
          } catch {
            return false;
          }
        })(),
        'email does not match its id',
      );
      break;
    case 'tokens':
      need(state.users, 'tokens are in a file that says it has no users');
      need(HEX.test(row.id ?? '') && HEX.test(row.userId ?? '') && `${row.id}.json` === second, 'bad token');
      break;
    case 'redirects':
      need(
        typeof row.from === 'string' &&
          typeof row.to === 'string' &&
          [301, 302, 307, 308].includes(row.status) &&
          key === `redirects/${deps.sha256(row.from)}.json`,
        'bad redirect',
      );
      break;
    case 'hidden':
      need(
        typeof row.path === 'string' && /^\/[a-zA-Z0-9._~/-]{1,300}$/.test(row.path) && key === `hidden/${deps.sha256(row.path)}.json`,
        'bad hidden page',
      );
      out = { path: row.path, by: typeof row.by === 'string' ? row.by : undefined, at: Number.isFinite(row.at) ? row.at : undefined };
      break;
    case 'settings':
      need(key === 'settings/site.json' || key === 'settings/code.json', 'bad settings');
      // Code snippets come back switched off: an admin looks at them and switches them on.
      out = cleaned(() => (key === 'settings/code.json' ? deps.cleanCodeRecord(row) : deps.cleanSettings(row)));
      break;
    case 'trees': {
      // A nested collection's arrangement: [[id, parent or null], ...]. Items it names that are gone are skipped when shown.
      const name = (second ?? '').replace(/\.json$/, '');
      need(deps.collections.has(name), 'arrangement of an unknown collection');
      const pairs = row.nodes;
      need(
        Array.isArray(pairs) &&
          pairs.length <= 5000 &&
          pairs.every((p) => Array.isArray(p) && p.length === 2 && ID.test(p[0] ?? '') && (p[1] === null || ID.test(p[1] ?? ''))),
        'bad arrangement',
      );
      need(Number.isInteger(row.rev) && row.rev >= 0, 'bad arrangement');
      out = { nodes: pairs, rev: row.rev, at: Number(row.at) || 0, by: String(row.by ?? '').slice(0, 200) };
      break;
    }
    case 'forms':
      need(FORM_ID.test(row.id ?? '') && `${row.id}.json` === second, 'bad form');
      out = cleaned(() => deps.cleanForm(row));
      break;
    case 'submissions':
      need(FORM_ID.test(second ?? '') && FORM_ID.test(row.id ?? '') && `${row.id}.json` === third, 'bad form response');
      out = cleaned(() => deps.cleanResponse(second, row));
      break;
    case 'starters':
      need(`${row.id}.json` === second && key.split('/').length === 2, 'bad template');
      out = cleaned(() => deps.cleanStarter(row));
      break;
    case 'comments': {
      need(deps.collections.has(second), `unknown collection "${second}" (add it to your configuration first)`);
      need(`${row.id}.json` === third, 'bad comment');
      out = cleaned(() => deps.cleanComment(row, second));
      break;
    }
    case 'meta':
      need(
        ID.test(row.id ?? '') && `${row.id}.json` === second && typeof row.file === 'string' && row.file.startsWith(`${row.id}.`),
        'bad upload record',
      );
      need(
        row.folder === undefined ||
          (typeof row.folder === 'string' && row.folder.length <= 60 && ![...row.folder].some((ch) => ch.charCodeAt(0) < 32)),
        'bad folder',
      );
      break;
    case 'history':
      need(row.value !== undefined && ID.test(row.id ?? ''), 'bad history entry');
      break;
    default:
      if (key !== 'admins.json') bad(`${key} is not something an export holds`);
  }
  return { key, body: JSON.stringify(out), type: 'application/json' };
}
