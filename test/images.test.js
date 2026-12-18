import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createCMS } from '../src/index.js';

const ORIGIN = 'https://site.test';
const OTHER = process.env.TEST_STORAGE && JSON.parse(process.env.TEST_STORAGE);

async function setup(t, images) {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  const id = dir.slice(-6);
  const storage = !OTHER
    ? { type: 'file', dir }
    : OTHER.type === 's3'
      ? { ...OTHER, prefix: `run/${id}` }
      : { ...OTHER, table: `i_${id}`, file: join(dir, 'cms.db') };
  const cms = createCMS({ storage, cacheMs: 0, images, auth: { getUser: () => ({ id: 1, email: 'p@x.test', role: 'publisher' }) } });
  t.after(async () => {
    await cms.close();
    rmSync(dir, { recursive: true });
  });
  const { csrf } = await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`))).json();
  const upload = async (body, name = 'p.png') => {
    const res = await cms.handle(
      new Request(`${ORIGIN}/cms/api/media?name=${name}`, { method: 'POST', body, headers: { origin: ORIGIN, 'x-csrf-token': csrf } }),
    );
    return { status: res.status, data: await res.json() };
  };
  const get = async (url) => cms.handle(new Request(ORIGIN + url));
  return { cms, upload, get, csrf };
}
const picture = (w, h, fmt = 'png', extra = {}) => {
  const image = sharp({ create: { width: w, height: h, channels: 3, background: '#c33' } });
  return image[fmt]().withMetadata(extra).toBuffer();
};

test('uploads are checked, sized on demand and cleaned', async (t) => {
  const { cms, upload, get } = await setup(t);
  assert.equal(await cms.imagesEnabled(), true);
  const big = (await upload(await picture(1200, 800))).data;
  assert.deepEqual([big.width, big.height], [1200, 800]);
  const small = await get(`${big.url}?w=640`);
  assert.equal(small.headers.get('content-type'), 'image/webp');
  const meta = await sharp(Buffer.from(await small.arrayBuffer())).metadata();
  assert.equal(meta.width, 640);
  const saved = await get(`${big.url}?w=640`);
  assert.equal(saved.headers.get('content-type'), 'image/webp'); // the saved copy
  // The saved copy is checked against the browser's own without being read.
  const again = await cms.handle(new Request(`${ORIGIN}${big.url}?w=640`, { headers: { 'if-none-match': saved.headers.get('etag') } }));
  assert.equal(again.status, 304);
  // Visitors asking for a new copy at the same moment all get it, made once.
  const many = await Promise.all([1, 2, 3].map(() => get(`${big.url}?w=320`)));
  for (const r of many) assert.equal((await sharp(Buffer.from(await r.arrayBuffer())).metadata()).width, 320);
  for (const w of ['641', '5000', '0', '-1', 'abc', '1920']) {
    const r = await get(`${big.url}?w=${w}`);
    assert.equal(r.headers.get('content-type'), 'image/png', w + ' ' + r.status + ' ' + (await r.clone().text()).slice(0, 80));
  }
  const orig = await sharp(Buffer.from(await (await get(big.url)).arrayBuffer())).metadata();
  assert.equal(orig.width, 1200);

  const withGps = await picture(100, 100, 'jpeg', { exif: { IFD0: { Copyright: 'secret-camera-data' } } });
  assert.ok(withGps.includes('secret-camera-data'));
  const cleaned = Buffer.from(await (await get((await upload(withGps, 'a.jpg')).data.url)).arrayBuffer());
  assert.ok(!cleaned.includes('secret-camera-data'));

  const broken = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(40)]);
  assert.match((await upload(broken)).data.error, /could not be read/);
  const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } })
    .gif()
    .toBuffer();
  const g = (await upload(gif, 'a.gif')).data;
  assert.equal((await get(`${g.url}?w=320`)).headers.get('content-type'), 'image/gif');
  const bomb = await sharp({ create: { width: 8000, height: 8000, channels: 3, background: '#fff' } })
    .png({ compressionLevel: 9 })
    .toBuffer();
  assert.match((await upload(bomb)).data.error ?? '', /too large/);
});

test('pages get srcset for our own pictures', async (t) => {
  const { cms, upload, csrf } = await setup(t);
  const pic = (await upload(await picture(1200, 800))).data;
  const put = await cms.handle(
    new Request(`${ORIGIN}/cms/api/entries/hero`, {
      method: 'PUT',
      body: JSON.stringify({ type: 'image', value: { src: pic.url, alt: 'x' }, rev: 0 }),
      headers: { origin: ORIGIN, 'x-csrf-token': csrf, 'content-type': 'application/json' },
    }),
  );
  await cms.handle(
    new Request(`${ORIGIN}/cms/api/entries/hero/publish`, {
      method: 'POST',
      body: '{"rev":1}',
      headers: { origin: ORIGIN, 'x-csrf-token': csrf, 'content-type': 'application/json' },
    }),
  );
  assert.equal(put.status, 200);
  const { html } = await cms.renderPage('<img data-cms="hero" src="/x.png">', { url: '/' });
  assert.match(html, /srcset="[^"]*\.png\?w=320 320w, [^"]*\?w=640 640w/);
  const script = await (await cms.handle(new Request(`${ORIGIN}/cms/client/config.js`))).text();
  assert.match(script, /const WIDTHS = \[320,640,960,1280,1920\];/);
});

test('images can be turned off', async (t) => {
  const { cms, upload, get } = await setup(t, false);
  assert.equal(await cms.imagesEnabled(), false);
  const pic = (await upload(await picture(1200, 800))).data;
  assert.equal(pic.width, undefined);
  assert.equal((await get(`${pic.url}?w=640`)).headers.get('content-type'), 'image/png');
  assert.match(await (await cms.handle(new Request(`${ORIGIN}/cms/client/config.js`))).text(), /const WIDTHS = \[\];/);
});
