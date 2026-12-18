import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { defineCollections } from '../src/collections.js';
import { scanHtml } from '../src/scan.js';

const words = (n, w = 'word') => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');

async function site(t, collections) {
  const ctx = await setup(t, { collections });
  const add = async (name, value) => {
    const made = (await ctx.api('POST', `/collections/${name}/items`, { value })).data;
    await ctx.api('POST', `/collections/${name}/items/${made.id}/publish`, { rev: made.rev });
    return made;
  };
  return { ...ctx, add };
}

test('excerpt and reading time come from the body, in find(), findBySlug() and the public API', async (t) => {
  const { cms, add } = await site(t, { posts: { fields: { title: 'text', body: 'rich', more: 'sections' } } });
  const made = await add('posts', {
    title: 'Long read',
    body: `<p>${words(300)}</p>`,
    more: [{ type: 'text', html: `<p>${words(140, 'more')}</p>` }],
  });
  const [item] = (await cms.find('posts')).items;
  assert.equal(item.readingTime, 2); // 440 words at 220 a minute
  assert.equal(item.excerpt, `${words(40)}…`);
  assert.equal((await cms.findBySlug('posts', made.slug)).excerpt, item.excerpt);

  const empty = await add('posts', { title: 'Nothing yet' });
  assert.deepEqual([(await cms.findBySlug('posts', empty.slug)).excerpt, (await cms.findBySlug('posts', empty.slug)).readingTime], ['', 0]);

  // Text, never HTML: what looks like markup in the body stays text.
  const tricky = await add('posts', { title: 'Tricky', body: '<p>Use &lt;b&gt; tags, then stop.</p>' });
  assert.equal((await cms.findBySlug('posts', tricky.slug)).excerpt, 'Use <b> tags, then stop.');
  const html = await cms.renderPage(
    `<html><head><title>x</title></head><body><article data-cms-item="posts" data-cms-slug="${tricky.slug}"><p data-field="excerpt"></p><span data-field="readingTime"></span></article></body></html>`,
    { url: '/' },
  );
  assert.match(
    html.html,
    /<p data-field="excerpt">Use (&lt;|&#60;)b(&gt;|&#62;) tags, then stop.<\/p><span data-field="readingTime">1<\/span>/,
  );
});

test("a summary field is the excerpt when filled in; fields of the item's own keep their names", async (t) => {
  const { cms, add } = await site(t, {
    posts: { fields: { title: 'text', summary: 'text', body: 'rich' }, derived: { excerptWords: 5, wordsPerMinute: 100 } },
    notes: { fields: { title: 'text', excerpt: 'rich', readingTime: 'number', body: 'rich' } },
    links: { fields: { title: 'text', url: 'text' } },
    plain: { fields: { title: 'text', body: 'rich' }, derived: false },
  });
  const a = await add('posts', { title: 'A', summary: 'Short and sweet', body: `<p>${words(250)}</p>` });
  const b = await add('posts', { title: 'B', body: `<p>${words(250)}</p>` });
  assert.equal((await cms.findBySlug('posts', a.slug)).excerpt, 'Short and sweet');
  assert.equal((await cms.findBySlug('posts', b.slug)).excerpt, `${words(5)}…`);
  assert.equal((await cms.findBySlug('posts', b.slug)).readingTime, 3);

  const own = await add('notes', { title: 'Own', excerpt: '<p>Mine</p>', readingTime: 9, body: `<p>${words(10)}</p>` });
  assert.deepEqual(((x) => [x.excerpt, x.readingTime])(await cms.findBySlug('notes', own.slug)), ['<p>Mine</p>', 9]);
  // An empty rich excerpt of the item's own is filled in as a paragraph of escaped text.
  const blank = await add('notes', { title: 'Blank', body: '<p>a &lt;b&gt; c</p>' });
  assert.match((await cms.findBySlug('notes', blank.slug)).excerpt, /^<p>a (&lt;|&#60;)b(&gt;|&#62;) c<\/p>$/);

  await add('links', { title: 'L', url: 'x' });
  await add('plain', { title: 'P', body: '<p>Hi</p>' });
  for (const name of ['links', 'plain']) {
    const [x] = (await cms.find(name)).items;
    assert.equal('excerpt' in x || 'readingTime' in x, false, name);
  }
});

test('derived options are checked, and scan knows the derived names', () => {
  assert.throws(() => defineCollections({ p: { fields: { body: 'rich' }, derived: { excerptWords: 1 } } }), /excerptWords/);
  assert.throws(() => defineCollections({ p: { fields: { body: 'rich' }, derived: { excerptField: 'nope' } } }), /excerptField/);
  assert.throws(() => defineCollections({ p: { fields: { title: 'text' }, derived: {} } }), /needs a rich or sections field/);
  const collections = defineCollections({ posts: { fields: { title: 'text', body: 'rich' } }, links: { fields: { title: 'text' } } });
  const scan = (name) =>
    scanHtml(
      [
        {
          file: 'a.html',
          html: `<ul data-cms-collection="${name}"><template><li data-field="excerpt"></li><li data-field="readingTime"></li></template></ul>`,
        },
      ],
      collections,
    );
  assert.equal(scan('posts').ok, true, JSON.stringify(scan('posts').problems));
  assert.equal(scan('links').ok, false);
});

test('derived values are worked out once per stored value', async () => {
  const { withDerived } = await import('../src/derived.js');
  const c = defineCollections({ posts: { fields: { title: 'text', body: 'rich' } } }).get('posts');
  const value = { title: 'T', body: `<p>${words(300)}</p>` };
  const first = withDerived(c, value);
  assert.ok(first.readingTime >= 1 && first.excerpt.startsWith('word0'));
  assert.equal(withDerived(c, value), first, 'the same value gives the same result, without working it out again');
  assert.notEqual(withDerived(c, { ...value }), first);
  assert.equal(value.excerpt, undefined, 'the stored value is left as it was');
});
