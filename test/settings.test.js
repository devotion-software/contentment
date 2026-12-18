import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ORIGIN } from './helpers.js';

const get = async (cms, path) => {
  const res = await cms.handle(new Request(ORIGIN + path));
  return res && { status: res.status, headers: res.headers, text: await res.text() };
};

test('site settings: admins only, checked, and nothing changes until something is saved', async (t) => {
  const { cms, api, as } = await setup(t, { seo: { siteUrl: 'https://site.test', siteName: 'From code' } }, 'admin');
  // Nothing saved: the site's own robots.txt and favicon answer.
  assert.equal(await get(cms, '/robots.txt'), null);
  assert.equal(await get(cms, '/favicon.ico'), null);

  const first = await api('GET', '/settings');
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.settings, {});
  assert.equal(first.data.inEffect.name, 'From code');
  assert.equal(first.data.code.siteUrl, 'https://site.test');
  assert.equal(first.data.code.signIn, 'site');
  // What the code shows holds no secrets.
  assert.doesNotMatch(JSON.stringify(first.data.code), /secret|accessKey|token|hash/i);

  for (const role of ['editor', 'publisher']) {
    const call = await as(role);
    assert.equal((await call('GET', '/settings')).status, 403);
    assert.equal((await call('PUT', '/settings', { name: 'Mine' })).status, 403);
  }

  for (const bad of [
    { name: 'x'.repeat(81) },
    { name: 'two\nlines' },
    { color: 'red' },
    { logo: 'javascript:alert(1)' },
    { favicon: 'https://elsewhere.test/icon.png' },
    { favicon: '/cms/media/../../etc/passwd' },
    { robots: 'User-agent: *\u0000' },
    { robots: 'x'.repeat(5001) },
    { searchEngines: 'maybe' },
  ])
    assert.equal((await api('PUT', '/settings', bad)).status, 400, JSON.stringify(bad));

  const saved = await api('PUT', '/settings', {
    name: 'Hollow Rescue',
    message: 'Welcome back',
    color: '#AA3300',
    favicon: '/cms/media/abc123.png?v=2',
    robots: 'User-agent: *\r\nDisallow: /private/',
    unknown: 'dropped',
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.settings.color, '#aa3300');
  assert.equal(saved.data.settings.unknown, undefined);
  assert.equal(saved.data.settings.by, 'p@x.test');

  // The dashboard's brand follows.
  const me = await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`))).json();
  assert.deepEqual(me.brand, { name: 'Hollow Rescue', message: 'Welcome back', color: '#aa3300' });

  // robots.txt, with the sitemap added; the favicon address sends browsers to the library's picture.
  const robots = await get(cms, '/robots.txt');
  assert.equal(robots.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(robots.text, 'User-agent: *\nDisallow: /private/\n\nSitemap: https://site.test/sitemap.xml\n');
  const icon = await get(cms, '/favicon.ico');
  assert.equal(icon.status, 302);
  assert.equal(icon.headers.get('location'), '/cms/media/abc123.png?v=2');

  // Pages: the site name and favicon in the head, replacing the page's own icon.
  const { html } = await cms.renderPage('<html><head><link rel="icon" href="/old.png"></head><body></body></html>', { url: '/' });
  assert.match(html, /<link rel="icon" href="\/cms\/media\/abc123.png\?v=2">/);
  assert.doesNotMatch(html, /old\.png/);
  assert.match(html, /<title>Hollow Rescue<\/title>/);
  assert.match(html, /og:site_name" content="Hollow Rescue"/);
  assert.doesNotMatch(html, /noindex/);

  // Fields left out keep their value; empty ones go back to the code's.
  await api('PUT', '/settings', { name: '' });
  const after = (await api('GET', '/settings')).data;
  assert.equal(after.inEffect.name, 'From code');
  assert.equal(after.settings.color, '#aa3300');
});

test('hiding the site from search engines', async (t) => {
  const { cms, api } = await setup(t, { seo: { siteUrl: 'https://site.test' } }, 'admin');
  await api('PUT', '/settings', { searchEngines: 'block', robots: 'User-agent: *\nAllow: /' });
  const robots = await get(cms, '/robots.txt');
  assert.equal(robots.text, 'User-agent: *\nDisallow: /\n');
  const { html } = await cms.renderPage('<html><head><title>Hi</title></head><body></body></html>', { url: '/about' });
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.equal((await cms.metadata('/about')).noindex, true);
});

test('settings travel in a backup and are checked again on the way in', async (t) => {
  const { cms, api } = await setup(t, {}, 'admin');
  await api('PUT', '/settings', { name: 'Backed up', color: '#123456' });
  const lines = [];
  for await (const l of cms.exportBundle()) lines.push(l);
  const row = lines.map((l) => JSON.parse(l)).find((o) => o.k === 'settings/site.json');
  assert.equal(row.json.name, 'Backed up');

  const { cms: other } = await setup(t, {}, 'admin');
  const tampered = lines.map((l) => {
    const o = JSON.parse(l);
    return o.k === 'settings/site.json' ? JSON.stringify({ ...o, json: { ...o.json, logo: 'javascript:alert(1)' } }) : l;
  });
  // The checksum catches the edit first; a crafted file with a fresh checksum would still be refused by the check.
  await assert.rejects(other.importBundle(() => tampered));
  await other.importBundle(() => lines);
  const me = await (await other.handle(new Request(`${ORIGIN}/cms/api/me`))).json();
  assert.equal(me.brand.name, 'Backed up');
});

// Signed in on the CMS's own addresses (the dashboard), a visitor everywhere else.
const adminOnCms = (req) => (new URL(req.url).pathname.startsWith('/cms/') ? { id: 1, email: 'a@x.test', role: 'admin' } : null);

test('maintenance and coming-soon mode: visitors get a 503 page, signed-in people and files get through', async (t) => {
  const { cms, api } = await setup(t, { seo: { siteUrl: 'https://site.test', siteName: 'Bakery' } }, adminOnCms);
  assert.equal(await get(cms, '/about'), null); // open: the site answers
  for (const bad of [{ mode: 'closed' }, { mode: 'soon', message: 'x'.repeat(1001) }, { mode: 'soon', title: 'a\nb' }, 'soon'])
    assert.equal((await api('PUT', '/settings', { maintenance: bad })).status, 400, JSON.stringify(bad));
  await api('PUT', '/settings', { maintenance: { mode: 'maintenance', title: 'Mixing <dough>', message: 'Back at 9.\nPromise.' } });

  const page = await get(cms, '/about');
  assert.equal(page.status, 503);
  assert.equal(page.headers.get('retry-after'), '3600');
  assert.equal(page.headers.get('x-robots-tag'), 'noindex');
  assert.match(page.text, /<title>Mixing (&lt;|&#60;)dough(&gt;|&#62;) · Bakery<\/title>/);
  assert.match(page.text, /<h1>Mixing (&lt;|&#60;)dough(&gt;|&#62;)<\/h1><p>Back at 9.\nPromise.<\/p>/);
  assert.equal((await get(cms, '/')).status, 503);
  assert.equal((await get(cms, '/blog/post.html')).status, 503);
  // Files, the CMS itself and other methods are untouched; signed-in people see the site.
  assert.equal(await get(cms, '/style.css'), null);
  assert.equal(await get(cms, '/photo.jpg'), null);
  assert.equal((await cms.handle(new Request(ORIGIN + '/cms/api/me'))).status, 200);
  assert.equal(await cms.handle(new Request(ORIGIN + '/contact', { method: 'POST', body: 'x' })), null);
  const signedIn = new Request(ORIGIN + '/about', {
    headers: { 'x-test-user': JSON.stringify({ id: 'e', email: 'e@x.test', role: 'editor' }) },
  });
  assert.equal(await cms.handle(signedIn), null);
  assert.equal(await cms.maintenanceResponse(signedIn), null);
  assert.equal((await cms.maintenanceResponse(new Request(ORIGIN + '/about'))).status, 503);

  // Coming soon: its own words, no retry time; off again opens the site.
  await api('PUT', '/settings', { maintenance: { mode: 'soon' } });
  const soon = await get(cms, '/about');
  assert.equal(soon.headers.get('retry-after'), null);
  assert.match(soon.text, /<h1>Coming soon<\/h1>/);
  await api('PUT', '/settings', { maintenance: { mode: 'off' } });
  assert.equal(await get(cms, '/about'), null);
});

test("maintenance.template: the site's own page, with the words put in its data-cms-maintenance element", async (t) => {
  const template =
    '<!doctype html><html><head><title>x</title></head><body><header>Logo</header><div data-cms-maintenance></div></body></html>';
  const { cms, api } = await setup(t, { maintenance: { template } }, adminOnCms);
  await api('PUT', '/settings', { maintenance: { mode: 'soon', title: 'Opening in May' } });
  const page = await get(cms, '/');
  assert.match(page.text, /<header>Logo<\/header><div data-cms-maintenance><h1>Opening in May<\/h1>/);
  await assert.rejects(setup(t, { maintenance: { template: '<p>no slot</p>' } }), /data-cms-maintenance/);
  await assert.rejects(setup(t, { maintenance: true }), /maintenance must be/);
});
