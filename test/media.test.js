import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createCMS } from '../src/index.js';
import { fetchPublic, isPrivateAddress } from '../src/fetchpublic.js';
import { PNG } from './fixtures.js';

const ORIGIN = 'https://site.test';
const PASS = 'correct horse battery';

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-media-'));
  const cms = createCMS({ storage: { type: 'file', dir } });
  for (const role of ['publisher', 'editor']) await cms.createUser(`${role}@x.test`, PASS, role);
  const call = async (path, { method = 'GET', body, raw, as, type } = {}) => {
    const headers = {};
    if (method !== 'GET') headers.origin = ORIGIN;
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (type) headers['content-type'] = type;
    if (as) Object.assign(headers, { cookie: as.cookie, 'x-csrf-token': as.csrf });
    const res = await cms.handle(new Request(ORIGIN + '/cms' + path, { method, headers, body: raw ?? (body && JSON.stringify(body)) }), {
      ip: '1.1.1.1',
    });
    const buf = Buffer.from(await res.arrayBuffer());
    const json = (res.headers.get('content-type') ?? '').includes('json');
    return { status: res.status, headers: res.headers, data: json ? JSON.parse(buf) : buf };
  };
  const login = async (role) => {
    const r = await call('/api/login', { method: 'POST', body: { email: `${role}@x.test`, password: PASS } });
    const cookie = r.headers.getSetCookie()[0].split(';')[0];
    const me = await call('/api/me', { as: { cookie } });
    return { cookie, csrf: me.data.csrf };
  };
  return { cms, call, login, done: async () => (await cms.close(), rmSync(dir, { recursive: true })) };
}

const picture = (width, color = '#3366cc') =>
  sharp({ create: { width, height: Math.round(width / 2), channels: 3, background: color } })
    .png()
    .toBuffer();

test('renaming, describing and giving a file a readable address', async (t) => {
  const { call, login, done } = await setup();
  t.after(done);
  const ed = await login('editor');
  const up = await call('/api/media?name=dog.png', { method: 'POST', as: ed, raw: PNG });
  assert.equal(up.status, 201);
  const { id } = up.data;
  assert.ok(up.data.createdAt && up.data.updatedAt);

  const named = await call(`/api/media/${id}`, {
    method: 'PATCH',
    as: ed,
    body: { name: 'Biscuit', alt: 'A brown dog', path: '/Animals/biscuit.png' },
  });
  assert.equal(named.status, 200);
  assert.equal(named.data.name, 'Biscuit');
  assert.equal(named.data.alt, 'A brown dog');
  assert.equal(named.data.path, 'animals/biscuit.png');
  assert.equal(named.data.url, '/cms/media/animals/biscuit.png');
  assert.equal((await call('/media/animals/biscuit.png')).status, 200);
  assert.equal((await call(new URL(up.data.url, ORIGIN).pathname.replace('/cms', ''))).status, 200, 'its own address still works');

  // A new address keeps the old one working.
  await call(`/api/media/${id}`, { method: 'PATCH', as: ed, body: { path: 'dogs/biscuit.png' } });
  assert.equal((await call('/media/dogs/biscuit.png')).status, 200);
  assert.equal((await call('/media/animals/biscuit.png')).status, 200);

  // Bad or taken addresses are refused.
  for (const path of ['../x.png', 'a b.png', 'x.jpg', 'x.html', '.png', 'a//b.png'])
    assert.equal((await call(`/api/media/${id}`, { method: 'PATCH', as: ed, body: { path } })).status, 400, path);
  const other = await call('/api/media?name=other.png', { method: 'POST', as: ed, raw: await picture(40) });
  assert.equal((await call(`/api/media/${other.data.id}`, { method: 'PATCH', as: ed, body: { path: 'dogs/biscuit.png' } })).status, 409);
  // An address shaped like another file's own name can never take that file's place.
  await call(`/api/media/${other.data.id}`, { method: 'PATCH', as: ed, body: { path: `${id}.png` } });
  const own = await call(`/media/${id}.png`);
  assert.deepEqual([own.status, own.data.length], [200, PNG.length]);
  assert.equal((await call('/media/nothing/here.png')).status, 404);

  // Deleting the file frees its addresses.
  const pub = await login('publisher');
  assert.equal((await call(`/api/media/${id}`, { method: 'DELETE', as: pub })).status, 200);
  assert.equal((await call('/media/dogs/biscuit.png')).status, 404);
  assert.equal((await call(`/api/media/${other.data.id}`, { method: 'PATCH', as: ed, body: { path: 'dogs/biscuit.png' } })).status, 200);
});

test('duplicating, replacing and resizing', async (t) => {
  const { call, login, done } = await setup();
  t.after(done);
  const ed = await login('editor');
  const pub = await login('publisher');
  const up = await call('/api/media?name=wide.png', { method: 'POST', as: ed, raw: await picture(800) });
  const { id } = up.data;
  assert.equal(up.data.width, 800);

  const copy = await call(`/api/media/${id}/duplicate`, { method: 'POST', as: ed });
  assert.equal(copy.status, 201);
  assert.notEqual(copy.data.id, id);
  assert.equal(copy.data.name, 'wide.png (copy)');
  assert.equal((await call(copy.data.url.replace('/cms', ''))).status, 200);

  // Replacing: publishers only, and with the same type so the address stays right.
  const next = await picture(600, '#cc3333');
  assert.equal((await call(`/api/media/${id}/file`, { method: 'PUT', as: ed, raw: next })).status, 403);
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
  assert.equal((await call(`/api/media/${id}/file`, { method: 'PUT', as: pub, raw: pdf })).status, 415);
  const replaced = await call(`/api/media/${id}/file`, { method: 'PUT', as: pub, raw: next });
  assert.equal(replaced.status, 200);
  assert.equal(replaced.data.width, 600);
  assert.match(replaced.data.url, /\?v=1$/);

  // Resizing: a copy for anyone, in place for publishers, never larger.
  const small = await call(`/api/media/${id}/resize`, { method: 'POST', as: ed, body: { width: 300, copy: true } });
  assert.equal(small.status, 201);
  assert.equal(small.data.width, 300);
  assert.equal((await call(`/api/media/${id}/resize`, { method: 'POST', as: ed, body: { width: 300 } })).status, 403);
  assert.equal((await call(`/api/media/${id}/resize`, { method: 'POST', as: pub, body: { width: 900 } })).status, 400);
  const inPlace = await call(`/api/media/${id}/resize`, { method: 'POST', as: pub, body: { width: 200 } });
  assert.equal(inPlace.status, 200);
  assert.equal(inPlace.data.width, 200);
  assert.ok(inPlace.data.updatedAt >= inPlace.data.createdAt);
  assert.equal((await call('/api/media', { as: ed })).data.length, 3);
});

test('uploading from a web address refuses private addresses', async (t) => {
  const { call, login, done } = await setup();
  t.after(done);
  const ed = await login('editor');
  for (const url of [
    'http://127.0.0.1/x.png',
    'http://localhost/x.png',
    'http://10.0.0.1/x.png',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/x.png',
    'http://[::ffff:127.0.0.1]/x.png',
    'file:///etc/passwd',
    'https://example.com:8443/x.png',
    'https://user:pw@example.com/x.png',
    'not an address',
  ])
    assert.equal((await call('/api/media/from-url', { method: 'POST', as: ed, body: { url } })).status, 400, url);
  // Replacing a file from an address: publishers only, and the same checks on the address.
  const up = await call('/api/media?name=dog.png', { method: 'POST', as: ed, raw: PNG });
  const replaceUrl = `/api/media/${up.data.id}/from-url`;
  assert.equal((await call(replaceUrl, { method: 'PUT', as: ed, body: { url: 'https://example.com/x.png' } })).status, 403);
  const pub = await login('publisher');
  for (const url of ['http://127.0.0.1/x.png', 'http://169.254.169.254/latest/meta-data', 'file:///etc/passwd'])
    assert.equal((await call(replaceUrl, { method: 'PUT', as: pub, body: { url } })).status, 400, url);
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'])
    assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['93.184.216.34', '2606:2800:220:1::']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('fetchPublic follows redirects and limits the size', async (t) => {
  const png = await picture(40);
  const server = http.createServer((req, res) => {
    if (req.url === '/moved') return res.writeHead(302, { location: '/pic.png' }).end();
    if (req.url === '/big') return res.writeHead(200).end(Buffer.alloc(5000));
    res.writeHead(200, { 'content-type': 'image/png' }).end(png);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  // A real request from the route never allows private addresses; this does only to reach the local test server.
  const r = await fetchPublic(`${base}/moved`, { maxBytes: 100000, allowPrivate: true });
  assert.equal(r.finalUrl.pathname, '/pic.png');
  assert.deepEqual(r.body, png);
  await assert.rejects(fetchPublic(`${base}/big`, { maxBytes: 1000, allowPrivate: true }), /too large/);
  await assert.rejects(fetchPublic(`${base}/pic.png`, { maxBytes: 100000 }), /public internet|standard web ports/);
});
