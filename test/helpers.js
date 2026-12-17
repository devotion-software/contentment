import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createCMS } from '../src/index.js';

export const ORIGIN = 'https://site.test';
const OTHER = process.env.TEST_STORAGE && JSON.parse(process.env.TEST_STORAGE);

/** A CMS in a temporary store with host-provided sign-in. `who` is a role, a user object, or a function returning one. */
export async function setup(t, options = {}, who = 'publisher') {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  const id = dir.slice(-6);
  const storage = !OTHER
    ? { type: 'file', dir }
    : OTHER.type === 's3'
      ? { ...OTHER, prefix: `run/${id}` }
      : { ...OTHER, table: `s_${id}`, file: join(dir, 'cms.db') };
  const cms = createCMS({
    storage,
    cacheMs: 0,
    auth: {
      getUser: (req) =>
        req.headers.get('x-test-user')
          ? JSON.parse(req.headers.get('x-test-user'))
          : typeof who === 'function'
            ? who(req)
            : typeof who === 'string'
              ? { id: 1, email: 'p@x.test', role: who }
              : who,
    },
    ...options,
  });
  t.after(async () => {
    await cms.close();
    rmSync(dir, { recursive: true });
  });
  const { csrf } = await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`))).json();
  const api = async (method, path, body, headers = {}) => {
    const res = await cms.handle(
      new Request(`${ORIGIN}/cms/api${path}`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: { origin: ORIGIN, 'x-csrf-token': csrf, 'content-type': 'application/json', ...headers },
      }),
    );
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const page = async (key, type, value, lang) => {
    const k = lang ? `${key}@${lang}` : key;
    const saved = await api('PUT', `/entries/${encodeURIComponent(k)}`, { type, value, rev: 0 });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const pub = await api('POST', `/entries/${encodeURIComponent(k)}/publish`, { rev: saved.data.rev });
    assert.equal(pub.status, 200, JSON.stringify(pub.data));
  };
  /** Calls as another person (same store), e.g. as('editor') or as({ id: 2, email, role, scope }). */
  const as = async (person) => {
    const user = typeof person === 'string' ? { id: person, email: `${person}@x.test`, role: person } : person;
    const h = { 'x-test-user': JSON.stringify(user) };
    const me = await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`, { headers: h }))).json();
    return (method, path, body) => api(method, path, body, { ...h, 'x-csrf-token': me.csrf });
  };
  // storage: for a second CMS on the same store (another server of the same site).
  return { cms, api, page, as, storage };
}
