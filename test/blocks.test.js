import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ORIGIN } from './helpers.js';
import { sectionsHtml } from '../src/sections.js';
import { cleanValue } from '../src/security.js';
import { embedFor } from '../src/embeds.js';

const clean = (b) => cleanValue('sections', [b])[0];

test('embeds: only allow-listed providers, turned into their own players', () => {
  const cases = {
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10': 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ': 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    'https://www.youtube.com/shorts/abcDEF12345': 'https://www.youtube-nocookie.com/embed/abcDEF12345',
    'https://vimeo.com/76979871': 'https://player.vimeo.com/video/76979871',
    'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=x': 'https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M',
    'https://soundcloud.com/artist/track-name': 'https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fartist%2Ftrack-name',
    'https://www.loom.com/share/0123456789abcdef0123456789abcdef': 'https://www.loom.com/embed/0123456789abcdef0123456789abcdef',
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(embedFor(from)?.src, to, from);
  for (const bad of [
    'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://evil.test/watch?v=x',
    'https://www.youtube.com.evil.test/watch?v=x',
    'javascript:alert(1)',
    'https://www.google.com/search?q=x',
    'https://user:pw@vimeo.com/1',
  ])
    assert.equal(embedFor(bad), null, bad);
  assert.throws(() => clean({ type: 'embed', url: 'https://evil.test/x' }), /Embeds come from/);
  const html = sectionsHtml([clean({ type: 'embed', url: 'https://youtu.be/dQw4w9WgXcQ', title: 'A "song"' })]);
  assert.match(html, /<iframe src="https:\/\/www.youtube-nocookie.com\/embed\/dQw4w9WgXcQ" title="A &#34;song&#34;"/);
  assert.match(html, /sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"/);
});

test('galleries, tables, questions and files: cleaned, then drawn with every value escaped', () => {
  const gallery = clean({
    type: 'gallery',
    layout: 'slider',
    images: [
      { src: '/a.jpg', alt: 'A <dog>', caption: 'x' },
      { src: 'javascript:alert(1)', alt: '' },
    ].slice(0, 1),
  });
  assert.equal(gallery.columns, 3);
  assert.match(
    sectionsHtml([gallery]),
    /cms-gallery-slider" role="group" aria-label="Pictures" tabindex="0"><figure><img src="\/a.jpg" alt="A &#60;dog&#62;"/,
  );
  assert.throws(() => clean({ type: 'gallery', images: [] }), /1 to 40/);
  assert.throws(() => clean({ type: 'gallery', images: [{ src: 'javascript:alert(1)' }] }));

  const table = clean({ type: 'table', caption: 'Prices', rows: [['Loaf', 'Price'], ['Rye <b>', '£4'], ['Short']] });
  assert.deepEqual(table.rows[2], ['Short', '']);
  const t = sectionsHtml([table]);
  assert.match(t, /<caption>Prices<\/caption><thead><tr><th scope="col">Loaf<\/th><th scope="col">Price<\/th><\/tr><\/thead>/);
  assert.match(t, /<td>Rye &#60;b&#62;<\/td>/);
  assert.throws(() => clean({ type: 'table', rows: [Array(13).fill('x')] }), /1 to 12 columns/);

  const qa = clean({ type: 'accordion', faq: true, items: [{ question: 'Vegan <?>', answer: '<p>Yes<script>x</script></p>' }] });
  assert.equal(qa.items[0].answer, '<p>Yes</p>');
  assert.match(
    sectionsHtml([qa]),
    /data-cms-faq><details><summary>Vegan &#60;\?&#62;<\/summary><div class="cms-answer"><p>Yes<\/p><\/div><\/details>/,
  );

  const file = clean({ type: 'file', href: '/cms/media/price-list.pdf', label: 'Price list', kind: 'pdf', size: 1572864 });
  assert.match(
    sectionsHtml([file]),
    /<a class="cms-file-link" href="\/cms\/media\/price-list.pdf" download>Price list<\/a> <span class="cms-file-about">\(PDF, 1.5 MB\)<\/span>/,
  );
  assert.throws(() => clean({ type: 'file', href: 'javascript:alert(1)' }));
});

test('questions marked as FAQ become structured data on the page', async (t) => {
  const { cms, page } = await setup(t, { seo: { siteUrl: ORIGIN } });
  await page('faq.body', 'sections', [
    { type: 'accordion', faq: true, items: [{ question: 'Do you deliver?', answer: '<p>Yes, <b>every</b> day.</p>' }] },
    { type: 'accordion', items: [{ question: 'Not a FAQ', answer: '<p>x</p>' }] },
  ]);
  const html = (
    await cms.renderPage(
      '<html><head><title>FAQ</title></head><body><div data-cms="faq.body" data-cms-type="sections"></div></body></html>',
      { url: '/faq' },
    )
  ).html;
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  const faq = blocks.find((b) => b['@type'] === 'FAQPage');
  assert.deepEqual(faq.mainEntity, [
    { '@type': 'Question', name: 'Do you deliver?', acceptedAnswer: { '@type': 'Answer', text: 'Yes, every day.' } },
  ]);
});
