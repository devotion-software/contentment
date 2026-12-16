import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';

const OTHER = process.env.TEST_STORAGE && JSON.parse(process.env.TEST_STORAGE);
const SITE = 'https://site.test';

async function setup(t) {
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
    auth: { getUser: () => ({ id: 1, role: 'admin' }) },
    seo: { siteUrl: SITE, siteName: 'Bakery', pages: ['/', '/contact'] },
    collections: { posts: { fields: { title: 'text', photo: 'image', body: 'rich' }, seo: { url: '/blog/{slug}' } } },
  });
  t.after(async () => {
    await cms.close();
    rmSync(dir, { recursive: true });
  });
  const call = async (path, method = 'GET', body) => {
    const me = await (await cms.handle(new Request(`${SITE}/cms/api/me`))).json();
    const res = await cms.handle(
      new Request(`${SITE}/cms/api${path}`, {
        method,
        body: body && JSON.stringify(body),
        headers: { origin: SITE, 'content-type': 'application/json', 'x-csrf-token': me.csrf },
      }),
    );
    return { status: res.status, data: await res.json() };
  };
  const publish = async (key, type, value) => {
    const path = `/entries/${encodeURIComponent(key)}`;
    const saved = await call(path, 'PUT', { type, value, rev: 0 });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    await call(`${path}/publish`, 'POST', { rev: saved.data.rev });
  };
  const post = async (value) => {
    const made = (await call('/collections/posts/items', 'POST', { value })).data;
    await call(`/collections/posts/items/${made.id}/publish`, 'POST', { rev: made.rev });
    return made;
  };
  return { cms, call, publish, post };
}

const PAGE = `<!DOCTYPE html>
<html><head>
<title>Old title</title>
<meta name="viewport" content="width=device-width">
</head><body>
<!-- keep   this comment and spacing -->
<h1 data-cms="t">Fallback</h1>
<script data-cms="t">var untouched = 1;</script>
<ul data-cms-collection="posts"><template><li><a data-cms-href="/blog/{slug}" data-field="title"></a></li></template></ul>
</body></html>`;

test('page content and head tags are rendered on the server', async (t) => {
  const { cms, publish, post } = await setup(t);
  const nasty = '</title><script>alert(1)</script> "&';
  await publish('t', 'text', nasty);
  await publish('seo:', 'seo', { title: nasty, description: 'Bread "daily" & more', image: { src: '/cms/media/a.png' } });
  await post({ title: 'First <b>post</b>' });
  const { html, status } = await cms.renderPage(PAGE, { url: '/?utm=1' });
  assert.equal(status, 200);
  assert.ok(!html.includes('<script>alert'));
  assert.equal(html.match(/<title>/g).length, 1);
  assert.ok(!html.includes('Old title'));
  assert.match(html, /name="description" content="Bread &#34;daily&#34; &#38; more"/);
  assert.match(html, /rel="canonical" href="https:\/\/site.test\/"/);
  assert.match(html, /property="og:image" content="https:\/\/site.test\/cms\/media\/a.png"/);
  assert.match(html, /<script data-cms="t">var untouched = 1;<\/script>/);
  assert.ok(html.includes('<!-- keep   this comment and spacing -->'));
  assert.match(
    html,
    /<li data-cms-of="posts" data-cms-id="\w+"><a data-cms-href="\/blog\/\{slug\}" data-field="title" href="\/blog\/first-b-post-b">First &lt;b&gt;post/,
  );
  assert.match(html, /data-cms-rendered/);
});

test('item pages, missing items and the sitemap', async (t) => {
  const { cms, publish, post, call } = await setup(t);
  await post({ title: 'Buns', body: `<p>Warm &amp; sticky.</p><p>${'More words here. '.repeat(30)}</p>`, photo: { src: '/p.jpg' } });
  const meta = await cms.metadata('/blog/buns/');
  assert.deepEqual([meta.title, meta.type, meta.image, meta.canonical], ['Buns', 'article', `${SITE}/p.jpg`, `${SITE}/blog/buns`]);
  assert.ok(meta.description.startsWith('Warm & sticky. More') && meta.description.length <= 160);
  const page = await cms.renderPage('<head></head><article data-cms-item="posts"><h1 data-field="title"></h1></article>', {
    url: '/blog/buns',
  });
  assert.match(page.html, /<h1 data-field="title">Buns<\/h1>/);
  const missing = await cms.renderPage('<head></head>', { url: '/blog/nope' });
  assert.equal(missing.status, 404);
  assert.match(missing.html, /noindex/);
  await publish('seo:hidden', 'seo', { title: 'x', noindex: true });
  await publish('seo:about', 'seo', { title: 'About' });
  const xml = await (await cms.handle(new Request(`${SITE}/sitemap.xml`))).text();
  assert.deepEqual([...xml.matchAll(/<loc>https:\/\/site.test([^<]*)<\/loc>/g)].map((m) => m[1]).sort(), [
    '/',
    '/about',
    '/blog/buns',
    '/contact',
  ]);
  assert.equal((await call('/entries/seo%3Ax', 'PUT', { type: 'text', value: 'x', rev: 0 })).status, 400);
  assert.equal((await call('/entries/plain', 'PUT', { type: 'seo', value: {}, rev: 0 })).status, 400);
});

test('SEO settings are validated', () => {
  assert.throws(() => createCMS({ seo: { siteUrl: 'http://site.test' } }), /https/);
  assert.throws(() => createCMS({ collections: { p: { fields: { a: 'text' }, seo: { url: '/p' } } } }), /slug/);
});

test('one unreadable date does not break the sitemap', async () => {
  const { sitemapXml } = await import('../src/seo.js');
  const xml = sitemapXml([
    { loc: 'https://x.test/a', lastmod: 'not a date' },
    { loc: 'https://x.test/b', lastmod: Date.UTC(2026, 0, 2) },
  ]);
  assert.match(xml, /<url><loc>https:\/\/x.test\/a<\/loc><\/url>/);
  assert.match(xml, /<lastmod>2026-01-02T00:00:00.000Z<\/lastmod>/);
});

test('dates with a time part, or unreadable ones, are still shown', async () => {
  const { renderHtml } = await import('../src/render.js');
  const html =
    '<div data-cms-item="posts"><time data-field="a" data-field-type="date"></time><time data-field="b" data-field-type="date"></time><time data-field="c" data-field-type="date"></time></div>';
  const out = await renderHtml(
    html,
    {
      content: {},
      item: async () => ({ a: '2026-03-04', b: '2026-03-04T10:00:00Z', c: 'soon' }),
      listItems: async () => [],
      locale: 'en-GB',
    },
    {},
  );
  assert.match(out, /data-field="a" data-field-type="date">04\/03\/2026</);
  assert.match(out, /data-field="b" data-field-type="date">04\/03\/2026</);
  assert.match(out, /data-field="c" data-field-type="date">soon</);
  assert.doesNotMatch(out, /Invalid Date/);
});
