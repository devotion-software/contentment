import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ORIGIN } from './helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';

const COLLECTIONS = {
  categories: {
    fields: { name: 'text', description: 'text' },
    seo: { url: '/category/{slug}' },
    archive: { of: 'posts', field: 'category', perPage: 2 },
  },
  tags: { fields: { name: 'text' }, seo: { url: '/tag/{slug}' }, archive: { of: 'posts', field: 'tags', serve: false } },
  posts: {
    fields: {
      title: 'text',
      category: { type: 'relation', collection: 'categories' },
      tags: { type: 'relation', collection: 'tags', many: true },
    },
    seo: { url: '/blog/{slug}' },
  },
};

async function site(t) {
  const ctx = await setup(t, { collections: COLLECTIONS, seo: { siteUrl: ORIGIN, siteName: 'Bakery' } });
  const publish = async (name, value) => {
    const made = (await ctx.api('POST', `/collections/${name}/items`, { value })).data;
    const pub = await ctx.api('POST', `/collections/${name}/items/${made.id}/publish`, { rev: made.rev });
    assert.equal(pub.status, 200, JSON.stringify(pub.data));
    return pub.data;
  };
  const page = async (path) => {
    const res = await ctx.cms.handle(new Request(`${ORIGIN}${path}`));
    return res ? { status: res.status, html: await res.text() } : null;
  };
  return { ...ctx, publish, page };
}

test('archive pages list a category’s posts a page at a time', async (t) => {
  const { cms, publish, page } = await site(t);
  const news = await publish('categories', { name: 'News', description: 'What is new <b>here</b>' });
  const recipes = await publish('categories', { name: 'Recipes' });
  const bread = await publish('tags', { name: 'Bread' });
  for (const title of ['One', 'Two', 'Three']) await publish('posts', { title, category: news.id, tags: [bread.id] });
  await publish('posts', { title: 'Scones', category: recipes.id });

  const first = await page('/category/news');
  assert.equal(first.status, 200);
  assert.match(first.html, /<title>News<\/title>/);
  assert.match(first.html, /<h1[^>]*>News<\/h1>/);
  assert.match(first.html, /What is new &lt;b&gt;here&lt;\/b&gt;/);
  assert.equal([...first.html.matchAll(/<li data-cms-of/g)].length, 2);
  assert.match(first.html, /href="\/blog\/three"/);
  assert.doesNotMatch(first.html, /Scones/);
  assert.match(first.html, /<a href="\/category\/news\?page=2" rel="next">Older<\/a>/);
  const second = await page('/category/news?page=2');
  assert.equal([...second.html.matchAll(/<li data-cms-of/g)].length, 1);
  assert.match(second.html, /<a href="\/category\/news" rel="prev">Newer<\/a>/);
  // Past the end, an unknown term, or a taxonomy served by the site itself: not Contentment's to answer.
  assert.equal(await page('/category/news?page=3'), null);
  assert.equal(await page('/category/nothing'), null);
  assert.equal(await page('/tag/bread'), null);

  // Frameworks: archive() and terms().
  const a = await cms.archive('/tag/bread', { page: 2 });
  assert.equal(a, null);
  const tagged = await cms.archive('/tag/bread');
  assert.deepEqual([tagged.total, tagged.pages, tagged.items.length, tagged.term.name], [3, 1, 3, 'Bread']);
  const terms = await cms.terms('categories');
  assert.deepEqual(
    terms.map((x) => [x.name, x.count, x.url]),
    [
      ['Recipes', 1, '/category/recipes'],
      ['News', 3, '/category/news'],
    ],
  );
  // Lists of terms carry their counts too, for a tag cloud.
  assert.equal((await cms.find('tags')).items[0].count, 3);
  // Archive pages are in the sitemap (from the collection's seo.url).
  assert.match(await cms.sitemap(), /\/category\/news</);
});

test('taxonomy options are checked', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const bad =
    (archive, extra = {}) =>
    () =>
      createCMS({
        storage: { type: 'file', dir },
        seo: { siteUrl: ORIGIN },
        collections: { ...COLLECTIONS, categories: { ...COLLECTIONS.categories, archive, ...extra } },
      });
  assert.throws(bad({ of: 'nope', field: 'category' }), /archive.of/);
  assert.throws(bad({ of: 'posts', field: 'title' }), /archive.field/);
  assert.throws(bad({ of: 'posts', field: 'tags' }), /archive.field/);
  assert.throws(bad({ of: 'posts', field: 'category', perPage: 0 }), /perPage/);
  assert.throws(bad({ of: 'posts', field: 'category', sort: 'nothing' }), /archive.sort/);
  assert.throws(bad({ of: 'posts', field: 'category' }, { seo: undefined }), /needs seo.url/);
  assert.throws(bad({ of: 'posts', field: 'category', template: '<main></main>' }), /data-cms-archive/);
});
