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
