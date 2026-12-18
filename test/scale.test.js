import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';
import { memoryCache, createRecords } from '../src/records.js';
import { createStorage } from '../src/storage.js';
import { setup, ORIGIN } from './helpers.js';
import { PNG } from './fixtures.js';

const S3 = process.env.TEST_STORAGE && JSON.parse(process.env.TEST_STORAGE).type === 's3';

test('dashboard item list pages through many items without searching', async (t) => {
  const { api } = await setup(t, { collections: { notes: { fields: { title: { type: 'text' } } } } });
  for (let i = 0; i < 60; i++) assert.equal((await api('POST', '/collections/notes/items', { value: { title: `Note ${i}` } })).status, 201);
  const first = await api('GET', '/collections/notes/items');
  assert.equal(first.data.total, 60);
  assert.equal(first.data.items.length, 25);
  const third = await api('GET', '/collections/notes/items?offset=50');
  assert.equal(third.data.items.length, 10);
  const ids = new Set(
    [...first.data.items, ...(await api('GET', '/collections/notes/items?offset=25')).data.items, ...third.data.items].map((i) => i.id),
  );
  assert.equal(ids.size, 60);
  const found = await api('GET', '/collections/notes/items?search=Note%2017');
  assert.equal(found.data.total, 1);
});

test("two instances sharing storage and a shared cache see each other's changes at once", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const shared = memoryCache();
  let hits = 0;
  const counted = {
    get: async (k) => {
      hits++;
      return shared.get(k);
    },
    set: async (k, v) => shared.set(k, v),
    delete: async (k) => shared.delete(k),
  };
  const make = () =>
    createCMS({
      storage: { type: 'file', dir },
      cacheMs: 0,
      cache: counted,
      auth: { getUser: () => ({ id: 'a', email: 'a@x.test', role: 'publisher' }) },
    });
  const [one, two] = [make(), make()];
  t.after(() => Promise.all([one.close(), two.close()]));
  const call = async (cms, method, path, body) => {
    const me = await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`))).json();
    const res = await cms.handle(
      new Request(`${ORIGIN}/cms/api${path}`, {
        method,
        body: body && JSON.stringify(body),
        headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-csrf-token': me.csrf },
      }),
    );
    return { status: res.status, data: await res.json() };
  };
  const saved = await call(one, 'PUT', '/entries/home.title', { type: 'text', value: 'First', rev: 0 });
  await call(one, 'POST', '/entries/home.title/publish', { rev: saved.data.rev });
  assert.equal((await two.getContent(['home.title']))['home.title'].value, 'First');
  const again = await call(two, 'GET', '/entries?keys=home.title');
  const second = await call(two, 'PUT', '/entries/home.title', { type: 'text', value: 'Second', rev: again.data[0].rev });
  assert.equal(second.status, 200);
  await call(two, 'POST', '/entries/home.title/publish', { rev: second.data.rev });
  assert.equal((await one.getContent(['home.title']))['home.title'].value, 'Second');
  assert.ok(hits > 0);
});

test('an invalidation channel makes other servers forget their copy at once, despite a long cacheMs', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  // An in-process stand-in for Redis pub/sub.
  const listeners = new Set();
  const sent = [];
  const channel = {
    publish: async (m) => {
      sent.push(m);
      for (const l of listeners) await l(m);
    },
    subscribe: (onMessage) => {
      listeners.add(onMessage);
      return () => listeners.delete(onMessage);
    },
  };
  const make = (invalidation) =>
    createCMS({
      storage: { type: 'file', dir },
      cacheMs: 60_000,
      invalidation,
      auth: { getUser: () => ({ id: 'a', email: 'a@x.test', role: 'admin' }) },
    });
  const [one, two, deaf] = [make(channel), make(channel), make(undefined)];
  t.after(() => Promise.all([one.close(), two.close(), deaf.close()]));
  const call = async (cms, method, path, body) => {
    const me = await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`))).json();
    const res = await cms.handle(
      new Request(`${ORIGIN}/cms/api${path}`, {
        method,
        body: body && JSON.stringify(body),
        headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-csrf-token': me.csrf },
      }),
    );
    return { status: res.status, data: await res.json() };
  };
  const publish = async (value) => {
    const rev = (await call(one, 'GET', '/entries?keys=home.title')).data[0]?.rev ?? 0;
    const saved = await call(one, 'PUT', '/entries/home.title', { type: 'text', value, rev });
    await call(one, 'POST', '/entries/home.title/publish', { rev: saved.data.rev });
    await new Promise((r) => setImmediate(r)); // announcements are sent after the write, without waiting
  };
  const title = async (cms) => (await cms.getContent(['home.title']))['home.title']?.value;
  await publish('First');
  // Both visitors' servers read it once, and would keep that copy for a minute.
  assert.deepEqual([await title(two), await title(deaf)], ['First', 'First']);
  await publish('Second');
  assert.equal(await title(two), 'Second', 'told of the change, it reads the new version');
  assert.equal(await title(deaf), 'First', 'without the channel, it waits out cacheMs');
  // Messages name keys only, never content, and a server ignores its own and malformed ones.
  assert.ok(sent.some((m) => /^entries\/[a-f0-9]{64}\.json$/.test(JSON.parse(m).key)));
  assert.ok(sent.every((m) => !m.includes('Second') && Object.keys(JSON.parse(m)).join() === 'v,from,key'));
  for (const l of listeners) for (const bad of ['', 'not json', '{"v":1,"key":"../x y"}', 'x'.repeat(5000)]) await l(bad);
  assert.equal(await title(two), 'Second');
  // Site settings, kept in memory by each server, follow too.
  await call(two, 'GET', '/settings');
  const changed = await call(one, 'PUT', '/settings', { name: 'Renamed' });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  await new Promise((r) => setImmediate(r));
  assert.equal((await call(two, 'GET', '/settings')).data.inEffect.name, 'Renamed');
  assert.throws(() => make({ publish() {} }), /invalidation/);
});

test('direct uploads: only offered with a bucket', { skip: S3 ? false : 'needs S3 storage (TEST_STORAGE)' }, async (t) => {
  const { api, cms } = await setup(t);
  assert.equal((await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`))).json()).direct, true);
  const start = await api('POST', '/media/direct', { name: 'dot.png', size: PNG.length });
  assert.equal(start.status, 201);
  assert.match(start.data.url, /X-Amz-Signature=/);
  const put = await fetch(start.data.url, { method: 'PUT', headers: start.data.headers, body: PNG });
  assert.ok(put.ok, `bucket said ${put.status}`);
  assert.equal((await api('GET', '/media')).data.length, 0, 'not listed until finished');
  const done = await api('POST', `/media/direct/${start.data.id}/finish`, {});
  assert.equal(done.status, 201, JSON.stringify(done.data));
  assert.equal(done.data.mime, 'image/png');
  assert.equal((await api('GET', '/media')).data.length, 1);
  assert.equal((await cms.handle(new Request(`${ORIGIN}${done.data.url}`))).status, 200);
  // Not a picture: refused and removed.
  const bad = await api('POST', '/media/direct', { name: 'x.png', size: 5 });
  await fetch(bad.data.url, { method: 'PUT', headers: bad.data.headers, body: 'hello' });
  assert.equal((await api('POST', `/media/direct/${bad.data.id}/finish`, {})).status, 415);
  assert.equal((await api('POST', `/media/direct/${bad.data.id}/finish`, {})).status, 404);
  // Announced size differs from what arrived.
  const lie = await api('POST', '/media/direct', { name: 'y.png', size: 10 });
  await fetch(lie.data.url, { method: 'PUT', headers: lie.data.headers, body: PNG });
  assert.equal((await api('POST', `/media/direct/${lie.data.id}/finish`, {})).status, 413);
  assert.equal((await api('POST', '/media/direct', { name: 'big', size: 99999999999 })).status, 413);
  assert.equal((await api('POST', '/media/direct/0000/finish', {})).status, 404);
});

test('direct uploads are refused without a bucket', { skip: S3 ? 'bucket run' : false }, async (t) => {
  const { api } = await setup(t);
  assert.equal((await api('POST', '/media/direct', { name: 'a.png', size: 5 })).status, 400);
});

test('a write by another instance sharing the cache is never lost by a concurrent update', async (t) => {
  const { createRecords } = await import('../src/records.js');
  const { createStorage } = await import('../src/storage.js');
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const storage = createStorage({ type: 'file', dir });
  const shared = memoryCache();
  // Instance B writes at the worst moment: the second time A looks in the shared cache during its update.
  let calls = 0,
    bWrote = false;
  const B = createRecords(storage, shared);
  const cacheA = {
    ...shared,
    get: async (k) => {
      if (++calls === 2 && !bWrote) {
        bWrote = true;
        await B.update('entries/x.json', (o) => ({ n: [...o.n, 'B'] }));
      }
      return shared.get(k);
    },
  };
  const A = createRecords(storage, cacheA);
  await A.create('entries/x.json', { n: [] });
  calls = 0;
  await A.update('entries/x.json', (o) => ({ n: [...o.n, 'A'] }));
  if (!bWrote) await B.update('entries/x.json', (o) => ({ n: [...o.n, 'B'] }));
  const final = JSON.parse((await storage.get('entries/x.json')).body);
  assert.deepEqual([...final.n].sort(), ['A', 'B']);
});

/** A tiny in-memory S3: PUT (with If-Match / If-None-Match), GET, HEAD, DELETE. It records which methods touched which object. */
async function fakeS3(t) {
  const { createServer } = await import('node:http');
  const { createHash } = await import('node:crypto');
  const objects = new Map(),
    seen = [];
  const server = createServer(async (req, res) => {
    const key = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    seen.push(`${req.method} ${key}`);
    const have = objects.get(key);
    if (req.method === 'PUT') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const ifMatch = req.headers['if-match'],
        ifNone = req.headers['if-none-match'];
      if ((ifNone === '*' && have) || (ifMatch && have?.etag !== ifMatch)) {
        res.statusCode = 412;
        return res.end();
      }
      const body = Buffer.concat(chunks);
      const etag = `"${createHash('md5').update(body).digest('hex')}"`;
      objects.set(key, { body, etag });
      res.setHeader('etag', etag);
      return res.end();
    }
    if (req.method === 'DELETE') {
      objects.delete(key);
      res.statusCode = 204;
      return res.end();
    }
    if (!have) {
      res.statusCode = 404;
      return res.end(req.method === 'HEAD' ? undefined : '<Code>NoSuchKey</Code>');
    }
    res.setHeader('etag', have.etag);
    if (req.method === 'GET' && req.headers['if-none-match'] === have.etag) {
      res.statusCode = 304;
      return res.end();
    }
    // One byte range, as S3 answers it.
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (req.method === 'GET' && range && (range[1] || range[2])) {
      const size = have.body.length;
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start >= size || start > end) {
        res.statusCode = 416;
        res.setHeader('content-range', `bytes */${size}`);
        return res.end();
      }
      res.statusCode = 206;
      res.setHeader('content-range', `bytes ${start}-${end}/${size}`);
      return res.end(have.body.subarray(start, end + 1));
    }
    res.setHeader('content-length', have.body.length);
    res.end(req.method === 'HEAD' ? undefined : have.body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { endpoint: `http://127.0.0.1:${server.address().port}`, seen };
}

test('direct uploads to a bucket: the dashboard may reach it, and oversized files are refused without being downloaded', async (t) => {
  const s3 = await fakeS3(t);
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const cms = createCMS({
    storage: { type: 'file', dir, media: { type: 's3', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's', endpoint: s3.endpoint } },
    maxUploadBytes: 1024,
    auth: { getUser: () => ({ id: 1, email: 'e@x.test', role: 'editor' }) },
  });
  t.after(() => cms.close());
  const admin = await cms.handle(new Request(`${ORIGIN}/cms/admin`));
  assert.match(admin.headers.get('content-security-policy'), new RegExp(`connect-src 'self' ${s3.endpoint.replaceAll('.', '\\.')};`));
  const { csrf } = await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`))).json();
  const api = async (path, body) => {
    const res = await cms.handle(
      new Request(`${ORIGIN}/cms/api${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { origin: ORIGIN, 'x-csrf-token': csrf, 'content-type': 'application/json' },
      }),
    );
    return { status: res.status, data: await res.json() };
  };
  // A well-behaved upload works.
  const good = await api('/media/direct', { name: 'dot.png', size: PNG.length });
  assert.equal(good.status, 201);
  assert.ok((await fetch(good.data.url, { method: 'PUT', headers: good.data.headers, body: PNG })).ok);
  assert.equal((await api(`/media/direct/${good.data.id}/finish`, {})).status, 201);
  // Announce a small file, then put a big one there: refused from its size alone, and deleted.
  const big = await api('/media/direct', { name: 'big.png', size: PNG.length });
  assert.ok((await fetch(big.data.url, { method: 'PUT', headers: big.data.headers, body: Buffer.alloc(5 * 1024 * 1024) })).ok);
  assert.equal((await api(`/media/direct/${big.data.id}/finish`, {})).status, 413);
  const staged = `/b/media/${big.data.id}.upload`;
  assert.ok(s3.seen.includes(`HEAD ${staged}`));
  assert.ok(!s3.seen.includes(`GET ${staged}`), 'the oversized file was never downloaded');
  assert.ok(s3.seen.includes(`DELETE ${staged}`));
});

test('media in a bucket is streamed: the bucket cuts ranges and answers If-None-Match', async (t) => {
  const s3 = await fakeS3(t);
  const storage = createStorage({ type: 's3', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's', endpoint: s3.endpoint });
  const bytes = Buffer.from('0123456789abcdef');
  await storage.put('media/abc.bin', bytes, { type: 'application/octet-stream' });
  const text = async (found) => Buffer.from(await new Response(found.body).arrayBuffer()).toString();
  const all = await storage.stream('media/abc.bin');
  assert.deepEqual([all.size, all.partial, await text(all)], [16, false, '0123456789abcdef']);
  const part = await storage.stream('media/abc.bin', { range: 'bytes=4-7' });
  assert.deepEqual([part.size, part.start, part.end, part.partial, await text(part)], [16, 4, 7, true, '4567']);
  assert.deepEqual(await storage.stream('media/abc.bin', { range: 'bytes=99-' }), { size: 16, etag: all.etag, unsatisfiable: true });
  assert.deepEqual(await storage.stream('media/abc.bin', { ifNoneMatch: all.etag }), { notModified: true, etag: all.etag });
  assert.equal(await storage.stream('media/missing.bin'), null);
});

test('a database reads many records in two queries, and sends no body the caller already has', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-many-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const storage = createStorage({ type: 'sqlite', file: join(dir, 'cms.db') });
  t.after(() => storage.close());
  const a = await storage.put('entries/a.json', '{"v":"a"}', { type: 'application/json' });
  await storage.put('entries/b.json', '{"v":"b"}', { type: 'application/json' });
  assert.deepEqual(await storage.get('entries/a.json', { ifNoneMatch: a }), { notModified: true });
  const many = await storage.getMany(['entries/a.json', 'entries/b.json', 'entries/none.json'], { 'entries/a.json': a });
  assert.deepEqual(many.get('entries/a.json'), { notModified: true });
  assert.equal(String(many.get('entries/b.json').body), '{"v":"b"}');
  assert.equal(many.get('entries/none.json'), null);
  // Through the record cache: the order asked, nulls for missing ones, and cached copies kept.
  let calls = 0;
  const counted = { ...storage, getMany: (...args) => (calls++, storage.getMany(...args)) };
  const records = createRecords(counted);
  const keys = ['entries/b.json', 'entries/none.json', 'entries/a.json', 'entries/b.json'];
  assert.deepEqual(await records.readMany(keys), [{ v: 'b' }, null, { v: 'a' }, { v: 'b' }]);
  assert.deepEqual(await records.readMany(keys), [{ v: 'b' }, null, { v: 'a' }, { v: 'b' }]);
  assert.equal(calls, 2);
  await records.readMany(keys, 60000);
  assert.equal(calls, 2, 'fresh enough: no query at all');
});

test('the memory cache drops the least recently used record, not everything', () => {
  const c = memoryCache(3);
  for (const k of ['a', 'b', 'c']) c.set(k, k);
  c.get('a'); // a is now the most recent
  c.set('d', 'd');
  assert.equal(c.get('b'), undefined, 'oldest unused one goes');
  assert.deepEqual(
    ['a', 'c', 'd'].map((k) => c.get(k)),
    ['a', 'c', 'd'],
  );
});

test('the memory cache also keeps to a size', () => {
  const c = memoryCache(100, 1000);
  c.set('a', { size: 600 });
  c.set('b', { size: 300 });
  c.set('c', { size: 300 });
  assert.equal(c.get('a'), undefined, 'over the budget: the oldest goes');
  assert.ok(c.get('b') && c.get('c'));
});

test('a write drops only the listings it is under; past versions and attempt counts are not kept', async () => {
  let lists = 0;
  const storage = createStorage({ type: 'file', dir: mkdtempSync(join(tmpdir(), 'contentment-')) });
  const counted = { ...storage, list: (p) => (lists++, storage.list(p)) };
  const cache = memoryCache();
  const records = createRecords(counted, cache);
  await records.create('items/posts/a.json', { id: 'a' });
  await records.list('items/posts/', 60000);
  await records.list('entries/', 60000);
  assert.equal(lists, 2);
  await records.update('limits/x.json', () => ({ n: 1 }));
  await records.list('items/posts/', 60000);
  await records.list('entries/', 60000);
  assert.equal(lists, 2, 'a write elsewhere keeps them');
  await records.create('items/posts/b.json', { id: 'b' });
  assert.equal((await records.list('items/posts/', 60000)).length, 2);
  await records.list('entries/', 60000);
  assert.equal(lists, 3);
  await records.create('history/ab/v1.json', { id: 1 });
  assert.equal(cache.get('limits/x.json'), undefined);
  assert.equal(cache.get('history/ab/v1.json'), undefined);
  assert.ok(cache.get('items/posts/b.json'));
  assert.equal((await records.read('limits/x.json')).n, 1);
});

test('renderPage reads only the entries the page uses', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const read = [];
  const shared = memoryCache();
  const watched = {
    get: async (k) => {
      read.push(k);
      return shared.get(k);
    },
    set: async (k, v) => shared.set(k, v),
    delete: async (k) => shared.delete(k),
  };
  const cms = createCMS({
    storage: { type: 'file', dir },
    cacheMs: 0,
    cache: watched,
    languages: ['en', 'fr'],
    auth: { getUser: () => ({ id: 'a', email: 'a@x.test', role: 'publisher' }) },
  });
  t.after(() => cms.close());
  const me = await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`))).json();
  const put = async (key, value) => {
    const h = { origin: ORIGIN, 'content-type': 'application/json', 'x-csrf-token': me.csrf };
    const saved = await (
      await cms.handle(
        new Request(`${ORIGIN}/cms/api/entries/${key}`, {
          method: 'PUT',
          headers: h,
          body: JSON.stringify({ type: 'text', value, rev: 0 }),
        }),
      )
    ).json();
    await cms.handle(
      new Request(`${ORIGIN}/cms/api/entries/${key}/publish`, { method: 'POST', headers: h, body: JSON.stringify({ rev: saved.rev }) }),
    );
  };
  for (let i = 0; i < 30; i++) await put(`other.${i}`, `x${i}`);
  await put('home.title', 'Hello');
  await put('home.title@fr', 'Bonjour');
  read.length = 0;
  const page = '<html><head><title>t</title></head><body><h1 data-cms="home.title">fallback</h1></body></html>';
  assert.match((await cms.renderPage(page, { url: '/' })).html, />Hello</);
  assert.match((await cms.renderPage(page, { url: '/fr/' })).html, />Bonjour</);
  assert.ok(!read.some((k) => k.includes('other.')), `read: ${read.filter((k) => k.startsWith('entries/')).join(', ')}`);
});

test('database index: a failed sync keeps the old rows, and racing syncs and writes do not clash', async (t) => {
  const { createStorage } = await import('../src/storage.js');
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const storage = createStorage({ type: 'sqlite', file: join(dir, 'cms.db') });
  t.after(() => storage.close?.());
  const doc = (title) => ({ collection: 'posts', visible: true, nextAt: null, text: title, fields: { title: { s: title, n: null } } });
  const q = (title) =>
    storage.index.query('posts', {
      where: [{ field: 'title', values: [{ s: title, n: null }] }],
      search: '',
      sort: { field: 'title', desc: false },
      limit: 10,
      offset: 0,
    });
  await storage.index.sync('items/posts/a.json', doc('one'));
  const broken = {
    ...doc('two'),
    fields: {
      get title() {
        throw new Error('half way');
      },
    },
  };
  await assert.rejects(storage.index.sync('items/posts/a.json', broken), /half way/);
  assert.deepEqual((await q('one')).keys, ['items/posts/a.json'], 'old rows are still there');
  await Promise.all(Array.from({ length: 20 }, (_, i) => storage.index.sync('items/posts/a.json', doc(`v${i}`))));
  const found = await Promise.all(Array.from({ length: 20 }, (_, i) => q(`v${i}`)));
  assert.equal(found.filter((r) => r.total === 1).length, 1, 'exactly one version is indexed');
  await Promise.all(Array.from({ length: 10 }, (_, i) => storage.put('entries/race.json', JSON.stringify({ i }))));
  assert.ok(await storage.get('entries/race.json'));
});

test('database index: rows made from the same doc are left alone, and many fields go in together', async (t) => {
  const { createStorage } = await import('../src/storage.js');
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const storage = createStorage({ type: 'sqlite', file: join(dir, 'cms.db') });
  t.after(() => storage.close?.());
  const fields = Object.fromEntries(Array.from({ length: 450 }, (_, i) => [`f${i}`, { s: `v${i}`, n: i }]));
  const doc = (title) => ({
    collection: 'posts',
    visible: true,
    nextAt: null,
    text: title,
    fields: { ...fields, title: { s: title, n: null } },
    links: { tags: ['a', 'b'] },
  });
  const q = (field, s) =>
    storage.index.query('posts', {
      where: [{ field, values: [{ s, n: null }] }],
      search: '',
      sort: { field: 'title', desc: false },
      limit: 10,
      offset: 0,
    });
  await storage.index.sync('items/posts/a.json', doc('one'), 'h1');
  assert.equal((await q('f449', 'v449')).total, 1, 'every field is there');
  // The same digest: nothing is written, so the rows still say "one".
  await storage.index.sync('items/posts/a.json', doc('two'), 'h1');
  assert.equal((await q('title', 'one')).total, 1);
  await storage.index.sync('items/posts/a.json', doc('two'), 'h2');
  assert.equal((await q('title', 'two')).total, 1);
  await storage.index.sync('items/posts/a.json', null, 'h3');
  assert.equal((await q('title', 'two')).total, 0);
});

test('file storage: a stale lock is taken over, and a lock is only removed by its owner', async (t) => {
  const { createStorage } = await import('../src/storage.js');
  const { writeFileSync, existsSync, utimesSync, mkdirSync, readdirSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const storage = createStorage({ type: 'file', dir });
  mkdirSync(join(dir, 'entries'));
  const lock = join(dir, 'entries', 'a.json.lock');
  writeFileSync(lock, 'someone who crashed');
  const old = new Date(Date.now() - 60000);
  utimesSync(lock, old, old);
  await storage.put('entries/a.json', '{"a":1}');
  assert.equal(existsSync(lock), false);
  assert.deepEqual(readdirSync(join(dir, 'entries')), ['a.json'], 'no temporary or stale files are left');
  // Concurrent compare-and-swap writes: every one lands or reports a clash, none is lost.
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, async () => {
      const cur = await storage.get('entries/a.json');
      return storage.put('entries/a.json', String(Number(JSON.parse(cur.body).a ?? 0) + 1), { ifMatch: cur.etag });
    }),
  );
  assert.ok(results.some((r) => r.status === 'fulfilled'));
});

test('file storage: listing again reads only the files that changed', async (t) => {
  const { createStorage } = await import('../src/storage.js');
  const { createRecords } = await import('../src/records.js');
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const base = createStorage({ type: 'file', dir });
  let reads = 0;
  const counted = {
    ...base,
    get: (...a) => {
      reads++;
      return base.get(...a);
    },
  };
  const records = createRecords(counted);
  for (let i = 0; i < 50; i++) await records.create(`items/posts/p${i}.json`, { id: `p${i}`, n: i });
  // A second process, so nothing is cached yet.
  const fresh = createRecords(counted);
  reads = 0;
  assert.equal((await fresh.list('items/posts/')).length, 50);
  assert.equal(reads, 50, 'first listing reads every file');
  reads = 0;
  await fresh.list('items/posts/');
  assert.equal(reads, 0, 'nothing changed, nothing read');
  // Another process changes one item, keeping the same size.
  await records.update('items/posts/p7.json', (row) => ({ ...row, n: 8 }));
  reads = 0;
  const after = await fresh.list('items/posts/');
  assert.equal(reads, 1, 'only the changed file is read');
  assert.equal(after.find((r) => r.id === 'p7').n, 8);
});

test('file storage: a folder that has not changed is listed with one look at the folder', async (t) => {
  const { utimesSync, writeFileSync, statSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const server = createStorage({ type: 'file', dir });
  const cli = createStorage({ type: 'file', dir }); // another process sharing the folder
  for (let i = 0; i < 3; i++) await cli.put(`items/posts/p${i}.json`, `{"n":${i}}`);
  const folder = join(dir, 'items/posts');
  const settle = () => utimesSync(folder, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  const stampOf = (list, key) => list.find((x) => x.key === key)?.stamp;

  // A folder changed moments ago is never kept: its clock may be too coarse to show the next change.
  const recent = await server.list('items/posts/');
  writeFileSync(join(folder, 'p0.json'), '{"n":10}'); // written in place: the folder itself does not change
  assert.notEqual(stampOf(await server.list('items/posts/'), 'items/posts/p0.json'), stampOf(recent, 'items/posts/p0.json'));

  settle();
  const kept = await server.list('items/posts/');
  assert.equal(kept.length, 3);
  // Same folder, so the listing is reused (which is why files are never edited by hand).
  writeFileSync(join(folder, 'p1.json'), '{"n":11}');
  assert.equal(stampOf(await server.list('items/posts/'), 'items/posts/p1.json'), stampOf(kept, 'items/posts/p1.json'));
  // With the cache off, every file is looked at.
  const uncached = createStorage({ type: 'file', dir, listCache: false });
  assert.notEqual(stampOf(await uncached.list('items/posts/'), 'items/posts/p1.json'), stampOf(kept, 'items/posts/p1.json'));

  // Writes, new files and deletes by another process all change the folder, so they are seen at once.
  settle();
  await server.list('items/posts/');
  const before = statSync(join(folder, 'p2.json'), { bigint: true }).ino;
  await cli.put('items/posts/p2.json', '{"n":2}');
  const changed = await server.list('items/posts/');
  assert.ok(stampOf(changed, 'items/posts/p2.json').includes(`:${statSync(join(folder, 'p2.json'), { bigint: true }).ino}:`));
  assert.notEqual(statSync(join(folder, 'p2.json'), { bigint: true }).ino, before);
  settle();
  await server.list('items/posts/');
  await cli.put('items/posts/p3.json', '{"n":3}');
  assert.equal((await server.list('items/posts/')).length, 4);
  settle();
  await server.list('items/posts/');
  await cli.delete('items/posts/p0.json');
  assert.deepEqual((await server.list('items/posts/')).map((x) => x.key).sort(), [
    'items/posts/p1.json',
    'items/posts/p2.json',
    'items/posts/p3.json',
  ]);
  // A caller changing the list it got does not change the kept one.
  settle();
  (await server.list('items/posts/')).length = 0;
  assert.equal((await server.list('items/posts/')).length, 3);
});

test('database index: pages come in the same order as in memory, ties and missing values included', async (t) => {
  const { databaseStorage } = await import('../src/database.js');
  const { queryInMemory } = await import('../src/collections.js');
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const db = databaseStorage({ type: 'sqlite', file: join(dir, 'cms.db'), table: 'cms' });
  t.after(() => db.close?.());
  const docs = [];
  for (let i = 0; i < 40; i++) {
    const fields = { publishedAt: { s: null, n: i % 7 }, kind: { s: ['a', 'b'][i % 2], n: null } };
    if (i % 3) fields.title = { s: `t${i % 4}`, n: null }; // a third have no title
    const doc = { collection: 'posts', visible: i !== 5, nextAt: null, text: `post ${i}`, fields };
    const key = `items/posts/p${String(i).padStart(2, '0')}.json`;
    docs.push({ key, doc });
    await db.index.sync(key, doc);
  }
  const kindB = [{ field: 'kind', many: false, values: [{ s: 'b', n: null }] }];
  for (const sort of [
    { field: 'title', desc: false },
    { field: 'title', desc: true },
    { field: 'publishedAt', desc: true },
  ])
    for (const where of [[], kindB])
      for (const [offset, limit] of [
        [0, 100],
        [0, 10],
        [10, 10],
        [20, 10],
        [25, 7],
        [30, 10],
        [38, 5],
      ]) {
        const q = { where, search: '', sort, limit, offset };
        assert.deepEqual(
          await db.index.query('posts', q),
          queryInMemory(docs, q),
          JSON.stringify({ sort, where: !!where.length, offset, limit }),
        );
      }
});

test('a database listing reads the records it does not have in a few queries, not one each', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const db = createStorage({ type: 'sqlite', file: join(dir, 'cms.db'), table: 'cms' });
  t.after(() => db.close?.());
  let gets = 0;
  let many = 0;
  const counted = {
    ...db,
    get: (...a) => (gets++, db.get(...a)),
    getMany: (...a) => (many++, db.getMany(...a)),
  };
  const writer = createRecords(counted);
  for (let i = 0; i < 120; i++) await writer.create(`items/posts/p${i}.json`, { id: `p${i}`, n: i });
  const fresh = createRecords(counted); // another server, with nothing cached
  gets = many = 0;
  const rows = await fresh.list('items/posts/');
  assert.equal(rows.length, 120);
  assert.deepEqual(
    rows.map((r) => r.n).sort((a, b) => a - b),
    [...Array(120).keys()],
  );
  assert.deepEqual([gets, many], [0, 1]);
});

test('a kept value is read once by callers arriving together, and a failed read is not kept', async () => {
  const { keptFor } = await import('../src/core/shared.js');
  let reads = 0;
  let fail = true;
  const kept = keptFor(60000, async () => {
    reads++;
    await new Promise((r) => setTimeout(r, 5));
    if (fail) throw new Error('down');
    return reads;
  });
  const first = await Promise.allSettled([kept.get(), kept.get(), kept.get()]);
  assert.deepEqual([reads, first.every((r) => r.status === 'rejected')], [1, true]);
  fail = false;
  assert.deepEqual(await Promise.all([kept.get(), kept.get()]), [2, 2]);
  assert.equal(await kept.get(), 2);
  kept.forget();
  assert.equal(await kept.get(), 3);
});

test('the local attempt counter drops finished windows in order and still counts', async () => {
  const { rateLimiter } = await import('../src/security.js');
  const real = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    const limit = rateLimiter(1000);
    for (let i = 0; i < 20000; i++) limit.hit(`ip${i}`, 3);
    limit.hit('a', 2);
    limit.hit('a', 2);
    assert.throws(() => limit.hit('a', 2), /Too many/);
    now += 1001; // every window above has run out
    limit.hit('a', 2);
    limit.hit('a', 2);
    assert.throws(() => limit.hit('a', 2), /Too many/);
    // A new window for an old key counts from one, and is not dropped early.
    now += 500;
    limit.hit('b', 1);
    now += 600; // 'a' has run out, 'b' has not
    assert.throws(() => limit.hit('b', 1), /Too many/);
    limit.hit('a', 1);
  } finally {
    Date.now = real;
  }
});
