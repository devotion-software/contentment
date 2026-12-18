import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setup, ORIGIN } from './helpers.js';
import { toNode } from '../src/index.js';
import { createStorage } from '../src/storage.js';
import { suggestFor } from '../src/core/notfound.js';

const COLLECTIONS = { posts: { fields: { title: 'text' }, seo: { url: '/blog/{slug}' } } };

test('the 404 log: addresses and counts only, suggestions, redirects take them off, and noise is left out', async (t) => {
  const { cms, api, storage } = await setup(t, {
    seo: { siteUrl: ORIGIN, pages: ['/', '/about-us', '/contact'] },
    collections: COLLECTIONS,
  });
  const made = (await api('POST', '/collections/posts/items', { value: { title: 'Hot cross buns' } })).data;
  await api('POST', `/collections/posts/items/${made.id}/publish`, { rev: made.rev });

  // A missing item page through renderPage, a framework's own 404s, and noise.
  const page = '<html><head><title>x</title></head><body></body></html>';
  assert.equal((await cms.renderPage(page, { url: '/blog/hot-cross-bun?utm_source=mail&email=a@b.test' })).status, 404);
  await cms.renderPage(page, { url: '/blog/hot-cross-bun' });
  cms.notFound('/news/hot-cross-buns/');
  cms.notFound('https://site.test/about');
  for (const noise of ['/wp-login.php', '/.env', '/cms/api/x', '/a b', '//evil.test', '/.well-known/x']) cms.notFound(noise);

  const got = (await api('GET', '/not-found')).data;
  assert.equal(got.enabled, true);
  assert.deepEqual(
    got.addresses.map((a) => [a.path, a.count]),
    [
      ['/blog/hot-cross-bun', 2],
      ['/about', 1],
      ['/news/hot-cross-buns', 1],
    ],
  );
  assert.equal(got.addresses[0].suggestions[0].path, '/blog/hot-cross-buns');
  assert.equal(got.addresses[1].suggestions[0].path, '/about-us');
  assert.equal(got.addresses[2].suggestions[0].path, '/blog/hot-cross-buns');
  // Nothing about who asked, or the query string.
  const store = createStorage(storage);
  t.after(() => store.close?.());
  const stored = (
    await Promise.all((await store.list('notfound/')).map(async (x) => Buffer.from((await store.get(x.key)).body).toString()))
  ).join();
  assert.match(stored, /"path":"\/about"/);
  assert.doesNotMatch(stored, /utm|email|a@b|ip/);

  // A redirect from the address takes it off the list; dismissing takes one off; clearing takes them all.
  await api('POST', '/redirects', { from: '/blog/hot-cross-bun', to: '/blog/hot-cross-buns' });
  const after = (await api('GET', '/not-found')).data.addresses;
  assert.deepEqual(
    after.map((a) => a.path),
    ['/about', '/news/hot-cross-buns'],
  );
  assert.equal((await api('DELETE', `/not-found/${after[0].id}`)).status, 200);
  assert.equal((await api('GET', '/not-found')).data.total, 1);
  assert.equal((await api('DELETE', '/not-found')).status, 200);
  assert.equal((await api('GET', '/not-found')).data.total, 0);
});

test("toNode notes the site's own 404 answers; the log can be turned off", async (t) => {
  const { cms, api } = await setup(t, {});
  const server = http.createServer((req, res) => {
    toNode(cms)(req, res, () => {
      res.statusCode = req.url === '/here' ? 200 : 404;
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const at = `http://localhost:${server.address().port}`;
  await fetch(`${at}/gone`);
  await fetch(`${at}/here`);
  await fetch(`${at}/gone`, { method: 'POST' });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(
    (await api('GET', '/not-found')).data.addresses.map((a) => [a.path, a.count]),
    [['/gone', 1]],
  );
  const off = await setup(t, { notFoundLog: false });
  off.cms.notFound('/gone');
  assert.deepEqual((await off.api('GET', '/not-found')).data, { enabled: false, max: 1000, keepDays: 90, addresses: [], total: 0 });
});

test('suggestions: the same last part in another folder, close spellings, nothing for unrelated addresses', () => {
  const known = ['/', '/about-us', '/blog/rye-bread', '/blog/sourdough', '/shop/flour'];
  assert.equal(suggestFor('/news/rye-bread', known)[0].path, '/blog/rye-bread');
  assert.equal(suggestFor('/blog/sourdouhg', known)[0].path, '/blog/sourdough');
  assert.deepEqual(suggestFor('/completely/unrelated-thing', known), []);
});
