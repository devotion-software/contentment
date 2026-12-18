import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { createCMS } from '../src/index.js';
import { defineCollections } from '../src/collections.js';
import { setup } from './helpers.js';

const collections = {
  posts: {
    fields: {
      title: 'text',
      body: 'rich',
      price: 'number',
      day: 'date',
      photo: { type: 'image', translate: false },
      tagline: { type: 'number', translate: true },
    },
    seo: { url: '/blog/{slug}' },
  },
  prices: { fields: { amount: 'number' } },
};
const opts = { languages: ['en', 'fr', 'de'], collections };

/** Makes an item and publishes it in the default language. */
async function published(api, value) {
  const made = await api('POST', '/collections/posts/items', { value });
  const pub = await api('POST', `/collections/posts/items/${made.data.id}/publish`, { rev: made.data.rev });
  assert.equal(pub.status, 200, JSON.stringify(pub.data));
  return pub.data;
}
const tr = (id, lang) => `/collections/posts/items/${id}/translations/${lang}`;

test('fields say whether each language has its own value', () => {
  const c = defineCollections(collections).get('posts');
  const t = Object.fromEntries([...c.fields.values()].map((f) => [f.name, f.translate]));
  assert.deepEqual(t, { title: true, body: true, price: false, day: false, photo: false, tagline: true });
  const pages = defineCollections({
    p: { fields: { path: { type: 'text', path: true }, list: { type: 'list', fields: { n: 'number' } } } },
  });
  assert.equal(pages.get('p').fields.get('path').translate, false, 'a page address is shared');
  assert.equal(pages.get('p').fields.get('list').translate, false, 'a list of numbers is shared');
  assert.throws(() => defineCollections({ p: { fields: { a: { type: 'text', translate: 'yes' } } } }), TypeError);
  assert.throws(() => defineCollections({ p: { fields: { lang: 'text' } } }), TypeError, 'lang is reserved');
});

test('a translation is a draft until published, and fills in only what it translates', async (t) => {
  const { cms, api } = await setup(t, opts);
  const post = await published(api, { title: 'Fresh bread', body: '<p>Out of the oven.</p>', price: 3, day: '2026-01-02' });

  // Nothing translated: French shows the English item, at its English slug.
  assert.deepEqual(
    (await cms.find('posts', { lang: 'fr' })).items.map((i) => [i.title, i.slug, i.lang]),
    [['Fresh bread', 'fresh-bread', 'fr']],
  );

  const saved = await api('PUT', tr(post.id, 'fr'), { value: { title: 'Pain frais', body: '', price: 99 }, rev: 0 });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.slug, 'pain-frais', 'the translated title gives the slug');
  assert.deepEqual(saved.data.value, { title: 'Pain frais', body: '', tagline: null }, 'only translated fields are kept');
  assert.equal((await cms.find('posts', { lang: 'fr' })).items[0].title, 'Fresh bread', 'a draft is not public');
  assert.equal(await cms.findBySlug('posts', 'pain-frais', { lang: 'fr' }), null, 'nor is its slug');

  const pub = await api('POST', `${tr(post.id, 'fr')}/publish`, { rev: saved.data.rev });
  assert.equal(pub.status, 200, JSON.stringify(pub.data));
  const [fr] = (await cms.find('posts', { lang: 'fr' })).items;
  assert.deepEqual(
    [fr.title, fr.body, fr.price, fr.day, fr.slug, fr.lang],
    ['Pain frais', '<p>Out of the oven.</p>', 3, '2026-01-02', 'pain-frais', 'fr'],
    'empty translated fields and shared fields come from English',
  );
  assert.equal((await cms.find('posts')).items[0].title, 'Fresh bread', 'English is unchanged');
  assert.equal((await cms.find('posts', { lang: 'en' })).items[0].title, 'Fresh bread');
  assert.equal((await cms.find('posts', { lang: 'de' })).items[0].title, 'Fresh bread', 'German falls back');

  // Both slugs find it in French; in English only the English one does.
  assert.equal((await cms.findBySlug('posts', 'pain-frais', { lang: 'fr' })).title, 'Pain frais');
  assert.equal((await cms.findBySlug('posts', 'fresh-bread', { lang: 'fr' })).title, 'Pain frais');
  assert.equal(await cms.findBySlug('posts', 'pain-frais'), null);
  // The public API too.
  const res = await api('GET', '/public/posts?lang=fr');
  assert.equal(res.data.items[0].title, 'Pain frais');
  assert.equal((await api('GET', '/public/posts/pain-frais?lang=fr')).data.slug, 'pain-frais');
  assert.equal((await api('GET', '/public/posts?lang=xx')).status, 400);

  // Searching and sorting in French use the French text.
  assert.equal((await cms.find('posts', { lang: 'fr', search: 'pain' })).total, 1);
  assert.equal((await cms.find('posts', { lang: 'fr', search: 'fresh' })).total, 0);
  assert.equal((await cms.find('posts', { search: 'pain' })).total, 0);

  // Unpublishing the English item hides it in every language.
  await api('POST', `/collections/posts/items/${post.id}/unpublish`, { rev: post.rev });
  assert.equal((await cms.find('posts', { lang: 'fr' })).total, 0);
  assert.equal(await cms.findBySlug('posts', 'pain-frais', { lang: 'fr' }), null);
});

test('unpublishing a translation shows the default language again', async (t) => {
  const { cms, api } = await setup(t, opts);
  const post = await published(api, { title: 'Rye' });
  const saved = await api('PUT', tr(post.id, 'fr'), { value: { title: 'Seigle' }, rev: 0 });
  const pub = await api('POST', `${tr(post.id, 'fr')}/publish`, { rev: saved.data.rev });
  assert.equal((await cms.find('posts', { lang: 'fr' })).items[0].title, 'Seigle');
  const off = await api('POST', `${tr(post.id, 'fr')}/unpublish`, { rev: pub.data.rev });
  assert.equal(off.status, 200, JSON.stringify(off.data));
  const [item] = (await cms.find('posts', { lang: 'fr' })).items;
  assert.deepEqual([item.title, item.slug], ['Rye', 'rye']);
  assert.equal((await api('GET', tr(post.id, 'fr'))).data.value.title, 'Seigle', 'kept as a draft');
});

test('an address means one item in every language', async (t) => {
  const { cms, api } = await setup(t, opts);
  const bread = await published(api, { title: 'Bread' });
  await published(api, { title: 'Pain' });
  // "pain" is the other item's English slug, so the French one for Bread becomes "pain-2".
  const saved = await api('PUT', tr(bread.id, 'fr'), { value: { title: 'Pain' }, rev: 0 });
  assert.equal(saved.data.slug, 'pain-2');
  // And an English slug is not given out if a translation holds it.
  const made = await api('POST', '/collections/posts/items', { value: { title: 'Pain 2' } });
  assert.equal(made.data.slug, 'pain-2-2');
  await api('POST', `${tr(bread.id, 'fr')}/publish`, { rev: saved.data.rev });
  assert.equal((await cms.findBySlug('posts', 'pain', { lang: 'fr' })).title, 'Pain');
  assert.equal((await cms.findBySlug('posts', 'pain-2', { lang: 'fr' })).title, 'Pain');
  assert.equal((await cms.findBySlug('posts', 'pain-2', { lang: 'fr' })).id, bread.id);
});

test('translations follow the same rules as items', async (t) => {
  const { api, as } = await setup(t, opts);
  const post = await published(api, { title: 'Rye' });
  assert.equal((await api('GET', tr(post.id, 'xx'))).status, 404, 'unknown language');
  assert.equal((await api('GET', tr(post.id, 'en'))).status, 404, 'the default language is the item itself');
  assert.equal(
    (await api('PUT', '/collections/prices/items/abc/translations/fr', { value: {}, rev: 0 })).status,
    400,
    'nothing to translate',
  );
  assert.equal((await api('PUT', tr('0'.repeat(24), 'fr'), { value: { title: 'x' }, rev: 0 })).status, 404, 'no such item');

  const empty = await api('GET', tr(post.id, 'fr'));
  assert.deepEqual([empty.data.value, empty.data.status, empty.data.slug], [null, 'unpublished', null]);

  // Editors save drafts of translations; only publishers publish them.
  const editor = await as('editor');
  const draft = await editor('PUT', tr(post.id, 'fr'), { value: { title: 'Seigle' }, rev: 0 });
  assert.equal(draft.status, 200, JSON.stringify(draft.data));
  assert.equal((await editor('POST', `${tr(post.id, 'fr')}/publish`, { rev: draft.data.rev })).status, 403);
  // Another person does not see an unshared draft.
  assert.equal((await api('GET', tr(post.id, 'fr'))).data.value, null);
  assert.equal((await api('PUT', tr(post.id, 'fr'), { value: { title: 'Mine' }, rev: 0 })).status, 200);
});

test('scheduling a translation, and deleting the item with its translations', async (t) => {
  const got = [];
  const { cms, api, storage } = await setup(t, { ...opts, onPublish: (e) => got.push(e) });
  const post = await published(api, { title: 'Rye' });
  const saved = await api('PUT', tr(post.id, 'fr'), { value: { title: 'Seigle' }, rev: 0 });
  const at = Date.now() + 1500;
  const later = await api('POST', `${tr(post.id, 'fr')}/publish`, { rev: saved.data.rev, at });
  assert.equal(later.data.scheduled.length, 1);
  assert.equal((await cms.find('posts', { lang: 'fr' })).items[0].title, 'Rye');
  await new Promise((r) => setTimeout(r, at - Date.now() + 100));
  assert.equal((await cms.find('posts', { lang: 'fr' })).items[0].title, 'Seigle');
  assert.equal(await cms.sendDue(), 1);
  const event = got.find((e) => e.lang === 'fr');
  assert.deepEqual([event.event, event.slug, event.url, event.scheduled], ['published', 'seigle', '/fr/blog/seigle', true]);

  const gone = await api('DELETE', `/collections/posts/items/${post.id}`, {
    rev: (await api('GET', `/collections/posts/items/${post.id}`)).data.rev,
  });
  assert.equal(gone.status, 200, JSON.stringify(gone.data));
  // In the bin, its translations wait with it; emptied from the bin, they go too.
  assert.equal((await cms.find('posts', { lang: 'fr' })).items.length, 0);
  assert.equal((await api('DELETE', `/bin/items/posts/${post.id}`)).status, 200);
  const { createStorage } = await import('../src/storage.js');
  const store = createStorage(storage);
  assert.deepEqual(await store.list('translations/fr/posts/'), []);
  await store.close?.();
  // The slug is free again.
  const again = await published(api, { title: 'Other' });
  const reuse = await api('PUT', tr(again.id, 'fr'), { value: { title: 'Seigle' }, rev: 0 });
  assert.equal(reuse.data.slug, 'seigle');
});

test('a site without languages has no translations', async () => {
  const cms = createCMS({ storage: { type: 'file', dir: tmpdir() }, collections });
  await assert.rejects(cms.find('posts', { lang: 'fr' }), /Unknown language/);
  await cms.close();
});

test('each language has its own address for an item: pages, hreflang, sitemap and list links', async (t) => {
  const { cms, api } = await setup(t, { ...opts, seo: { siteUrl: 'https://example.com' } });
  const post = await published(api, { title: 'Fresh bread' });
  const saved = await api('PUT', tr(post.id, 'fr'), { value: { title: 'Pain frais' }, rev: 0 });
  await api('POST', `${tr(post.id, 'fr')}/publish`, { rev: saved.data.rev });

  const template =
    '<html lang="en"><head><title>Blog</title></head><body><article data-cms-item="posts"><h1 data-field="title">x</h1></article></body></html>';
  const fr = await cms.renderPage(template, { url: 'https://example.com/fr/blog/pain-frais' });
  assert.equal(fr.status, 200);
  assert.match(fr.html, /<h1 data-field="title">Pain frais<\/h1>/);
  assert.match(fr.html, /<link rel="canonical" href="https:\/\/example.com\/fr\/blog\/pain-frais">/);
  assert.match(fr.html, /hreflang="en" href="https:\/\/example.com\/blog\/fresh-bread"/);
  assert.match(fr.html, /hreflang="fr" href="https:\/\/example.com\/fr\/blog\/pain-frais"/);
  assert.match(fr.html, /hreflang="de" href="https:\/\/example.com\/de\/blog\/fresh-bread"/, 'German has no slug of its own');
  assert.match(fr.html, /hreflang="x-default" href="https:\/\/example.com\/blog\/fresh-bread"/);
  // The English slug in French finds it too, and says where its French address is.
  const old = await cms.renderPage(template, { url: 'https://example.com/fr/blog/fresh-bread' });
  assert.match(old.html, /<h1 data-field="title">Pain frais<\/h1>/);
  assert.match(old.html, /rel="canonical" href="https:\/\/example.com\/fr\/blog\/pain-frais"/);
  // The French slug is not an English address.
  assert.equal((await cms.renderPage(template, { url: 'https://example.com/blog/pain-frais' })).status, 404);

  const list =
    '<html lang="en"><body><ul data-cms-collection="posts"><template><li><a data-cms-href="/blog/{slug}" data-field="title"></a></li></template></ul><a data-cms-href="https://other.test/{slug}" data-cms-item="posts" data-cms-slug="fresh-bread">x</a></body></html>';
  const frList = (await cms.renderPage(list, { url: 'https://example.com/fr/' })).html;
  assert.match(frList, /href="\/fr\/blog\/pain-frais"[^>]*>Pain frais</);
  assert.match(frList, /href="https:\/\/other.test\/pain-frais"/, 'other sites keep their address');
  const enList = (await cms.renderPage(list, { url: 'https://example.com/' })).html;
  assert.match(enList, /href="\/blog\/fresh-bread"[^>]*>Fresh bread</);

  const map = await cms.sitemap();
  for (const loc of ['/blog/fresh-bread', '/fr/blog/pain-frais', '/de/blog/fresh-bread'])
    assert.ok(map.includes(`https://example.com${loc}<`), loc);
  assert.ok(!map.includes('/fr/blog/fresh-bread'));
});

test('translations are exported and imported, with their slugs', async (t) => {
  const a = await setup(t, opts);
  const post = await published(a.api, { title: 'Fresh bread' });
  const saved = await a.api('PUT', tr(post.id, 'fr'), { value: { title: 'Pain frais', body: '<p onclick="x()">Bon</p>' }, rev: 0 });
  await a.api('POST', `${tr(post.id, 'fr')}/publish`, { rev: saved.data.rev });
  const lines = [];
  for await (const l of a.cms.exportBundle()) lines.push(l);
  assert.ok(lines.some((l) => l.includes('"k":"translations/fr/posts/')));

  const b = await setup(t, opts);
  await b.cms.importBundle(async function* () {
    yield* lines;
  });
  const item = await b.cms.findBySlug('posts', 'pain-frais', { lang: 'fr' });
  assert.deepEqual([item?.title, item?.body], ['Pain frais', '<p>Bon</p>']);

  // A file with a language the site does not have is refused.
  const c = await setup(t, { languages: ['en', 'de'], collections });
  await assert.rejects(
    c.cms.importBundle(async function* () {
      yield* lines;
    }),
    /unknown language "fr"/,
  );
});

test('on a database, each language has its own rows in the search index', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  const file = join(dir, 'cms.db');
  t.after(() => rmSync(dir, { recursive: true }));
  const { cms, api } = await setup(t, { ...opts, storage: { type: 'sqlite', file } });
  const post = await published(api, { title: 'Fresh bread', price: 3 });
  await published(api, { title: 'Rye', price: 5 });
  const saved = await api('PUT', tr(post.id, 'fr'), { value: { title: 'Pain frais' }, rev: 0 });
  await api('POST', `${tr(post.id, 'fr')}/publish`, { rev: saved.data.rev });

  const db = new DatabaseSync(file);
  t.after(() => db.close());
  const rows = (prefix) =>
    db
      .prepare(`SELECT k, q FROM contentment_items WHERE k LIKE ? ORDER BY q`)
      .all(`${prefix}%`)
      .map((r) => String(r.q));
  assert.deepEqual(rows('translations/fr/posts/'), ['pain frais\n', 'rye\n'], 'every item, as it reads in French');
  assert.deepEqual(rows('translations/de/posts/'), ['fresh bread\n', 'rye\n']);
  assert.deepEqual(rows('items/posts/'), ['fresh bread\n', 'rye\n']);

  // Searches, filters and sorting in French come from those rows. (The first query checks the index is up to date.)
  await cms.find('posts', { lang: 'fr' });
  db.prepare(`UPDATE contentment_items SET q = 'only in the index' WHERE k LIKE 'translations/fr/posts/%' AND q LIKE 'rye%'`).run();
  assert.deepEqual(
    (await cms.find('posts', { lang: 'fr', search: 'only in the index' })).items.map((i) => i.title),
    ['Rye'],
  );
  assert.deepEqual(
    (await cms.find('posts', { lang: 'fr', sort: 'title' })).items.map((i) => i.title),
    ['Pain frais', 'Rye'],
  );
  assert.deepEqual(
    (await cms.find('posts', { lang: 'fr', where: { price: 3 } })).items.map((i) => i.title),
    ['Pain frais'],
  );
  assert.equal((await cms.find('posts', { search: 'only in the index' })).total, 0, 'English has its own rows');

  // Deleting the item takes its rows in every language.
  const rev = (await api('GET', `/collections/posts/items/${post.id}`)).data.rev;
  await api('DELETE', `/collections/posts/items/${post.id}`, { rev });
  assert.equal(rows('translations/').length, 2);
});

test('the dashboard learns the languages, and lists say how far each translation has got', async (t) => {
  const { api } = await setup(t, opts);
  assert.deepEqual((await api('GET', '/me')).data.languages, { default: 'en', all: ['en', 'fr', 'de'] });
  const post = await published(api, { title: 'Rye' });
  const saved = await api('PUT', tr(post.id, 'fr'), { value: { title: 'Seigle' }, rev: 0 });
  let list = await api('GET', '/collections/posts/items');
  assert.deepEqual(list.data.items[0].translations, { fr: 'unpublished', de: null });
  await api('POST', `${tr(post.id, 'fr')}/publish`, { rev: saved.data.rev });
  list = await api('GET', '/collections/posts/items?search=rye');
  assert.deepEqual(list.data.items[0].translations, { fr: 'published', de: null });
  assert.equal((await api('GET', '/collections/prices/items')).data.items.length, 0);
});

test('a site without languages tells the dashboard so', async (t) => {
  const { api } = await setup(t, { collections });
  assert.equal((await api('GET', '/me')).data.languages, null);
  const made = await api('POST', '/collections/posts/items', { value: { title: 'Rye' } });
  assert.equal((await api('GET', '/collections/posts/items')).data.items[0].translations, undefined);
  assert.equal((await api('GET', tr(made.data.id, 'fr'))).status, 404);
});
