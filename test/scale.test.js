import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';
import { memoryCache } from '../src/records.js';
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
  const ids = new Set([...first.data.items, ...(await api('GET', '/collections/notes/items?offset=25')).data.items, ...third.data.items].map((i) => i.id));
  assert.equal(ids.size, 60);
  const found = await api('GET', '/collections/notes/items?search=Note%2017');
  assert.equal(found.data.total, 1);
});

test('two instances sharing storage and a shared cache see each other\'s changes at once', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const shared = memoryCache();
  let hits = 0;
  const counted = { get: async (k) => { hits++; return shared.get(k); }, set: async (k, v) => shared.set(k, v), delete: async (k) => shared.delete(k) };
  const make = () => createCMS({ storage: { type: 'file', dir }, cacheMs: 0, cache: counted, auth: { getUser: () => ({ id: 'a', email: 'a@x.test', role: 'publisher' }) } });
  const [one, two] = [make(), make()];
  t.after(() => Promise.all([one.close(), two.close()]));
  const call = async (cms, method, path, body) => {
    const me = await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`))).json();
    const res = await cms.handle(new Request(`${ORIGIN}/cms/api${path}`, { method, body: body && JSON.stringify(body), headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-csrf-token': me.csrf } }));
    return { status: res.status, data: await res.json() };
  };
  const saved = await call(one, 'PUT', '/entries/home.title', { type: 'text', value: 'First', rev: 0 });
  await call(one, 'POST', '/entries/home.title/publish', { rev: saved.data.rev });
  assert.equal((await two.getContent(["home.title"]))["home.title"].value, 'First');
  const again = await call(two, 'GET', '/entries?keys=home.title');
  const second = await call(two, 'PUT', '/entries/home.title', { type: 'text', value: 'Second', rev: again.data[0].rev });
  assert.equal(second.status, 200);
  await call(two, 'POST', '/entries/home.title/publish', { rev: second.data.rev });
  assert.equal((await one.getContent(['home.title']))['home.title'].value, 'Second');
  assert.ok(hits > 0);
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
