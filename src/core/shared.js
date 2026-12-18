/*
 * Constants and plain helpers shared by the parts of createCMS. Nothing here holds state or reads settings:
 * anything that needs the site's options lives on the context object built in ../core.js.
 */
import { randomBytes, createHash } from 'node:crypto';
import * as s from '../security.js';
import { newestFirst } from '../collections.js';

export const { HttpError } = s;
export const RANK = { editor: 1, publisher: 2, admin: 3 };
// What each API token level acts as, at most.
export const CAPS = { read: 'editor', editor: 'editor', publisher: 'publisher', admin: 'admin' };
export const PAGE = 25;
export const SESSION_MS = 8 * 60 * 60 * 1000;
export const MAX_VERSIONS = 50;
export const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'cache-control': 'no-store',
};

export { newestFirst };
export const liveOf = (row) => row.releases.filter((v) => v.publishAt <= Date.now()).sort(newestFirst)[0];
// Hashed file names keep keys that differ only in case apart on every filesystem.
export const entryPath = (key) => `entries/${s.sha256(key)}.json`;
export const historyPrefix = (key) => `history/${s.sha256(key)}/`;
export const userPath = (id) => `users/${id}.json`;
export const sessionPath = (hash) => `sessions/${hash}.json`;
export const tokenPath = (hash) => `tokens/${hash}.json`;
export const itemPath = (name, id) => `items/${name}/${id}.json`;
export const exists = (row) => row && !row.deleted;
// Sorts by publish time.
export const versionId = (at) => `${at.toString(36).padStart(10, '0')}-${randomBytes(4).toString('hex')}`;
/** srcset for one of our own uploaded pictures, or undefined for anything else. */
export const srcsetFor = (widths) => (src) =>
  widths.length && /\/media\/[\w-]+\.(png|jpg|webp)$/.test(src ?? '') ? widths.map((w) => `${src}?w=${w} ${w}w`).join(', ') : undefined;
export const publicUser = ({ id, email, role, disabled, totp, scope, sso, passkeys }) => ({
  id,
  email,
  role,
  disabled,
  totp: !!totp,
  passkeys: passkeys?.length ?? 0,
  scope,
  sso: !!sso,
});

export function describe(row) {
  const live = liveOf(row);
  const scheduled = row.releases
    .filter((v) => v.publishAt > Date.now())
    .sort((a, b) => a.publishAt - b.publishAt)
    .map((v) => ({ id: v.id, at: v.publishAt }));
  return {
    key: row.key,
    id: row.id,
    slug: row.slug,
    type: row.type,
    value: row.draft,
    rev: row.rev,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    status: !live ? 'unpublished' : JSON.stringify(live.value) === JSON.stringify(row.draft) ? 'published' : 'changed',
    scheduled,
    review: row.review && { ...row.review, stale: row.review.rev !== row.rev },
    comments: (row.comments ?? []).slice(-50),
  };
}
export function mustExist(row) {
  if (!exists(row)) throw new HttpError(404, 'No such content');
  return row;
}
export function checkRev(row, rev) {
  if (row.rev !== rev) throw new HttpError(409, 'Someone else changed this. Reload to see their version.');
}
export const setDraft = (row, value, user) =>
  Object.assign(row, { draft: value, rev: row.rev + 1, updatedAt: Date.now(), updatedBy: user.email });

export async function readBody(req, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.body ?? []) {
    if ((size += chunk.length) > max) throw new HttpError(413, 'Upload too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
export async function readJson(req) {
  if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) throw new HttpError(415, 'Expected JSON');
  try {
    const body = JSON.parse(await readBody(req, 1024 * 1024));
    if (body && typeof body === 'object') return body;
  } catch (e) {
    if (e instanceof HttpError) throw e;
  }
  throw new HttpError(400, 'Invalid JSON');
}

/**
 * A value kept for a while: callers at the same moment share one read, a failed read is not kept, and forget()
 * starts again. ms: how long it is trusted.
 */
export function keptFor(ms, load) {
  let kept = null;
  return {
    get() {
      if (kept && Date.now() - kept.at < ms) return kept.value;
      const entry = { at: Date.now(), value: load() };
      kept = entry;
      entry.value.catch(() => {
        if (kept === entry) kept = null;
      });
      return entry.value;
    },
    forget() {
      kept = null;
    },
  };
}

/** Whether an If-None-Match header names one of these ETags (or is *). */
export function matchesEtag(header, etags) {
  if (!header) return false;
  if (header.trim() === '*') return true;
  return header.split(',').some((t) => etags.includes(t.trim().replace(/^W\//, '')));
}

/**
 * An answer that is the same for every visitor, with an ETag made from its body: a browser (or feed reader) whose copy
 * is current gets 304 and no body. Never for previews or anything that depends on who is asking.
 */
export function checkable(req, body, { status = 200, headers = {} } = {}) {
  const etag = `"${createHash('sha256').update(`${status}\0`).update(body).digest('base64url').slice(0, 27)}"`;
  const all = { ...headers, etag };
  if (status === 200 && matchesEtag(req.headers.get('if-none-match'), [etag])) return new Response(null, { status: 304, headers: all });
  return new Response(req.method === 'HEAD' ? null : body, { status, headers: all });
}

/** Public JSON: checkable when it is what every visitor gets, never kept when it holds a preview's drafts. */
export const publicJson = (req, data, draft) =>
  draft
    ? json(data)
    : checkable(req, JSON.stringify(data), {
        headers: { ...BASE_HEADERS, 'content-type': 'application/json', 'cache-control': 'no-cache' },
      });

export const json = (data, status = 200, setCookies = []) => {
  const headers = new Headers({ ...BASE_HEADERS, 'content-type': 'application/json' });
  for (const c of setCookies) headers.append('set-cookie', c);
  return new Response(JSON.stringify(data), { status, headers });
};

// Shorthands for routes that API tokens may use, optionally limited by scope.
export const forTokens = (role, scope) => ({ role, tokens: true, scope });
export const PAGE_SCOPE = { page: 0 };
export const COLLECTION_SCOPE = { collection: 0 };
/** One item of a collection (the collection is parameter 0, the item's id parameter 1). */
export const ITEM_SCOPE = { collection: 0, item: 1 };
export const NEW_ITEM_SCOPE = { collection: 0, create: true };
/** Adding a file; changing or removing the file whose id is parameter 0. */
export const UPLOAD_SCOPE = { upload: true };
export const MEDIA_SCOPE = { media: 0 };
