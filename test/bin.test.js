import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ORIGIN } from './helpers.js';
import { PNG } from './fixtures.js';

const COLLECTIONS = { posts: { fields: { title: 'text', body: 'rich' } } };
const DAY = 86400000;

async function site(t, options = {}) {
  const ctx = await setup(t, { collections: COLLECTIONS, ...options });
  const { api, cms } = ctx;
  const post = async (title) => {
    const made = (await api('POST', '/collections/posts/items', { value: { title } })).data;
    const pub = await api('POST', `/collections/posts/items/${made.id}/publish`, { rev: made.rev });
    assert.equal(pub.status, 200, JSON.stringify(pub.data));
    return pub.data;
  };
  const visitor = async (slug) => (await cms.handle(new Request(`${ORIGIN}/cms/api/public/posts/${slug}`))).status;
  const upload = async () => {
    const { csrf } = await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`))).json();
    const res = await cms.handle(
      new Request(`${ORIGIN}/cms/api/media?name=p.png`, { method: 'POST', body: PNG, headers: { origin: ORIGIN, 'x-csrf-token': csrf } }),
    );
    return res.json();
  };
  const file = async (m) => (await cms.handle(new Request(`${ORIGIN}${new URL(m.url, ORIGIN).pathname}`))).status;
  return { ...ctx, post, visitor, upload, file };
}

test('deleted items wait in the bin and come back as they were', async (t) => {
  const { api, as, post, visitor } = await site(t);
  const item = await post('Rye bread');
  const del = await api('DELETE', `/collections/posts/items/${item.id}`, { rev: item.rev });
  assert.deepEqual(del.data, { removed: true, binned: true });
  // Gone for visitors, from lists and from the dashboard.
  assert.equal(await visitor(item.slug), 404);
  assert.equal((await api('GET', '/collections/posts/items')).data.items.length, 0);
  assert.equal((await api('GET', `/collections/posts/items/${item.id}`)).status, 404);
  // Its address stays held, so a new item with the same title gets another.
  const twin = await post('Rye bread');
  assert.notEqual(twin.slug, item.slug);
  const bin = (await api('GET', '/bin')).data;
  assert.equal(bin.days, 30);
  assert.equal(bin.items.length, 1);
  assert.deepEqual([bin.items[0].title, bin.items[0].collection, bin.items[0].published], ['Rye bread', 'posts', true]);
  assert.ok(bin.items[0].purgeAt > Date.now() + 29 * DAY);
  // Editors cannot bring back what was published, nor erase anything.
  const editor = await as('editor');
  assert.equal((await editor('POST', `/bin/items/posts/${item.id}/restore`, {})).status, 403);
  assert.equal((await editor('DELETE', `/bin/items/posts/${item.id}`)).status, 403);
  // Restored: live again at the same address, with its history.
  assert.equal((await api('POST', `/bin/items/posts/${item.id}/restore`, {})).status, 200);
  assert.equal(await visitor(item.slug), 200);
  assert.equal((await api('GET', `/collections/posts/items/${item.id}/versions`)).data.length, 1);
  assert.equal((await api('GET', '/bin')).data.items.length, 0);
  assert.equal((await api('POST', `/bin/items/posts/${item.id}/restore`, {})).status, 404);
});

test('the bin is emptied after its days, by hand, or not kept at all', async (t) => {
  const { api, as, post, visitor } = await site(t, { bin: { days: 2 } });
  const a = await post('Old loaf');
  const b = await post('Fresh loaf');
  await api('DELETE', `/collections/posts/items/${a.id}`, { rev: a.rev });
  // Three days later the old one is erased (its address is free again); the one deleted now waits.
  const real = Date.now;
  t.mock.method(Date, 'now', () => real() + 3 * DAY);
  // The same publisher, with a session check made at that time.
  const later = await as({ id: 1, email: 'p@x.test', role: 'publisher' });
  const delB = await later('DELETE', `/collections/posts/items/${b.id}`, { rev: b.rev });
  assert.equal(delB.status, 200, JSON.stringify(delB.data));
  const bin = (await later('GET', '/bin')).data;
  t.mock.restoreAll();
  assert.deepEqual(
    bin.items.map((x) => x.title),
    ['Fresh loaf'],
  );
  assert.equal((await post('Old loaf')).slug, a.slug);
  // Erased for good, one at a time or all at once (publishers).
  assert.equal((await api('DELETE', `/bin/items/posts/${b.id}`)).status, 200);
  assert.equal((await api('GET', '/bin')).data.items.length, 0);
  assert.equal(await visitor(b.slug), 404);
  const c = await post('Bun');
  await api('DELETE', `/collections/posts/items/${c.id}`, { rev: c.rev });
  assert.deepEqual((await api('DELETE', '/bin')).data, { ok: true, removed: 1 });
});

test('without a bin, deleting erases at once', async (t) => {
  const { api, post } = await site(t, { bin: false });
  const a = await post('Gone');
  assert.deepEqual((await api('DELETE', `/collections/posts/items/${a.id}`, { rev: a.rev })).data, { removed: true, binned: false });
  assert.equal((await api('GET', '/bin')).status, 404);
  assert.equal((await post('Gone')).slug, a.slug);
  await assert.rejects(setup(t, { bin: { days: 0 } }), /bin.days/);
});

test('deleted files are not served while in the bin, and can be restored', async (t) => {
  const { api, as, upload, file } = await site(t);
  const m = await upload();
  assert.equal(await file(m), 200);
  assert.deepEqual((await api('DELETE', `/media/${m.id}`)).data, { ok: true, binned: true });
  assert.equal(await file(m), 404);
  assert.equal((await api('GET', '/media')).data.length, 0);
  assert.equal((await api('GET', `/media/${m.id}`)).status, 404);
  const bin = (await api('GET', '/bin')).data;
  assert.equal(bin.media[0].id, m.id);
  // Editors do not see files in the bin (deleting files is for publishers).
  assert.equal((await (await as('editor'))('GET', '/bin')).data.media.length, 0);
  assert.equal((await api('POST', `/bin/media/${m.id}/restore`, {})).status, 200);
  assert.equal(await file(m), 200);
  await api('DELETE', `/media/${m.id}`);
  assert.equal((await api('DELETE', `/bin/media/${m.id}`)).status, 200);
  assert.equal(await file(m), 404);
  assert.equal((await api('GET', '/bin')).data.media.length, 0);
});

test('the bin goes with exports, and what comes back is checked', async (t) => {
  const { cms, api, post } = await site(t);
  const item = await post('Kept');
  await api('DELETE', `/collections/posts/items/${item.id}`, { rev: item.rev });
  const lines = [];
  for await (const l of cms.exportBundle()) lines.push(l);
  const other = await site(t);
  await other.cms.importBundle(() => lines);
  assert.equal((await other.api('GET', '/bin')).data.items[0].title, 'Kept');
  assert.equal((await other.api('POST', `/bin/items/posts/${item.id}/restore`, {})).status, 200);
  assert.equal(await other.visitor(item.slug), 200);
});
