import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ORIGIN } from './helpers.js';

const COLLECTIONS = {
  posts: { fields: { title: 'text', body: 'rich' }, seo: { url: '/blog/{slug}' } },
  notes: { fields: { title: 'text' } }, // no address: never searched
};

async function site(t, search = true, extra = {}) {
  const ctx = await setup(t, { collections: COLLECTIONS, seo: { siteUrl: ORIGIN }, search, ...extra });
  const publish = async (name, value) => {
    const made = (await ctx.api('POST', `/collections/${name}/items`, { value })).data;
    const pub = await ctx.api('POST', `/collections/${name}/items/${made.id}/publish`, { rev: made.rev });
    assert.equal(pub.status, 200, JSON.stringify(pub.data));
    return pub.data;
  };
  const get = async (path, ip = '203.0.113.9') => ctx.cms.handle(new Request(`${ORIGIN}${path}`), { ip });
  return { ...ctx, publish, get };
}

test('visitors find published posts and pages by every word, best first', async (t) => {
  const { cms, api, publish } = await site(t);
  await publish('posts', { title: 'Rye bread', body: '<p>A dark loaf with caraway.</p>' });
  await publish('posts', { title: 'Scones', body: '<p>Not bread at all, but <b>rye</b> flour works.</p>' });
  await publish('site-pages', { title: 'About us', path: '/about', body: [{ type: 'text', html: '<p>We bake rye bread daily.</p>' }] });
  await publish('notes', { title: 'Rye bread secret' });
  // A draft is never found.
  await api('POST', '/collections/posts/items', { value: { title: 'Rye bread draft' } });

  const found = await cms.searchSite('rye BREAD');
  assert.deepEqual(
    found.results.map((r) => [r.title, r.url]),
    [
      ['Rye bread', '/blog/rye-bread'],
      ['About us', '/about'],
      ['Scones', '/blog/scones'],
    ],
  );
  assert.match(found.results[1].snippet, /We bake rye bread daily/);
  assert.equal((await cms.searchSite('caraway')).total, 1);
  assert.equal((await cms.searchSite('   ')).total, 0);
});

test('the search page: escaped, paged, not indexed, and limited per visitor', async (t) => {
  const { publish, get } = await site(t, { perPage: 1 });
  await publish('posts', { title: 'Bread <one>', body: '<p>bread</p>' });
  await publish('posts', { title: 'Bread two', body: '<p>bread</p>' });
  const res = await get('/search?q=bread%20%3Cscript%3E');
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /0 results for “bread (&lt;|&#60;)script(&gt;|&#62;)”/);
  assert.doesNotMatch(html, /<script>/);
  const page = await (await get('/search?q=bread')).text();
  assert.match(page, /<title>Search: bread<\/title>/);
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.match(page, /Bread (&lt;|&#60;)one(&gt;|&#62;)|Bread two/);
  assert.match(page, /<a href="\/search\?q=bread&amp;page=2" rel="next">Next<\/a>/);
  // The API for pages that search with the page script.
  const api = await (await get('/cms/api/site-search?q=bread&page=2')).json();
  assert.deepEqual([api.total, api.page, api.results.length, api.path], [2, 2, 1, '/search']);
  // 30 searches a minute from one address.
  let last;
  for (let i = 0; i < 31; i++) last = await get('/cms/api/site-search?q=bread', '198.51.100.7');
  assert.equal(last.status, 429);
});

test('search is off unless asked for, and its options are checked', async (t) => {
  const { get } = await site(t, false);
  assert.equal((await get('/cms/api/site-search?q=x')).status, 404);
  assert.equal(await get('/search?q=x'), null);
  await assert.rejects(site(t, { collections: ['notes'] }), /has no seo.url/);
  await assert.rejects(site(t, { path: 'search' }), /plain address/);
});

test('the index is built again only when something in it changed, or a scheduled version comes due', async (t) => {
  const { cms, api, publish } = await site(t);
  const first = await publish('posts', { title: 'Rye bread', body: '<p>A dark loaf.</p>' });
  assert.equal((await cms.searchSite('loaf')).total, 1);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(1100);
  // Nothing changed: the same results without building again.
  assert.equal((await cms.searchSite('loaf')).total, 1);
  // A change shows once the short re-read window has passed.
  const edited = (
    await api('PUT', `/collections/posts/items/${first.id}`, { value: { title: 'Rye bread', body: '<p>A pale bun.</p>' }, rev: first.rev })
  ).data;
  await api('POST', `/collections/posts/items/${first.id}/publish`, { rev: edited.rev });
  // A version scheduled to appear shortly.
  const later = (await api('POST', '/collections/posts/items', { value: { title: 'Seeded', body: '<p>Sunflower seeds.</p>' } })).data;
  await api('POST', `/collections/posts/items/${later.id}/publish`, { rev: later.rev, at: Date.now() + 1500 });
  await wait(1100);
  assert.equal((await cms.searchSite('loaf')).total, 0);
  assert.equal((await cms.searchSite('bun')).total, 1);
  assert.equal((await cms.searchSite('sunflower')).total, 0, 'not yet');
  await wait(1600);
  assert.equal((await cms.searchSite('sunflower')).total, 1, 'once its time has come');
});
