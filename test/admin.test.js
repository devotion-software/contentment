import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

const collections = { posts: { fields: { title: 'text' } }, products: { fields: { name: 'text' } } };

test('activity log: records who did what, never content, only for admins', async (t) => {
  const { api, as } = await setup(t, { collections }, 'admin');
  await api('PUT', '/entries/secret-page', { type: 'text', value: 'hunter2-is-my-password', rev: 0 });
  await api('POST', '/redirects', { from: '/a', to: '/b' });
  const editor = await as('editor');
  await editor('PUT', '/entries/other', { type: 'text', value: 'x', rev: 0 });
  assert.equal((await editor('GET', '/audit')).status, 403);
  const { events } = (await api('GET', '/audit')).data;
  assert.ok(events.length >= 3);
  const mine = events.find((e) => e.by === 'p@x.test' && e.action === 'PUT /entries/:id');
  assert.deepEqual([mine.role, mine.target], ['admin', 'secret-page']);
  assert.ok(events.some((e) => e.by === 'editor@x.test' && e.target === 'other'));
  assert.ok(events.some((e) => e.action === 'POST /redirects'));
  assert.ok(!JSON.stringify(events).includes('hunter2'), 'content is not logged');
  // Failed requests and reads are not logged; paging works.
  const before = events.length;
  await api('PUT', '/entries/secret-page', { type: 'text', value: 'x', rev: 99 });
  await api('GET', '/entries');
  assert.equal((await api('GET', '/audit')).data.events.length, before);
  const first = (await api('GET', '/audit?limit=1')).data;
  assert.equal(first.events.length, 1);
  const second = (await api('GET', `/audit?limit=1&before=${first.next}`)).data;
  assert.notEqual(second.events[0].at + second.events[0].action, first.events[0].at + first.events[0].action);
  assert.equal((await api('GET', '/audit?before=../x')).status, 400);
});

test('activity log can be turned off or stripped of addresses', async (t) => {
  const off = await setup(t, { audit: false }, 'admin');
  await off.api('POST', '/redirects', { from: '/a', to: '/b' });
  assert.deepEqual((await off.api('GET', '/audit')).data.events, []);
  const noIp = await setup(t, { audit: { ip: false } }, 'admin');
  await noIp.api('POST', '/redirects', { from: '/a', to: '/b' });
  assert.equal((await noIp.api('GET', '/audit')).data.events[0].ip, undefined);
});

test('activity log: a chain that shows changed, removed and added entries', async (t) => {
  const { createStorage } = await import('../src/storage.js');
  const KEY = 'a-long-secret-key-for-the-activity-log-0123';
  for (const key of [undefined, KEY]) {
    const { api, storage: config, cms } = await setup(t, { audit: { key } }, 'admin');
    for (let i = 0; i < 5; i++) await api('POST', '/redirects', { from: `/a${i}`, to: '/b' });
    const ok = (await api('GET', '/audit/verify')).data;
    assert.deepEqual([ok.ok, ok.signed, ok.entries, ok.problems], [true, !!key, 5, []]);
    assert.deepEqual(ok.head.seq, 5);
    // The chain head is not an entry.
    assert.equal((await api('GET', '/audit')).data.events.length, 5);

    const store = createStorage(config);
    t.after(() => store.close?.());
    const keys = (await store.list('audit/'))
      .map((x) => x.key)
      .filter((k) => k !== 'audit/chain.json')
      .sort();
    const read = async (k) => JSON.parse((await store.get(k)).body);
    const write = (k, v) => store.put(k, JSON.stringify(v));
    const problems = async () => (await cms.verifyAudit()).problems;

    // Changing an entry.
    const third = await read(keys[2]);
    await write(keys[2], { ...third, by: 'someone-else@x.test' });
    assert.deepEqual(await problems(), [`Entry #${third.seq} has been changed`]);
    // Rebuilding the entry's hash without the key: with a key it is still wrong; without one the entry passes, but
    // the hash no longer matches what the next entry points to.
    const { createHash } = await import('node:crypto');
    const forged = { ...third, by: 'someone-else@x.test' };
    const canonical = JSON.stringify(
      Object.keys(forged)
        .filter((k) => k !== 'hash')
        .sort()
        .map((k) => [k, forged[k]]),
    );
    forged.hash = createHash('sha256').update(`contentment-audit:${canonical}`).digest('hex');
    await write(keys[2], forged);
    assert.deepEqual(await problems(), [
      key ? `Entry #${third.seq} has been changed` : `Entry #${third.seq + 1} does not follow the one before it`,
    ]);
    await write(keys[2], third);
    assert.deepEqual(await problems(), []);

    // Removing one.
    const second = await read(keys[1]);
    await store.delete(keys[1]);
    assert.deepEqual(await problems(), ['Entry #2 is missing']);
    await write(keys[1], second);
    // Removing the newest.
    const newest = await read(keys[4]);
    await store.delete(keys[4]);
    assert.ok((await problems()).includes('Entry #5 is missing'));
    await write(keys[4], newest);
    // Adding one after the head.
    await write('audit/9999999999999-abcdefgh.json', { ...newest, seq: 6, prev: newest.hash, id: '9999999999999-abcdefgh' });
    assert.ok((await problems()).includes('Entry #6 comes after the newest entry'));
    await store.delete('audit/9999999999999-abcdefgh.json');
    // A faked record of pruning is caught too.
    const head = await read('audit/chain.json');
    await write('audit/chain.json', { ...head, pruned: { seq: 1, at: 1, hash: 'x', mac: 'y' } });
    assert.ok((await problems()).includes('The record of pruned entries has been changed'));
    await write('audit/chain.json', head);
  }
  await assert.rejects(setup(t, { audit: { key: 'short' } }), /audit.key/);
});

test('activity log: pruning keeps the chain checkable', async (t) => {
  const { api, storage: config, cms } = await setup(t, { audit: { retainDays: 1 } }, 'admin');
  const { createStorage } = await import('../src/storage.js');
  const store = createStorage(config);
  t.after(() => store.close?.());
  for (let i = 0; i < 4; i++) await api('POST', '/redirects', { from: `/p${i}`, to: '/b' });
  // Entries from before the chain (no seq) are counted, not checked.
  await store.put('audit/0000000000001-oldentry.json', JSON.stringify({ at: 1, by: 'x', action: 'OLD' }));
  const before = await cms.verifyAudit();
  assert.deepEqual([before.ok, before.unchained], [true, 1]);
  // Age the two oldest past the retention period, then prune (as a 2% chance after each write does).
  const keys = (await store.list('audit/'))
    .map((x) => x.key)
    .filter((k) => /\/\d{13}-/.test(k) && !k.includes('oldentry'))
    .sort();
  const two = Date.now() - 3 * 86400000;
  // An entry's name starts with its time, as real old entries' do.
  for (const k of keys.slice(0, 2)) {
    const e = JSON.parse((await store.get(k)).body);
    await store.put(`audit/${String(two).padStart(13, '0')}-${k.slice(20)}`, JSON.stringify({ ...e, at: two }));
    await store.delete(k);
  }
  const { Math: M } = globalThis;
  const random = M.random;
  M.random = () => 0;
  try {
    await api('POST', '/redirects', { from: '/last', to: '/b' });
  } finally {
    M.random = random;
  }
  // The aged entries (and the one from before the chain) are gone; the oldest left links to the last one pruned.
  assert.equal((await api('GET', '/audit')).data.events.length, 3);
  const after = await cms.verifyAudit();
  assert.deepEqual([after.ok, after.entries, after.unchained, after.problems], [true, 3, 0, []]);
  // The head remembers the newest entry pruned.
  const head = JSON.parse((await store.get('audit/chain.json')).body);
  assert.ok(head.pruned.seq === 2);
});

test('scopes limit people to some collections and page keys; admins are never limited', async (t) => {
  const { api, as } = await setup(t, { collections }, 'admin');
  const blogger = await as({ id: 'b', email: 'b@x.test', role: 'publisher', scope: { collections: ['posts'], pages: ['blog.'] } });
  assert.equal((await blogger('PUT', '/entries/blog.intro', { type: 'text', value: 'a', rev: 0 })).status, 200);
  assert.equal((await blogger('PUT', '/entries/home.title', { type: 'text', value: 'a', rev: 0 })).status, 403);
  assert.equal((await blogger('POST', '/entries/home.title/publish', { rev: 0 })).status, 403);
  assert.equal((await blogger('POST', '/collections/posts/items', { value: { title: 'Hi' } })).status, 201);
  assert.equal((await blogger('POST', '/collections/products/items', { value: { name: 'Hat' } })).status, 403);
  assert.equal((await blogger('GET', '/collections/products/items')).status, 403);
  // Relation pickers are scoped too.
  assert.equal((await blogger('GET', '/collections/products/options')).status, 403);
  assert.equal((await blogger('GET', '/collections/posts/options')).status, 200);
  // A preview link would show every draft, so limited people cannot make one.
  assert.equal((await blogger('POST', '/previews', { hours: 1 })).status, 403);
  assert.equal((await api('POST', '/previews', { hours: 1 })).status, 201);
  await api('PUT', '/entries/home.title', { type: 'text', value: 'a', rev: 0 });
  assert.deepEqual(
    (await blogger('GET', '/entries')).data.map((e) => e.key),
    ['blog.intro'],
  );
  assert.deepEqual(
    (await blogger('GET', '/collections')).data.map((c) => c.name),
    ['posts'],
  );
  assert.equal((await blogger('GET', '/entries?keys=home.title')).data.length, 0);
  assert.equal((await blogger('GET', '/me')).data.user.scope.collections[0], 'posts');
  const admin = await as({ id: 'a2', email: 'a2@x.test', role: 'admin', scope: { collections: [], pages: false } });
  assert.equal((await admin('PUT', '/entries/home.title2', { type: 'text', value: 'a', rev: 0 })).status, 200);
  const nothing = await as({ id: 'n', email: 'n@x.test', role: 'editor', scope: { pages: false } });
  assert.equal((await nothing('PUT', '/entries/anything', { type: 'text', value: 'a', rev: 0 })).status, 403);
  // Unreadable limits from the host mean no access, not full access.
  const broken = await as({ id: 'z', email: 'z@x.test', role: 'editor', scope: { collections: ['nope'] } });
  assert.equal((await broken('PUT', '/entries/anything', { type: 'text', value: 'a', rev: 0 })).status, 403);
  assert.equal((await broken('POST', '/collections/posts/items', { value: { title: 'x' } })).status, 403);
});

test('scopes limit people to some items and to their own uploads', async (t) => {
  const { PNG } = await import('./fixtures.js');
  const { api, as, cms } = await setup(t, { collections }, 'admin');
  const add = async (who, title) => (await who('POST', '/collections/posts/items', { value: { title } })).data;
  // Published, so others can see them at all.
  const live = async (title) => {
    const made = await add(api, title);
    return (await api('POST', `/collections/posts/items/${made.id}/publish`, { rev: made.rev })).data;
  };
  const [a, b] = [await live('A'), await live('B')];

  // Chosen items: only those, and no new ones.
  const chosen = await as({ id: 'c', email: 'c@x.test', role: 'publisher', scope: { items: { posts: [a.id] } } });
  assert.equal((await chosen('PUT', `/collections/posts/items/${a.id}`, { value: { title: 'A2' }, rev: a.rev })).status, 200);
  assert.equal((await chosen('PUT', `/collections/posts/items/${b.id}`, { value: { title: 'B2' }, rev: b.rev })).status, 403);
  assert.equal((await chosen('GET', `/collections/posts/items/${b.id}`)).status, 403);
  assert.equal((await chosen('POST', `/collections/posts/items/${b.id}/publish`, { rev: b.rev })).status, 403);
  assert.equal((await chosen('DELETE', `/collections/posts/items/${b.id}`)).status, 403);
  assert.equal((await chosen('GET', '/collections/posts/items/not-an-id')).status, 403);
  assert.equal((await chosen('POST', '/collections/posts/items', { value: { title: 'New' } })).status, 403);
  // Other collections are not limited by it.
  assert.equal((await chosen('POST', '/collections/products/items', { value: { name: 'Hat' } })).status, 201);
  // Lists, with or without a search, hold only their items.
  assert.deepEqual(
    (await chosen('GET', '/collections/posts/items')).data.items.map((i) => i.id),
    [a.id],
  );
  assert.deepEqual(
    (await chosen('GET', '/collections/posts/items?search=b')).data.items.map((i) => i.id),
    [],
  );
  assert.equal((await chosen('GET', '/me')).data.user.scope.items.posts.ids[0], a.id);
  // Several at once (the page editor): the same answer as asking for each, and null for the ones they cannot see.
  const many = (await chosen('GET', `/collections/posts/items-by-id?ids=${a.id},${b.id},nope`)).data.items;
  assert.deepEqual(many[a.id].item, (await chosen('GET', `/collections/posts/items/${a.id}`)).data);
  assert.equal(many[b.id], null);
  assert.equal(many.nope, null);
  assert.equal((await api('GET', `/collections/posts/items-by-id?ids=${a.id},${b.id}`)).data.items[b.id].item.id, b.id);
  assert.equal((await chosen('GET', '/collections/posts/items-by-id?ids=')).status, 400);

  // Their own: they can add items, and change only those they added.
  const own = await as({ id: 'o', email: 'o@x.test', role: 'editor', scope: { items: { posts: 'own' } } });
  const mine = await add(own, 'Mine');
  assert.ok(mine.id);
  assert.equal((await own('PUT', `/collections/posts/items/${mine.id}`, { value: { title: 'Mine 2' }, rev: mine.rev })).status, 200);
  assert.equal((await own('PUT', `/collections/posts/items/${a.id}`, { value: { title: 'x' }, rev: 0 })).status, 403);
  assert.deepEqual(
    (await own('GET', '/collections/posts/items')).data.items.map((i) => i.id),
    [mine.id],
  );
  const overview = (await own('GET', '/overview')).data;
  assert.ok(!JSON.stringify(overview).includes(a.id), 'the overview leaves out items they cannot work on');

  // Uploads.
  const upload = async (user, body = PNG) => {
    const h = { 'x-test-user': JSON.stringify(user) };
    const me = await (await cms.handle(new Request('https://site.test/cms/api/me', { headers: h }))).json();
    const res = await cms.handle(
      new Request('https://site.test/cms/api/media?name=p.png', {
        method: 'POST',
        body,
        headers: { ...h, origin: 'https://site.test', 'x-csrf-token': me.csrf },
      }),
    );
    return { status: res.status, data: await res.json() };
  };
  const theirs = { id: 'm', email: 'm@x.test', role: 'publisher', scope: { media: 'own' } };
  const other = await upload({ id: 'admin', email: 'p@x.test', role: 'admin' });
  const own2 = await upload(theirs);
  assert.deepEqual([other.status, own2.status], [201, 201]);
  const m = await as(theirs);
  assert.equal((await m('PATCH', `/media/${own2.data.id}`, { alt: 'mine' })).status, 200);
  assert.equal((await m('PATCH', `/media/${other.data.id}`, { alt: 'not mine' })).status, 403);
  assert.equal((await m('DELETE', `/media/${other.data.id}`)).status, 403);
  assert.equal((await m('POST', `/media/${other.data.id}/duplicate`)).status, 201, 'copying is adding a file of their own');
  assert.equal((await m('GET', '/media')).data.length >= 2, true, 'they still see and use every file');
  assert.equal((await m('DELETE', `/media/${own2.data.id}`)).status, 200);
  const none = { id: 'n', email: 'n@x.test', role: 'publisher', scope: { media: false } };
  assert.equal((await upload(none)).status, 403);
  assert.equal((await (await as(none))('POST', '/media/from-url', { url: 'https://example.com/a.png' })).status, 403);

  // Checked when set.
  const { cleanScope } = await import('../src/access.js');
  const { defineCollections } = await import('../src/collections.js');
  const known = defineCollections(collections);
  for (const scope of [
    { items: { nope: 'own' } },
    { items: { posts: ['short'] } },
    { items: { posts: 'mine' } },
    { collections: ['products'], items: { posts: 'own' } },
    { media: 'some' },
  ])
    assert.throws(() => cleanScope(scope, known), Error, JSON.stringify(scope));
  assert.deepEqual(cleanScope({ items: { posts: [a.id, a.id] }, media: 'own' }, known), {
    items: { posts: { ids: [a.id] } },
    media: 'own',
  });
  // Limits a host gives that cannot be read mean no access, as before.
  const broken = await as({ id: 'z', email: 'z@x.test', role: 'editor', scope: { items: { posts: 'everything' } } });
  assert.equal((await broken('POST', '/collections/posts/items', { value: { title: 'x' } })).status, 403);
});

test('scopes narrow: a token never reaches further than its owner', async () => {
  const { narrow } = await import('../src/access.js');
  const A = 'a'.repeat(24);
  const B = 'b'.repeat(24);
  assert.deepEqual(narrow({ items: { posts: { ids: [A, B] } } }, { items: { posts: { ids: [B], own: true } } }), {
    items: { posts: { ids: [B], own: true } },
  });
  assert.deepEqual(narrow({ items: { posts: { own: true } } }, { media: 'own' }), { items: { posts: { own: true } }, media: 'own' });
  assert.deepEqual(narrow({ media: false }, { media: 'own' }).media, false);
});

test('review: editors ask, publishers approve or send back; comments', async (t) => {
  const events = [];
  const { api, as } = await setup(t, { collections, onPublish: (e) => events.push(e.event) }, 'publisher');
  const editor = await as('editor');
  const draft = (await editor('PUT', '/entries/about', { type: 'text', value: 'Draft', rev: 0 })).data;
  assert.equal((await editor('POST', '/entries/about/publish', { rev: draft.rev })).status, 403);
  const asked = (await editor('POST', '/entries/about/review', { rev: draft.rev, note: 'Please check the dates' })).data;
  assert.deepEqual([asked.review.state, asked.review.by, asked.review.stale], ['requested', 'editor@x.test', false]);
  assert.equal((await editor('POST', '/entries/about/review', { rev: 99 })).status, 409);
  assert.equal((await editor('POST', '/entries/about/review', { rev: draft.rev, note: 'x'.repeat(1001) })).status, 400);
  let queue = (await api('GET', '/reviews')).data;
  assert.deepEqual(
    queue.map((q) => [q.kind, q.key, q.note]),
    [['page', 'about', 'Please check the dates']],
  );
  assert.equal((await editor('GET', '/reviews')).status, 403);
  // Editing after asking makes the request stale, and the queue says so.
  await editor('PUT', '/entries/about', { type: 'text', value: 'Draft 2', rev: draft.rev });
  assert.equal((await api('GET', '/reviews')).data[0].stale, true);
  assert.equal((await editor('POST', '/entries/about/review/decline', {})).status, 403);
  assert.equal((await api('POST', '/entries/about/review/decline', { note: 'Dates are wrong' })).status, 200);
  const sent = (await editor('GET', '/entries?keys=about')).data[0];
  assert.deepEqual([sent.review.state, sent.review.response], ['changes', 'Dates are wrong']);
  assert.equal((await api('GET', '/reviews')).data.length, 0);
  // Ask again, then approve by publishing the editor's draft; the request goes with it.
  const now = (await editor('GET', '/entries/about/versions')).status;
  assert.equal(now, 200);
  const rev = (await editor('GET', '/entries?keys=about')).data[0].rev;
  await editor('POST', '/entries/about/review', { rev });
  const shown = (await api('GET', '/entries?keys=about')).data[0];
  assert.deepEqual([shown.mine, shown.shared[0].by, shown.shared[0].value], [false, 'editor@x.test', 'Draft 2']);
  const pub = await api('POST', '/entries/about/publish', { rev, from: 'editor@x.test' });
  assert.equal(pub.status, 200);
  assert.equal((await editor('GET', '/entries?keys=about')).data[0].review, undefined);
  assert.deepEqual(events, ['review_requested', 'changes_requested', 'review_requested', 'published']);
  // Items work the same way, and comments belong to their author.
  const post = (await editor('POST', '/collections/posts/items', { value: { title: 'Hi' } })).data;
  await editor('POST', `/collections/posts/items/${post.id}/review`, { rev: post.rev });
  assert.equal((await api('GET', '/reviews')).data[0].collection, 'posts');
  const c1 = (await editor('POST', `/collections/posts/items/${post.id}/comments`, { text: 'Is the photo ok?' })).data.comments[0];
  assert.equal((await api('POST', `/collections/posts/items/${post.id}/comments`, { text: '' })).status, 400);
  const other = await as({ id: 'e2', email: 'e2@x.test', role: 'editor' });
  assert.equal((await other('DELETE', `/collections/posts/items/${post.id}/comments/${c1.id}`)).status, 403);
  assert.equal((await editor('DELETE', `/collections/posts/items/${post.id}/comments/${c1.id}`)).data.comments.length, 0);
  // A review of something you cannot touch is refused.
  const limited = await as({ id: 'l', email: 'l@x.test', role: 'editor', scope: { collections: [] } });
  assert.equal((await limited('POST', `/collections/posts/items/${post.id}/comments`, { text: 'hi' })).status, 403);
});

import { mkdtempSync, rmSync, writeFileSync, createReadStream, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createCMS } from '../src/index.js';
import { PNG } from './fixtures.js';

const ORIGIN = 'https://site.test';
const store = (t, extra = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'cms-bk-'));
  const cms = createCMS({
    storage: { type: 'file', dir },
    collections: { posts: { fields: { title: 'text', body: 'rich' } } },
    secureCookies: false,
    ...extra,
  });
  t.after(async () => {
    await cms.close();
    rmSync(dir, { recursive: true });
  });
  return { cms, dir };
};
const linesOf = (path) => () => createInterface({ input: createReadStream(path), crlfDelay: Infinity });
async function save(cms, path, opts) {
  const out = [];
  for await (const l of cms.exportBundle(opts)) out.push(l);
  writeFileSync(path, out.join('\n') + '\n');
  return out;
}

test('export and import: everything moves to a new store, checked before writing', async (t) => {
  const a = store(t);
  await a.cms.createUser('boss@x.test', 'correct horse battery', 'admin');
  // Content made through the real API with a session.
  const login = await a.cms.handle(
    new Request(`${ORIGIN}/cms/api/login`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'boss@x.test', password: 'correct horse battery' }),
    }),
  );
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const me = await (await a.cms.handle(new Request(`${ORIGIN}/cms/api/me`, { headers: { cookie } }))).json();
  const call = async (method, path, body, raw) => {
    const res = await a.cms.handle(
      new Request(`${ORIGIN}/cms/api${path}`, {
        method,
        body: raw ?? (body && JSON.stringify(body)),
        headers: { cookie, origin: ORIGIN, 'x-csrf-token': me.csrf, ...(!raw && { 'content-type': 'application/json' }) },
      }),
    );
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const picture = (await call('POST', '/media?name=p.png', undefined, PNG)).data;
  await call('PUT', '/entries/hello', { type: 'text', value: 'v1', rev: 0 });
  await call('POST', '/entries/hello/publish', { rev: 1 });
  await call('PUT', '/entries/hello', { type: 'text', value: 'v2', rev: 1 });
  await call('POST', '/entries/hello/publish', { rev: 2 });
  const post = (await call('POST', '/collections/posts/items', { value: { title: 'First post', body: '<p>Hi</p>' } })).data;
  await call('POST', `/collections/posts/items/${post.id}/publish`, { rev: post.rev });
  await call('POST', '/redirects', { from: '/old', to: '/new' });

  const file = join(a.dir, 'out.ndjson');
  const lines = await save(a.cms, file, { users: true });
  assert.ok(!lines.some((l) => l.includes('sessions/') || l.includes('csrf.key') || l.includes('audit/')), 'runtime state is not exported');
  assert.equal(
    readFileSync(file, 'utf8')
      .split('\n')
      .filter((l) => l.includes('"k":"media/')).length,
    1,
  );

  const b = store(t);
  const done = await b.cms.importBundle(linesOf(file));
  assert.ok(done.records >= 8);
  const content = await b.cms.getContent(['hello']);
  assert.equal(content.hello.value, 'v2');
  const imported = await b.cms.findBySlug('posts', post.slug);
  assert.equal(imported.title, 'First post');
  assert.equal((await b.cms.find('posts', {})).total, 1);
  assert.equal((await b.cms.redirect('/old')).to, '/new');
  assert.equal((await b.cms.handle(new Request(`${ORIGIN}/cms${picture.url.slice(4)}`))).status, 200);
  assert.equal(
    (
      await b.cms.handle(
        new Request(`${ORIGIN}/cms/api/login`, {
          method: 'POST',
          headers: { origin: ORIGIN, 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'boss@x.test', password: 'correct horse battery' }),
        }),
      )
    ).status,
    200,
  );
  // History came along.
  const entry = await b.cms.entries();
  assert.equal(entry.length, 1);
  // A store with content refuses an import unless forced.
  await assert.rejects(b.cms.importBundle(linesOf(file)), /already has content/);
  await b.cms.importBundle(linesOf(file), { force: true });

  // Without accounts: no password hashes in the file.
  const lean = await save(a.cms, join(a.dir, 'lean.ndjson'), { users: false });
  assert.ok(!lean.join('\n').includes('"hash"') && !lean.join('\n').includes('scrypt'));
  const c = store(t);
  await c.cms.importBundle(linesOf(join(a.dir, 'lean.ndjson')));
  assert.equal(await c.cms.userCount(), 0);
});

test('imports refuse damaged, edited or hostile files and write nothing', async (t) => {
  const a = store(t);
  await a.cms.createUser('boss@x.test', 'correct horse battery', 'admin');
  const file = join(a.dir, 'good.ndjson');
  const lines = await save(a.cms, file, { users: true });
  const attempt = async (rows, pattern) => {
    const b = store(t);
    const path = join(b.dir, 'bad.ndjson');
    writeFileSync(path, rows.join('\n') + '\n');
    await assert.rejects(b.cms.importBundle(linesOf(path)), pattern);
    assert.equal(await b.cms.userCount(), 0, 'nothing was written');
    assert.deepEqual(await b.cms.entries(), []);
  };
  const user = lines.find((l) => l.includes('"k":"users/'));
  await attempt(lines.slice(0, -1), /ends early/);
  await attempt([lines[0], user.replace('boss@x.test', 'eve@x.test'), ...lines.slice(2)], /does not match its id|checksum/);
  await attempt(
    lines.map((l) => (l.includes('"role":"admin"') && l.includes('users/') ? l.replace('"role":"admin"', '"role":"god"') : l)),
    /bad user|checksum/,
  );
  await attempt(['{"contentment":"export","format":99}'], /newer version/);
  await attempt(['{"nope":1}'], /not a Contentment export/);
  await attempt(['not json'], /not valid JSON/);
  const forge = (row, header = lines[0]) => [header, JSON.stringify(row), JSON.stringify({ end: true, count: 1, sha256: '0' })];
  await attempt(forge({ k: '../../etc/passwd', json: { a: 1 } }), /unacceptable key/);
  await attempt(forge({ k: 'csrf.key', json: { a: 1 } }), /unacceptable key|not something an export holds/);
  await attempt(forge({ k: 'sessions/' + 'a'.repeat(64) + '.json', json: { userId: 'x' } }), /not something an export holds/);
  await attempt(
    forge({ k: 'media/a.png', t: 'image/png', b64: Buffer.from('<script>alert(1)</script>').toString('base64') }),
    /is not what it says/,
  );
  await attempt(forge({ k: 'items/ghost/abc.json', json: { id: 'abc', slug: 'x' } }), /unknown collection/);
  await attempt(
    [lines[0].replace('"users":true', '"users":false'), user, JSON.stringify({ end: true, count: 1, sha256: '0' })],
    /file that says it has none/,
  );
});

test('imports clean content like the API does, and exports leave out two-step secrets', async (t) => {
  const { createHash } = await import('node:crypto');
  const totp = await import('../src/totp.js');
  const a = store(t);
  await a.cms.createUser('boss@x.test', 'correct horse battery', 'admin');
  const login = await a.cms.handle(
    new Request(`${ORIGIN}/cms/api/login`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'boss@x.test', password: 'correct horse battery' }),
    }),
  );
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const me = await (await a.cms.handle(new Request(`${ORIGIN}/cms/api/me`, { headers: { cookie } }))).json();
  const call = async (method, path, body) => {
    const res = await a.cms.handle(
      new Request(`${ORIGIN}/cms/api${path}`, {
        method,
        body: body && JSON.stringify(body),
        headers: { cookie, origin: ORIGIN, 'x-csrf-token': me.csrf, 'content-type': 'application/json' },
      }),
    );
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const { secret } = (await call('POST', '/2fa/setup', {})).data;
  assert.equal((await call('POST', '/2fa/enable', { code: totp.code(secret, Math.floor(Date.now() / 30000)) })).status, 200);
  await call('PUT', '/entries/intro', { type: 'rich', value: '<p>ok</p>', rev: 0 });
  await call('POST', '/entries/intro/publish', { rev: 1 });
  const post = (await call('POST', '/collections/posts/items', { value: { title: 'P', body: '<p>ok</p>' } })).data;
  await call('POST', `/collections/posts/items/${post.id}/publish`, { rev: post.rev });
  // Unpublished personal drafts travel in the file too, and must be cleaned like everything else.
  await call('PUT', '/entries/intro', { type: 'rich', value: '<p>ok</p><p>draft</p>', rev: 2 });

  const lines = await save(a.cms, join(a.dir, 'out.ndjson'), { users: true });
  assert.ok(!lines.join('\n').includes(secret), 'the two-step secret is not exported');
  assert.ok(!lines.some((l) => l.includes('users/') && l.includes('"totp"')));

  // Someone edits the file to carry scripts and re-signs it (the checksum only proves it is unchanged since it was made).
  const sign = (rows) => {
    const hash = createHash('sha256');
    for (const r of rows) hash.update(r + '\n');
    return [...rows, JSON.stringify({ end: true, count: rows.length - 1, sha256: hash.digest('hex') })];
  };
  const hostile = sign(
    lines.slice(0, -1).map((l) => l.replaceAll('<p>ok</p>', '<p>ok</p><script>alert(1)</script><a href=\\"javascript:alert(2)\\">x</a>')),
  );
  const b = store(t);
  writeFileSync(join(b.dir, 'hostile.ndjson'), hostile.join('\n') + '\n');
  await b.cms.importBundle(linesOf(join(b.dir, 'hostile.ndjson')));
  const intro = (await b.cms.getContent(['intro'])).intro.value;
  const body = (await b.cms.findBySlug('posts', post.slug)).body;
  const draft = (await b.cms.entries()).find((e) => e.key === 'intro').drafts[0].value;
  assert.match(draft, /draft/);
  for (const html of [intro, body, draft]) {
    assert.match(html, /<p>ok<\/p>/);
    assert.doesNotMatch(html, /<script|javascript:/);
  }
  // The imported admin signs in without a second step, and can turn it on again.
  const back = await b.cms.handle(
    new Request(`${ORIGIN}/cms/api/login`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'boss@x.test', password: 'correct horse battery' }),
    }),
  );
  assert.equal(back.status, 200);
  assert.ok(!(await back.json()).needs2fa);

  // A file without accounts cannot sneak in a list of admins.
  const lean = await save(a.cms, join(a.dir, 'lean.ndjson'), { users: false });
  const sneaky = sign([...lean.slice(0, -1), JSON.stringify({ k: 'admins.json', json: ['f'.repeat(64)] })]);
  const c = store(t);
  writeFileSync(join(c.dir, 'sneaky.ndjson'), sneaky.join('\n') + '\n');
  await assert.rejects(c.cms.importBundle(linesOf(join(c.dir, 'sneaky.ndjson'))), /admins is in a file that says it has no users/);
});
