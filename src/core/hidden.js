/*
 * Hidden pages: addresses of the site's own pages (its code or files) that publishers take off the site from the
 * dashboard's Pages screen. cms.handle answers "not found" for them, to everyone but signed-in editors, who still
 * see them so they can check and show them again. Nothing of the page itself is changed or removed.
 */
import * as s from '../security.js';
import { HttpError, exists, json, readJson, forTokens } from './shared.js';
import { splitLang } from '../seo.js';

const PATH = /^\/[a-zA-Z0-9._~/-]{1,300}$/;
const MAX = 500;
const FRESH_MS = 2000; // how long this process trusts its copy of the list (other servers' changes show within this)

const NOT_FOUND = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Page not found</title><style>body{font:17px/1.6 system-ui,sans-serif;max-width:560px;margin:15vh auto;padding:0 20px;color:#1d232b}a{color:inherit}</style></head><body><h1>Page not found</h1><p>This page is not available. <a href="/">Go to the home page</a>.</p></body></html>`;

export function setupHidden(ctx) {
  const { route, records, base, adminUrl, languages } = ctx;
  const keyOf = (path) => `hidden/${s.sha256(path)}.json`;
  const tidy = (path) => (path.length > 1 ? path.replace(/\/+$/, '') : path);

  let cache = { at: 0, paths: new Set() };
  async function hiddenPaths() {
    if (Date.now() - cache.at > FRESH_MS) {
      const rows = (await records.list('hidden/')).filter(exists);
      cache = { at: Date.now(), paths: new Set(rows.map((r) => r.path)) };
    }
    return cache.paths;
  }
  const forget = () => (cache = { at: 0, paths: new Set() });
  records.onForget(/^hidden\//, forget);

  /** Whether an address (with or without a language prefix) is hidden. */
  async function isHidden(pathname) {
    const paths = await hiddenPaths();
    if (!paths.size) return false;
    const raw = tidy(pathname);
    return paths.has(raw) || paths.has(splitLang(languages, raw).path);
  }

  /** The "not found" answer for a hidden page, or null to let the request through. */
  async function hiddenResponse(req, url, signedIn) {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !PATH.test(url.pathname)) return null;
    if (!(await isHidden(url.pathname))) return null;
    // Editors still see it, to check it and show it again. If the sign-in check fails, the page stays hidden.
    if (await signedIn().catch(() => null)) return null;
    return new Response(req.method === 'HEAD' ? null : NOT_FOUND, {
      status: 404,
      headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' },
    });
  }

  const checkPath = (path) => {
    if (typeof path !== 'string' || !PATH.test(path)) throw new HttpError(400, 'Give an address such as /about');
    const p = tidy(path.split(/[?#]/)[0]);
    if (p === '/') throw new HttpError(400, 'The home page cannot be hidden');
    if (p === base || p.startsWith(`${base}/`) || p === adminUrl || p.startsWith(`${adminUrl}/`))
      throw new HttpError(400, 'Addresses of the CMS itself cannot be hidden');
    return p;
  };
  // People limited to some content cannot hide whole pages, which hold content beyond their reach.
  const unlimited = (user) => {
    if (user.scope && user.role !== 'admin') throw new HttpError(403, 'Your access is limited to some content, so you cannot hide pages');
  };

  route('GET', '/hidden', forTokens('editor'), async () =>
    json(
      (await records.list('hidden/'))
        .filter(exists)
        .map((r) => ({ id: s.sha256(r.path), path: r.path, by: r.by, at: r.at }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    ),
  );
  route('POST', '/hidden', forTokens('publisher'), async ({ req, user }) => {
    unlimited(user);
    const path = checkPath((await readJson(req)).path);
    if ((await hiddenPaths()).size >= MAX && !(await isHidden(path))) throw new HttpError(400, `At most ${MAX} hidden pages`);
    await records.update(keyOf(path), () => ({ path, by: user.email, at: Date.now() }));
    forget();
    return json({ id: s.sha256(path), path }, 201);
  });
  route('DELETE', '/hidden/([a-f0-9]{64})', forTokens('publisher'), async ({ user, params: [id] }) => {
    unlimited(user);
    if (!exists(await records.read(`hidden/${id}.json`))) throw new HttpError(404, 'That page is not hidden');
    await records.remove(`hidden/${id}.json`);
    forget();
    return json({ ok: true });
  });

  return { isHidden, hiddenResponse, hiddenPaths };
}
