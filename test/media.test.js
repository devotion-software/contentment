import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createCMS } from '../src/index.js';
import { createStorage, byteRange } from '../src/storage.js';
import { fetchPublic, isPrivateAddress } from '../src/fetchpublic.js';
import { PNG } from './fixtures.js';

const ORIGIN = 'https://site.test';
const PASS = 'correct horse battery';

async function setup(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-media-'));
  const cms = createCMS({ storage: { type: 'file', dir }, ...options });
  for (const role of ['publisher', 'editor']) await cms.createUser(`${role}@x.test`, PASS, role);
  const call = async (path, { method = 'GET', body, raw, as, type, range } = {}) => {
    const headers = {};
    if (range) headers.range = range;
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

  // Deleting the file stops it being served; in the bin it keeps its addresses, and erasing it frees them.
  const pub = await login('publisher');
  assert.equal((await call(`/api/media/${id}`, { method: 'DELETE', as: pub })).status, 200);
  assert.equal((await call('/media/dogs/biscuit.png')).status, 404);
  assert.equal((await call(`/api/media/${other.data.id}`, { method: 'PATCH', as: ed, body: { path: 'dogs/biscuit.png' } })).status, 409);
  assert.equal((await call(`/api/bin/media/${id}`, { method: 'DELETE', as: pub })).status, 200);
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
  // The address with the current version always shows these bytes, so browsers keep it; others are checked daily.
  const path = replaced.data.url.replace('/cms', '');
  assert.match((await call(path)).headers.get('cache-control'), /immutable/);
  assert.equal((await call(path.replace(/\?v=1$/, ''))).headers.get('cache-control'), 'public, max-age=86400');
  assert.equal((await call(path.replace(/\?v=1$/, '?v=0'))).headers.get('cache-control'), 'public, max-age=86400');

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

test('cropping, turning and mirroring pictures', async (t) => {
  const { call, login, done } = await setup();
  t.after(done);
  const ed = await login('editor');
  const pub = await login('publisher');
  // 40 × 20: the left half red, the right half blue.
  const half = (color) => ({ input: { create: { width: 20, height: 20, channels: 3, background: color } } });
  const raw = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#000' } })
    .composite([
      { ...half('#ff0000'), left: 0, top: 0 },
      { ...half('#0000ff'), left: 20, top: 0 },
    ])
    .png()
    .toBuffer();
  const { id } = (await call('/api/media?name=two.png', { method: 'POST', as: ed, raw })).data;
  const pixel = async (row, x, y) => {
    const buf = (await call(row.url.replace('/cms', ''))).data;
    const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
    const i = (y * info.width + x) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const edit = (body, as = ed) => call(`/api/media/${id}/edit`, { method: 'POST', as, body: { copy: true, ...body } });

  // Turned a quarter clockwise: 20 wide, 40 tall, red (the old left) now on top.
  const turned = await edit({ rotate: 90 });
  assert.equal(turned.status, 201);
  assert.deepEqual([turned.data.width, turned.data.height], [20, 40]);
  assert.equal(turned.data.name, 'two.png (edited)');
  assert.deepEqual(await pixel(turned.data, 10, 5), [255, 0, 0]);
  // The crop is measured on the turned picture: its bottom half is the blue one.
  const cropped = await edit({ rotate: 90, crop: { left: 0, top: 20, width: 20, height: 20 } });
  assert.deepEqual([cropped.data.width, cropped.data.height], [20, 20]);
  assert.deepEqual(await pixel(cropped.data, 10, 10), [0, 0, 255]);
  // Mirrored: blue on the left.
  const mirrored = await edit({ flip: true });
  assert.deepEqual(await pixel(mirrored.data, 5, 10), [0, 0, 255]);

  // Refused: crops outside the turned picture, odd angles, no change, and editors changing the file itself.
  assert.equal((await edit({ crop: { left: 0, top: 0, width: 40, height: 40 } })).status, 400);
  assert.equal((await edit({ rotate: 90, crop: { left: 0, top: 0, width: 40, height: 20 } })).status, 400);
  assert.equal((await edit({ crop: { left: 1.5, top: 0, width: 10, height: 10 } })).status, 400);
  assert.equal((await edit({ rotate: 45 })).status, 400);
  assert.equal((await edit({ crop: { left: 0, top: 0, width: 40, height: 20 } })).status, 400);
  assert.equal((await edit({ rotate: 180, copy: false })).status, 403);
  const inPlace = await edit({ rotate: 270, copy: false }, pub);
  assert.equal(inPlace.status, 200);
  assert.deepEqual([inPlace.data.width, inPlace.data.height], [20, 40]);
  assert.deepEqual(await pixel(inPlace.data, 10, 35), [255, 0, 0]);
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

const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64)]);

test('text, CSV, Markdown and video files: checked strictly and served safely', async (t) => {
  const { cms, call, login, done } = await setup();
  t.after(done);
  const ed = await login('editor');
  const up = (name, bytes) => call(`/api/media?name=${encodeURIComponent(name)}`, { method: 'POST', as: ed, raw: Buffer.from(bytes) });

  const csv = await up('prices.csv', 'name,price\n"Big, red",3\n');
  assert.equal(csv.status, 201);
  assert.equal(csv.data.mime, 'text/csv');
  assert.match(csv.data.url, /\.csv$/);
  const md = await up('Notes.MD', '# Notes\n\n<script>alert(1)</script> is shown as text');
  assert.equal(md.data.mime, 'text/markdown');
  assert.equal((await up('readme.txt', 'Hello')).data.mime, 'text/plain');

  // Served as plain text, never as HTML or anything a browser runs, and in a sandbox.
  const got = await call(md.data.url.replace(/^\/cms/, ''));
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  assert.match(got.headers.get('content-security-policy'), /sandbox/);

  // Refused: other names, markup at the start, control bytes, invalid UTF-8, text with no name.
  for (const [name, bytes] of [
    ['page.html', 'hello'],
    ['icon.svg', 'hello'],
    ['x.txt', '<!DOCTYPE html><p>hi'],
    ['x.md', '  <svg onload=alert(1)>'],
    ['x.csv', '\ufeff<script>1</script>'],
    ['x.txt', 'a\u0000b'],
    ['x.txt', Buffer.from([0xc3, 0x28])],
    ['upload', 'plain words'],
  ])
    assert.equal((await up(name, bytes)).status, 415, `${name} should be refused`);
  // A picture named .txt is still a picture: the bytes decide.
  assert.equal((await up('sneaky.txt', PNG)).data.mime, 'image/png');

  const video = await up('clip.mp4', mp4);
  assert.equal(video.data.mime, 'video/mp4');
  const quicktime = Buffer.from(mp4);
  quicktime.write('qt  ', 8, 'latin1');
  assert.equal((await up('clip.mov', quicktime)).status, 415);

  // Parts of a video, so players can seek.
  const path = video.data.url.replace(/^\/cms/, '');
  const part = await cmsGet(call, path, 'bytes=4-11');
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 4-11/${mp4.length}`);
  assert.equal(part.data.toString('latin1'), 'ftypisom');
  const tail = await cmsGet(call, path, 'bytes=-4');
  assert.equal(tail.headers.get('content-range'), `bytes ${mp4.length - 4}-${mp4.length - 1}/${mp4.length}`);
  assert.equal((await cmsGet(call, path, `bytes=${mp4.length}-`)).status, 416);
  assert.equal((await cmsGet(call, path, 'bytes=0-1,4-5')).status, 200, 'several ranges: the whole file');
  assert.equal(part.headers.get('content-length'), '8');
  // An ETag lets the browser ask whether its copy is still current.
  const whole = await call(path);
  const etag = whole.headers.get('etag');
  assert.match(etag, /^"[\w-]+"$/);
  assert.equal(whole.headers.get('content-length'), String(mp4.length));
  assert.deepEqual(whole.data, mp4);
  const again = await cms.handle(new Request(`${ORIGIN}/cms${path}`, { headers: { 'if-none-match': etag } }));
  assert.equal(again.status, 304);
  assert.equal(again.headers.get('etag'), etag);
});

test('storage streams media, and a store that cannot stream reads the whole object', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-stream-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const bytes = Buffer.from('0123456789abcdef');
  for (const config of [
    { type: 'file', dir: join(dir, 'files') },
    { type: 'sqlite', file: join(dir, 'cms.db') },
  ]) {
    const storage = createStorage(config);
    t.after(() => storage.close?.());
    await storage.verify();
    await storage.put('media/abc.bin', bytes, { type: 'application/octet-stream' });
    const read = async (found) => Buffer.from(await new Response(found.body).arrayBuffer()).toString();
    const all = await storage.stream('media/abc.bin');
    assert.deepEqual([all.size, all.partial, await read(all)], [16, false, '0123456789abcdef'], config.type);
    const part = await storage.stream('media/abc.bin', { range: 'bytes=2-5' });
    assert.deepEqual([part.start, part.end, part.partial, await read(part)], [2, 5, true, '2345'], config.type);
    assert.equal(await read(await storage.stream('media/abc.bin', { range: 'bytes=-3' })), 'def');
    assert.equal((await storage.stream('media/abc.bin', { range: 'bytes=16-' })).unsatisfiable, true);
    assert.match(all.etag, /^".+"$/);
    assert.equal(await storage.stream('media/missing.bin'), null);
  }
  assert.equal(byteRange('bytes=0-1,4-5', 10), null);
  assert.deepEqual(byteRange('bytes=8-', 10), { start: 8, end: 9 });
});

test('uploadTypes limits what can be uploaded', async (t) => {
  assert.throws(() => createCMS({ storage: { type: 'file', dir: tmpdir() }, uploadTypes: ['images', 'exe'] }), /uploadTypes/);
  assert.throws(() => createCMS({ storage: { type: 'file', dir: tmpdir() }, uploadTypes: [] }), /uploadTypes/);
  const { call, login, done } = await setup({ uploadTypes: ['images'] });
  t.after(done);
  const ed = await login('editor');
  assert.equal((await call('/api/media?name=a.png', { method: 'POST', as: ed, raw: PNG })).status, 201);
  const no = await call('/api/media?name=a.mp4', { method: 'POST', as: ed, raw: mp4 });
  assert.equal(no.status, 415);
  assert.match(no.data.error, /^Only pictures \(PNG, JPEG, GIF, WebP\) can be uploaded$/);
});

async function cmsGet(call, path, range) {
  return call(path, { range });
}

test('folders group files without changing their addresses', async (t) => {
  const { call, login, done } = await setup();
  t.after(done);
  const ed = await login('editor');
  const up = await call('/api/media?name=dog.png', { method: 'POST', raw: PNG, as: ed, type: 'image/png' });
  const { id, url } = up.data;
  assert.equal(up.data.folder, null);
  const moved = await call(`/api/media/${id}`, { method: 'PATCH', as: ed, body: { folder: '  Dogs   and  cats ' } });
  assert.deepEqual([moved.data.folder, moved.data.url], ['Dogs and cats', url]);
  assert.equal((await call('/api/media', { as: ed })).data[0].folder, 'Dogs and cats');
  assert.equal((await call(new URL(url, ORIGIN).pathname.replace(/^\/cms/, ''))).status, 200);
  assert.equal((await call(`/api/media/${id}`, { method: 'PATCH', as: ed, body: { folder: 'x'.repeat(61) } })).status, 400);
  assert.equal((await call(`/api/media/${id}`, { method: 'PATCH', as: ed, body: { name: 'Dog' } })).data.folder, 'Dogs and cats');
  assert.equal((await call(`/api/media/${id}`, { method: 'PATCH', as: ed, body: { folder: null } })).data.folder, null);
});
