import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';

const OTHER = process.env.TEST_STORAGE && JSON.parse(process.env.TEST_STORAGE);
const SITE = 'https://site.test';

async function setup(t, extra = {}) {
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
    ...extra,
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
  // Filled elements say so, so visitors' browsers do not fetch and repaint them; a <script> is never touched.
  assert.match(html, /<h1 data-cms="t" data-cms-rendered>/);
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

test('sections: cleaned when saved, rendered on the server, unknown or unsafe blocks refused', async (t) => {
  const { cms, publish } = await setup(t);
  await publish('home.body', 'sections', [
    { type: 'text', html: '<p>Hello <b>there</b></p><script>alert(1)</script>', extra: 'dropped' },
    { type: 'columns', columns: ['<p>One</p>', '<p onclick="x()">Two</p>'] },
    { type: 'image', src: '/cms/media/a.png', alt: 'A "loaf"', caption: 'Fresh <today>' },
    { type: 'button', text: 'Order <now>', href: '/order' },
    { type: 'quote', text: 'Best bread', cite: 'Sam' },
    { type: 'divider' },
  ]);
  const { 'home.body': stored } = await cms.getContent(['home.body']);
  assert.equal(stored.type, 'sections');
  assert.deepEqual(stored.value[0], { type: 'text', html: '<p>Hello <b>there</b></p>' });
  assert.equal(stored.value[1].columns[1], '<p>Two</p>');
  const { html } = await cms.renderPage('<head></head><main data-cms="home.body" data-cms-type="sections"><p>Fallback</p></main>', {
    url: '/',
  });
  assert.ok(!html.includes('Fallback') && !html.includes('<script>alert') && !html.includes('onclick'));
  assert.match(html, /<div class="cms-block cms-columns cms-cols-2"><div class="cms-column"><p>One<\/p><\/div>/);
  assert.match(
    html,
    /<img src="\/cms\/media\/a.png" alt="A &quot;loaf&quot;" loading="lazy"><figcaption>Fresh &lt;today&gt;<\/figcaption>/,
  );
  assert.match(html, /<a class="cms-button-link" href="\/order">Order &lt;now&gt;<\/a>/);
  assert.match(html, /<hr class="cms-block cms-divider">/);
  const { sectionsHtml } = await import('../src/index.js');
  assert.match(sectionsHtml(stored.value), /^<div class="cms-block cms-text"><p>Hello/);
  for (const bad of [
    [{ type: 'script' }],
    [{ type: 'button', text: 'x', href: 'javascript:alert(1)' }],
    [{ type: 'image', src: '//evil.test/x.png' }],
    [{ type: 'columns', columns: ['only one'] }],
    'not a list',
    Array.from({ length: 61 }, () => ({ type: 'divider' })),
  ])
    await assert.rejects(publish('home.bad', 'sections', bad), undefined, JSON.stringify(bad).slice(0, 60));
  const css = await cms.handle(new Request(`${SITE}/cms/sections.css`));
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);
  // Sections drawn on the server get their default look in <head> at once (first, so the site's own styles win),
  // from the long-cached address.
  const v = html.match(/^<head>\n<link rel="stylesheet" href="\/cms\/sections\.css\?v=([0-9a-f]{16})">/)?.[1];
  assert.ok(v, 'the stylesheet comes first in <head>');
  assert.match((await cms.handle(new Request(`${SITE}/cms/sections.css?v=${v}`))).headers.get('cache-control'), /immutable/);
  // Not added twice, nor to a page without sections; a page's own links to the browser files get the version too.
  const own = (
    await cms.renderPage(
      `<head><link rel="stylesheet" href="/cms/sections.css"><script src='/cms/client.js' defer></script></head><main data-cms="home.body" data-cms-type="sections"></main>`,
      { url: '/' },
    )
  ).html;
  assert.equal(own.match(/sections\.css/g).length, 1);
  assert.ok(own.includes(`href="/cms/sections.css?v=${v}"`) && own.includes(`src='/cms/client.js?v=${v}'`));
  const plain = (await cms.renderPage('<head></head><h1>Hi</h1>', { url: '/' })).html;
  assert.doesNotMatch(plain, /sections\.css/);
});

test('RSS and Atom feeds of a collection: published items only, escaped, linked from every page, per language', async (t) => {
  const { cms, call, post } = await setup(t, {
    languages: ['en', 'fr'],
    collections: {
      posts: {
        label: 'Blog',
        fields: { title: 'text', body: 'rich' },
        seo: { url: '/blog/{slug}' },
        feed: { limit: 2 },
      },
    },
  });
  const old = await post({ title: 'Old', body: '<p>First</p>' });
  await new Promise((r) => setTimeout(r, 5));
  await post({ title: 'Buns & <b>"rolls"</b>', body: '<p>Warm <script>x()</script>and sticky</p>' });
  await new Promise((r) => setTimeout(r, 5));
  await post({ title: 'Newest', body: '<p>Hot</p>' });
  await call('/collections/posts/items', 'POST', { value: { title: 'Secret draft' } });
  const get = async (path) => {
    const res = await cms.handle(new Request(`${SITE}${path}`));
    return { status: res.status, type: res.headers.get('content-type'), text: await res.text() };
  };
  const rss = await get('/feed/posts.xml');
  assert.equal(rss.status, 200);
  assert.match(rss.type, /^application\/rss\+xml/);
  assert.match(rss.text, /<title>Blog<\/title>|<title>Bakery: Blog<\/title>/);
  // Newest first, at most the limit, no drafts; titles escaped; summaries plain text.
  const titles = [...rss.text.matchAll(/<item><title>([^<]*)<\/title>/g)].map((m) => m[1]);
  assert.deepEqual(titles, ['Newest', 'Buns &#38; &#60;b&#62;&#34;rolls&#34;&#60;/b&#62;']);
  assert.ok(!rss.text.includes('Secret draft') && !rss.text.includes('<script') && !rss.text.includes('Old<'));
  assert.match(rss.text, /<description>Warm and sticky<\/description>/);
  assert.match(rss.text, /<link>https:\/\/site.test\/blog\/newest<\/link>/);
  assert.match(rss.text, /<pubDate>[A-Z][a-z]{2}, \d\d [A-Z][a-z]{2} \d{4}/);
  const atom = await get('/feed/posts.atom');
  assert.match(atom.type, /^application\/atom\+xml/);
  assert.match(atom.text, /<feed xmlns="http:\/\/www.w3.org\/2005\/Atom" xml:lang="en">/);
  assert.match(atom.text, /<entry><title>Newest<\/title><link href="https:\/\/site.test\/blog\/newest"\/>/);
  // In French: its own address, links and language.
  const fr = await get('/fr/feed/posts.xml');
  assert.match(fr.text, /<language>fr<\/language>/);
  assert.match(fr.text, /<link>https:\/\/site.test\/fr\/blog\/newest<\/link>/);
  // Pages link to the feed in their own language.
  const page = await cms.renderPage('<html><head></head><body></body></html>', { url: '/fr/about' });
  assert.match(
    page.html,
    /<link rel="alternate" type="application\/rss\+xml" title="[^"]*" href="https:\/\/site.test\/fr\/feed\/posts.xml">/,
  );
  // Any other address ending in .xml is the site's own.
  assert.equal(await cms.handle(new Request(`${SITE}/feed/other.xml`)), null);
  assert.equal(await cms.feed('/feed/nope.xml'), null);
  assert.ok(old.id);
});

test('feed settings are checked', () => {
  const posts = (feed, seo = { url: '/b/{slug}' }) => ({ posts: { fields: { title: 'text' }, seo: seo ?? undefined, feed } });
  const make = (collections, seo = { siteUrl: SITE }) => createCMS({ seo: seo ?? undefined, collections });
  assert.throws(() => make(posts(true, null)), /needs seo.url/);
  assert.throws(() => make(posts(true), null), /Feeds need the seo option/);
  assert.throws(() => make(posts({ path: '/feed' })), /ending in .xml/);
  assert.throws(() => make(posts({ path: '/cms/feed.xml' })), /cannot be under/);
  assert.throws(() => make(posts({ limit: 1000 })), /1 to 100/);
});

test('past seo.sitemapSize addresses, /sitemap.xml is an index of sitemaps, one or more per collection', async (t) => {
  const { setup: base, ORIGIN } = await import('./helpers.js');
  const { cms, api } = await base(t, {
    seo: { siteUrl: ORIGIN, sitemapSize: 100 },
    collections: { posts: { fields: { title: 'text' }, seo: { url: '/blog/{slug}' } } },
  });
  const get = async (path) => {
    const res = await cms.handle(new Request(ORIGIN + path));
    return res && { status: res.status, text: await res.text() };
  };
  const add = async (n) => {
    for (let i = 0; i < n; i++) {
      const made = (await api('POST', '/collections/posts/items', { value: { title: `Post ${i}` } })).data;
      await api('POST', `/collections/posts/items/${made.id}/publish`, { rev: made.rev });
    }
  };
  const locs = (xml) => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1].replace(ORIGIN, ''));
  await add(99); // 99 posts and the home page: one sitemap
  assert.match((await get('/sitemap.xml')).text, /<urlset/);
  assert.equal(locs((await get('/sitemap.xml')).text).length, 100);
  assert.equal(await get('/sitemap-posts-1.xml'), null);

  await add(51); // 150 posts: the home page's sitemap and two of posts
  const index = (await get('/sitemap.xml')).text;
  assert.match(index, /<sitemapindex xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
  assert.deepEqual(locs(index), ['/sitemap-pages-1.xml', '/sitemap-posts-1.xml', '/sitemap-posts-2.xml']);
  assert.match(index, /<sitemap><loc>[^<]+sitemap-posts-1\.xml<\/loc><lastmod>\d{4}-\d\d-\d\d/);
  assert.deepEqual(locs((await get('/sitemap-pages-1.xml')).text), ['/']);
  const first = locs((await get('/sitemap-posts-1.xml')).text);
  const second = locs((await get('/sitemap-posts-2.xml')).text);
  assert.deepEqual([first.length, second.length, new Set([...first, ...second]).size], [100, 50, 150]);
  assert.equal(await get('/sitemap-posts-3.xml'), null);
  assert.equal(await get('/sitemap-other-1.xml'), null);
  assert.throws(() => createCMS({ seo: { siteUrl: ORIGIN, sitemapSize: 60000 } }), /sitemapSize/);
});

test('feeds, public JSON and pages Contentment serves answer 304 when the copy asked about is current', async (t) => {
  const { cms, post, call } = await setup(t, {
    pages: true,
    collections: { posts: { fields: { title: 'text' }, seo: { url: '/blog/{slug}' }, feed: true } },
  });
  await post({ title: 'First' });
  const get = (path, headers = {}) => cms.handle(new Request(`${SITE}${path}`, { headers }));
  for (const path of ['/feed/posts.xml', '/cms/api/public/posts', '/cms/api/content?keys=home.title']) {
    const first = await get(path);
    const etag = first.headers.get('etag');
    assert.ok(etag, `${path} has an ETag`);
    const again = await get(path, { 'if-none-match': `W/${etag}` });
    assert.equal(again.status, 304, path);
    assert.equal(await again.text(), '');
  }
  const feed = await get('/feed/posts.xml');
  assert.ok(feed.headers.get('last-modified'));
  // A change is seen at once, even though the feed is kept for a few seconds.
  await post({ title: 'Second' });
  const changed = await get('/feed/posts.xml', { 'if-none-match': feed.headers.get('etag') });
  assert.equal(changed.status, 200);
  assert.match(await changed.text(), /Second/);
  // A page made on the Pages screen.
  const made = (await call('/collections/site-pages/items', 'POST', { value: { title: 'About', path: '/about' } })).data;
  await call(`/collections/site-pages/items/${made.id}/publish`, 'POST', { rev: made.rev });
  const page = await get('/about');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  assert.equal((await get('/about', { 'if-none-match': page.headers.get('etag') })).status, 304);
});
