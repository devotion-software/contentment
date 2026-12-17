// Focal points: the part of a picture kept in view when the page crops it to fit (object-fit: cover).
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { sectionsHtml, focusCss } from '../src/index.js';

const collections = { posts: { fields: { title: { type: 'text', required: true }, photo: 'image', body: 'sections' } } };
const src = '/cms/media/abc.png';

test('focal points are checked, kept with the picture and drawn as object-position', async (t) => {
  const { api, cms, page } = await setup(t, { collections });
  assert.equal(focusCss({ x: 80, y: 26.7 }), 'object-position: 80% 26.7%');
  for (const bad of [undefined, null, {}, { x: 101, y: 5 }, { x: -1, y: 5 }, { x: '50', y: 5 }, { x: NaN, y: 1 }, { x: 5 }]) {
    assert.equal(focusCss(bad), '', JSON.stringify(bad));
  }

  // Page pictures: kept when valid, dropped when not (the rest of the value still saves).
  await page('home.photo', 'image', { src, alt: 'Sun', focus: { x: 80.04, y: 20 } });
  assert.deepEqual((await cms.getContent())['home.photo'].value, { src, alt: 'Sun', focus: { x: 80, y: 20 } });
  const saved = await api('PUT', '/entries/home.other', { type: 'image', value: { src, alt: '', focus: { x: 'a', y: 2 } }, rev: 0 });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.value.focus, undefined);
  const html = (
    await cms.renderPage(
      '<html><body><img data-cms="home.photo" src="x.png" style="width: 100%; object-position: top" alt=""></body></html>',
      {
        url: '/',
      },
    )
  ).html;
  assert.match(html, /style="width: 100%; object-position: 80% 20%"/, 'over the template’s own object-position, other styles kept');

  // Items: the image field and section pictures.
  const made = await api('POST', '/collections/posts/items', {
    value: {
      title: 'Sun',
      photo: { src, alt: '', focus: { x: 10, y: 90 } },
      body: [{ type: 'image', src, alt: 'Sun', caption: '', focus: { x: 30, y: 40 } }],
    },
  });
  await api('POST', `/collections/posts/items/${made.data.id}/publish`, { rev: made.data.rev });
  const item = await cms.findBySlug('posts', 'sun');
  assert.deepEqual(
    [item.photo.focus, item.body[0].focus],
    [
      { x: 10, y: 90 },
      { x: 30, y: 40 },
    ],
  );
  const list = (
    await cms.renderPage(
      '<html><body><ul data-cms-collection="posts"><template><li><img data-field="photo" alt=""></li></template></ul></body></html>',
      { url: '/' },
    )
  ).html;
  assert.match(list, /<img data-field="photo"[^>]* src="\/cms\/media\/abc.png"[^>]* style="object-position: 10% 90%">/);
  assert.match(sectionsHtml(item.body), /<img src="\/cms\/media\/abc.png" alt="Sun" style="object-position: 30% 40%" loading="lazy">/);
  assert.doesNotMatch(sectionsHtml([{ type: 'image', src, alt: '', caption: '', focus: { x: '1;color:red', y: 1 } }]), /style/);
});
