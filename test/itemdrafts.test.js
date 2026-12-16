import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';
import { createStorage } from '../src/storage.js';

const ORIGIN = 'https://site.test';
const PASS = 'correct horse battery';

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-items-'));
  const config = { type: 'file', dir };
  const cms = createCMS({
    storage: config,
    cacheMs: 0,
    collections: { posts: { fields: { title: { type: 'text', required: true }, body: 'rich' }, seo: { url: '/blog/{slug}' } } },
  });
  for (const role of ['admin', 'publisher', 'editor']) await cms.createUser(`${role}@x.test`, PASS, role);
  const call = async (path, { method = 'GET', body, as } = {}) => {
    const headers = {};
    if (method !== 'GET') headers.origin = ORIGIN;
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (as) Object.assign(headers, { cookie: as.cookie, 'x-csrf-token': as.csrf });
    const res = await cms.handle(new Request(ORIGIN + '/cms/api' + path, { method, headers, body: body && JSON.stringify(body) }), {
      ip: '1.1.1.1',
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const login = async (role) => {
    const res = await cms.handle(
      new Request(`${ORIGIN}/cms/api/login`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ email: `${role}@x.test`, password: PASS }),
      }),
      { ip: '1.1.1.1' },
    );
    const cookie = res.headers.getSetCookie()[0].split(';')[0];
    const me = await call('/me', { as: { cookie } });
    return { cookie, csrf: me.data.csrf };
  };
  return { cms, config, call, login, done: async () => (await cms.close(), rmSync(dir, { recursive: true })) };
}

const P = '/collections/posts/items';

test('collection item drafts are personal until shared or published', async (t) => {
  const { cms, config, call, login, done } = await setup();
  t.after(done);
  const ed = await login('editor'),
    pub = await login('publisher'),
    adm = await login('admin');
  const get = async (as, id) => (await call(`${P}/${id}`, { as })).data;
  const list = async (as) => (await call(P, { as })).data.items.map((i) => i.id);

  // A new item is its maker's alone.
  const made = (await call(P, { method: 'POST', as: ed, body: { value: { title: 'Secret plans', body: '' } } })).data;
  assert.deepEqual([made.mine, made.status, made.value.title], [true, 'unpublished', 'Secret plans']);
  assert.deepEqual(await list(pub), []);
  assert.equal((await call(`${P}/${made.id}`, { as: pub })).status, 404);
  assert.equal((await call(`${P}/${made.id}`, { method: 'PUT', as: pub, body: { value: { title: 'x' }, rev: 0 } })).status, 404);
  assert.deepEqual((await call('/collections/posts/options', { as: pub })).data, []);

  // Sharing shows it; publishing needs `from` and a draft that is shared.
  const share = (as, id, w) => call(`${P}/${id}/share`, { method: 'POST', as, body: { with: w } });
  assert.equal((await share(ed, made.id, ['publisher@x.test'])).status, 200);
  assert.deepEqual(await list(pub), [made.id]);
  assert.deepEqual(await list(adm), []);
  const seen = await get(pub, made.id);
  assert.deepEqual([seen.mine, seen.value, seen.shared[0].by], [false, null, 'editor@x.test']);
  assert.equal((await call(`${P}/${made.id}/publish`, { method: 'POST', as: pub, body: { rev: seen.rev } })).status, 400);
  const out = await call(`${P}/${made.id}/publish`, { method: 'POST', as: pub, body: { rev: seen.shared[0].rev, from: 'editor@x.test' } });
  assert.equal(out.status, 200, JSON.stringify(out.data));
  assert.equal((await cms.find('posts')).items[0].title, 'Secret plans');
  assert.deepEqual(await list(adm), [made.id], 'published: everyone sees it');

  // Two people edit a published item: each sees their own, visitors see what is live.
  const id = made.id;
  const put = async (as, title) => {
    const e = await get(as, id);
    return call(`${P}/${id}`, { method: 'PUT', as, body: { value: { ...e.value, title }, rev: e.rev } });
  };
  assert.equal((await put(ed, 'Editor title')).status, 200);
  assert.equal((await put(pub, 'Publisher title')).status, 200);
  assert.deepEqual([(await get(ed, id)).value.title, (await get(pub, id)).value.title], ['Editor title', 'Publisher title']);
  assert.deepEqual([(await get(adm, id)).value.title, (await get(adm, id)).otherDrafts], ['Secret plans', 2]);
  assert.equal((await cms.findBySlug('posts', made.slug)).title, 'Secret plans');

  // A preview link shows its maker's drafts only.
  const preview = (await call('/previews', { method: 'POST', as: ed, body: { hours: 1 } })).data.token;
  const html = '<h1 data-cms-item="posts" data-cms-slug="secret-plans"><span data-field="title"></span></h1>';
  assert.match((await cms.renderPage(html, { url: `/x?cms-preview=${preview}` })).html, /Editor title/);
  assert.match((await cms.renderPage(html, { url: '/x' })).html, /Secret plans/);

  // Discard takes only your own draft; publishing yours leaves theirs alone.
  const mine = await get(pub, id);
  await call(`${P}/${id}/publish`, { method: 'POST', as: pub, body: { rev: mine.rev } });
  assert.deepEqual([(await cms.find('posts')).items[0].title, (await get(ed, id)).value.title], ['Publisher title', 'Editor title']);
  const gone = await call(`${P}/${id}/discard`, { method: 'POST', as: ed, body: { rev: (await get(ed, id)).rev } });
  assert.deepEqual([gone.data.value.title, gone.data.mine], ['Publisher title', false]);

  // Reviews: asking shares the draft with publishers and lists it under their name.
  await put(ed, 'For review');
  assert.equal((await call(`${P}/${id}/review`, { method: 'POST', as: ed, body: { rev: (await get(ed, id)).rev } })).status, 200);
  const waiting = (await call('/reviews', { as: pub })).data.find((r) => r.kind === 'item');
  assert.deepEqual([waiting.by, waiting.title], ['editor@x.test', 'For review']);

  // Unpublishing keeps what was live as a draft everyone can see.
  const before = await get(pub, id);
  assert.equal((await call(`${P}/${id}/unpublish`, { method: 'POST', as: pub, body: { rev: before.rev } })).status, 200);
  assert.equal((await cms.find('posts')).items.length, 0);
  assert.deepEqual(await list(adm), [id]);
  assert.equal((await get(adm, id)).shared.find((d) => d.by === 'publisher@x.test').value.title, 'Publisher title');

  // An editor cannot delete something others are working on, nor throw away the last draft of an item.
  const own = (await call(P, { method: 'POST', as: ed, body: { value: { title: 'Mine only', body: '' } } })).data;
  assert.equal((await call(`${P}/${own.id}/discard`, { method: 'POST', as: ed, body: { rev: own.rev } })).status, 400);
  assert.equal((await call(`${P}/${own.id}`, { method: 'DELETE', as: ed, body: { rev: own.rev } })).status, 200);

  // Items saved before personal drafts: the single draft belongs to whoever saved it last, shared with everyone.
  const storage = createStorage(config);
  t.after(() => storage.close?.());
  const legacy = {
    id: 'a'.repeat(24),
    slug: 'legacy',
    createdAt: 1,
    rev: 4,
    draft: { title: 'Old', body: '' },
    updatedBy: 'editor@x.test',
    updatedAt: 1,
    releases: [],
  };
  await storage.put(`items/posts/${legacy.id}.json`, JSON.stringify(legacy), { type: 'application/json' });
  const old = await get(pub, legacy.id);
  assert.deepEqual([old.value, old.shared[0].by, old.shared[0].value.title], [null, 'editor@x.test', 'Old']);
  assert.deepEqual([(await get(ed, legacy.id)).value.title, (await get(ed, legacy.id)).mine], ['Old', true]);
});
