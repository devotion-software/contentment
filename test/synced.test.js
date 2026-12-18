import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { sectionsHtml } from '../src/sections.js';

const PAGE = (keys) =>
  `<!doctype html><html><head><title>T</title></head><body>${keys.map((k) => `<div data-cms="${k}" data-cms-type="sections"></div>`).join('')}</body></html>`;

test('a synced block is saved once and shown wherever it is placed, as published', async (t) => {
  const { cms, api, page } = await setup(t, { collections: { posts: { fields: { title: 'text', body: 'sections' } } } });
  const hours = [{ type: 'text', html: '<p>Open 8 till 4</p>' }];
  assert.equal(
    (await api('PUT', '/entries/home.body', { type: 'sections', value: [{ type: 'synced', block: 'Bad Name' }], rev: 0 })).status,
    400,
  );
  await page('block:hours', 'sections', hours);
  await page('home.body', 'sections', [
    { type: 'text', html: '<p>Welcome</p>' },
    { type: 'synced', block: 'hours' },
  ]);
  await page('about.body', 'sections', [
    { type: 'synced', block: 'hours' },
    { type: 'synced', block: 'missing' },
  ]);
  const post = (await api('POST', '/collections/posts/items', { value: { title: 'News', body: [{ type: 'synced', block: 'hours' }] } }))
    .data;

  const html = (await cms.renderPage(PAGE(['home.body', 'about.body']), { url: '/' })).html;
  assert.equal(html.match(/Open 8 till 4/g).length, 2);
  assert.match(html, /<div class="cms-block cms-synced" data-cms-synced="missing"><\/div>/);

  // Publishing the block changes every page at once.
  await page('block:hours', 'sections', [{ type: 'text', html: '<p>Closed on Sundays</p>' }]);
  assert.equal((await cms.renderPage(PAGE(['home.body', 'about.body']), { url: '/' })).html.match(/Closed on Sundays/g).length, 2);

  // Frameworks: the published blocks by name, for sectionsHtml.
  const synced = await cms.syncedBlocks();
  assert.match(sectionsHtml([{ type: 'synced', block: 'hours' }], { synced }), /Closed on Sundays/);
  assert.equal(sectionsHtml([{ type: 'synced', block: 'hours' }], { synced, inSynced: true }), '');

  // Where each block is used, for the dashboard.
  const list = (await api('GET', '/synced-blocks')).data;
  assert.deepEqual(
    list.map((b) => b.name),
    ['hours'],
  );
  assert.deepEqual(list[0].usedIn.map((w) => w.label).sort(), ['Posts: News', 'about.body', 'home.body']);
  assert.equal(list[0].usedIn.find((w) => w.kind === 'item').id, post.id);
});

test('content is spliced into a page as written, and an element without its own end tag is refused', async () => {
  const { fillInner } = await import('../src/render.js');
  const { parseDocument } = await import('htmlparser2');
  const { findAll } = await import('domutils');
  const at = (html) =>
    findAll(
      (n) => n.attribs && Object.hasOwn(n.attribs, 'data-x'),
      parseDocument(html, { withStartIndices: true, withEndIndices: true }).children,
    );
  // The rest of the page keeps its own spelling (unquoted attributes, odd spacing), which a second pass would rewrite.
  const page = `<html><body class=a  id=b><div data-x="1" title="a>b"></div><p>Keep &amp; this</p><section data-x="2"><p>old</p></section></body></html>`;
  const [one, two] = at(page);
  assert.equal(
    fillInner(page, [
      { node: one, inner: '<b>One</b>' },
      { node: two, inner: '<i>Two</i>', attr: 'data-cms-rendered=""' },
    ]),
    `<html><body class=a  id=b><div data-x="1" title="a>b"><b>One</b></div><p>Keep &amp; this</p><section data-x="2" data-cms-rendered=""><i>Two</i></section></body></html>`,
  );
  const [open] = at('<p data-x="1">no end tag<div></div>');
  assert.equal(fillInner('<p data-x="1">no end tag<div></div>', [{ node: open, inner: 'x' }]), null);
});
