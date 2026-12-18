import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ORIGIN } from './helpers.js';
import { defineBreakpoints, splitKey, sizesCss } from '../src/sizes.js';
import { resolveLanguage } from '../src/seo.js';

const PAGE =
  '<!doctype html><html><head><title>T</title></head><body><h1 data-cms="home.title">Fallback</h1>' +
  '<img data-cms="home.photo" src="/a.jpg" alt=""><a data-cms="home.cta" href="/x">Go</a></body></html>';

test('breakpoints: defaults, checks, and the rules each page gets', async (t) => {
  assert.deepEqual(defineBreakpoints(), { phone: 640, tablet: 1024 });
  assert.deepEqual(defineBreakpoints({ phone: 600 }), { phone: 600, tablet: 1024 });
  for (const bad of [{ phone: 1200 }, { phone: 'x' }, { tablet: 100 }, { desktop: 2000 }]) assert.throws(() => defineBreakpoints(bad));
  assert.match(sizesCss({ phone: 600, tablet: 900 }), /@media \(max-width: 599.98px\)\{\.cms-size:not\(\.cms-on-phone\)/);
  assert.deepEqual(splitKey('a.b@fr@phone'), { base: 'a.b', lang: 'fr', size: 'phone' });
  assert.deepEqual(splitKey('a.b@tablet'), { base: 'a.b', lang: null, size: 'tablet' });

  const { cms } = await setup(t, { breakpoints: { phone: 700, tablet: 1100 } });
  assert.deepEqual(cms.breakpoints, { phone: 700, tablet: 1100 });
  const script = await (await cms.handle(new Request(`${ORIGIN}/cms/client/config.js`))).text();
  assert.match(script, /const BREAKPOINTS = \{"phone":700,"tablet":1100\};/);
  assert.match((await cms.renderPage(PAGE)).html, /<style data-contentment-sizes>[\s\S]*max-width: 699.98px/);
});

test('phone and tablet versions of page content: saved, drawn on the server, removed', async (t) => {
  const { cms, page, api, as } = await setup(t);
  await page('home.title', 'text', 'Everything you need to know about rescue dogs');
  await page('home.title@phone', 'text', 'Rescue dogs');
  await page('home.photo@phone', 'image', { src: '/cms/media/tall.jpg', alt: 'A dog' });
  await page('home.cta', 'link', { href: '/adopt', text: 'Meet the animals waiting for a home' });
  await page('home.cta@tablet', 'link', { href: '/adopt', text: 'Meet them' });

  // The same kind as the desktop version; SEO is the same everywhere.
  assert.equal((await api('PUT', '/entries/home.title@tablet', { type: 'image', value: { src: '/x.jpg', alt: '' }, rev: 0 })).status, 400);
  assert.equal((await api('PUT', '/entries/seo:about@phone', { type: 'seo', value: {}, rev: 0 })).status, 400);
  assert.equal((await api('PUT', '/entries/home.title@watch', { type: 'text', value: 'x', rev: 0 })).status, 400);

  const { html } = await cms.renderPage(PAGE, { url: '/' });
  assert.match(
    html,
    /<h1 data-cms="home.title" data-cms-rendered><span class="cms-size cms-on-desktop cms-on-tablet">Everything you need to know about rescue dogs<\/span><span class="cms-size cms-on-phone">Rescue dogs<\/span><\/h1>/,
  );
  assert.match(
    html,
    /<picture data-cms-picture><source media="\(max-width: 639.98px\)" srcset="\/cms\/media\/tall.jpg[^"]*"( sizes="100vw")?><img data-cms="home.photo" src="\/a.jpg" alt data-cms-rendered><\/picture>/,
  );
  assert.match(
    html,
    /<a data-cms="home.cta" href="\/adopt" data-cms-rendered><span class="cms-size cms-on-desktop cms-on-phone">Meet the animals waiting for a home<\/span><span class="cms-size cms-on-tablet">Meet them<\/span><\/a>/,
  );
  // Published versions come to the page script like any other key.
  const content = await (
    await cms.handle(new Request(`${ORIGIN}/cms/api/content?keys=home.title,home.title@phone,home.title@tablet`))
  ).json();
  assert.deepEqual(Object.keys(content).sort(), ['home.title', 'home.title@phone']);

  // Taking a version away is for publishers (it changes the live site); only size versions can be removed this way.
  const editor = await as('editor');
  assert.equal((await editor('DELETE', '/entries/home.title@phone')).status, 403);
  assert.equal((await api('DELETE', '/entries/home.title')).status, 400);
  assert.equal((await api('DELETE', '/entries/home.title@phone')).status, 200);
  assert.equal((await api('DELETE', '/entries/home.title@phone')).status, 404);
  const after = (await cms.renderPage(PAGE, { url: '/' })).html;
  assert.match(after, /<h1 data-cms="home.title" data-cms-rendered>Everything you need to know about rescue dogs<\/h1>/);
});

test('a size version without a desktop one keeps the page’s own HTML for desktop', async (t) => {
  const { cms, page } = await setup(t);
  await page('home.title@phone', 'text', 'Short');
  const { html } = await cms.renderPage(PAGE, { url: '/' });
  assert.match(
    html,
    /<span class="cms-size cms-on-desktop cms-on-tablet">Fallback<\/span><span class="cms-size cms-on-phone">Short<\/span>/,
  );
});

test('languages: each language has its own size versions, and a translation drops the default one’s', () => {
  const languages = { default: 'en', all: ['en', 'fr'], others: ['fr'] };
  const content = { a: 1, 'a@phone': 2, 'a@fr': 3, b: 4, 'b@phone': 5, c: 6, 'c@fr': 7, 'c@fr@phone': 8 };
  const fr = resolveLanguage(languages, content, 'fr');
  assert.equal(fr.a, 3);
  assert.equal(fr['a@phone'], undefined); // English phone text never shows on the French page
  assert.equal(fr['b@phone'], 5); // not translated: the English page's phone version stands
  assert.equal(fr.c, 7);
  assert.equal(fr['c@phone'], 8);
});

test('section blocks shown on some screen sizes only', async (t) => {
  const { api } = await setup(t);
  const save = (value) => api('PUT', '/entries/about.more', { type: 'sections', value, rev: 0 });
  assert.equal((await save([{ type: 'divider', show: [] }])).status, 400);
  assert.equal((await save([{ type: 'divider', show: ['watch'] }])).status, 400);
  const ok = await save([
    { type: 'quote', text: 'Hi', cite: '', show: ['desktop', 'phone', 'phone'] },
    { type: 'divider', show: ['phone', 'tablet', 'desktop'] },
  ]);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.deepEqual(ok.data.value[0].show, ['phone', 'desktop']);
  assert.equal(ok.data.value[1].show, undefined); // every size: nothing to say
  const { sectionsHtml } = await import('../src/sections.js');
  assert.equal(
    sectionsHtml(ok.data.value),
    '<blockquote class="cms-show cms-on-phone cms-on-desktop cms-block cms-quote"><p>Hi</p></blockquote>\n<hr class="cms-block cms-divider">',
  );
});
