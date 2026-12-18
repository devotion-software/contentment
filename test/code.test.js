import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { coversPath, insertCode, cleanSnippets } from '../src/core/code.js';
import { cleanBlockHtml, cleanCss, importantCss } from '../src/security.js';
import { sectionsHtml } from '../src/sections.js';

const PAGE = '<!doctype html><html><head><title>T</title></head><body class="x"><main>Hi</main></body></html>';
const snippet = (over = {}) => ({
  id: 'a1',
  name: 'Analytics',
  place: 'bodyEnd',
  pages: [],
  code: '<script src="https://stats.test/s.js"></script>',
  ...over,
});

test('custom CSS: admins save it, it is cleaned, and pages get it', async (t) => {
  const { cms, api, as } = await setup(t, {}, 'admin');
  for (const bad of [
    '</style><script>alert(1)</script>',
    '@import url(https://evil.test/x.css);',
    'a{background:url(https://evil.test/p)}',
    'a{b:expression(alert(1))}',
    'a{background:u\\72l(x)}',
  ])
    assert.equal((await api('PUT', '/settings', { css: bad })).status, 400, bad);
  const editor = await as('publisher');
  assert.equal((await editor('PUT', '/settings', { css: 'a{}' })).status, 403);
  const ok = await api('PUT', '/settings', { css: 'h1 { color: tomato; background: url(/cms/media/x.png) }' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const { html } = await cms.renderPage(PAGE, { url: '/' });
  // Every rule is marked important on the page, so it wins over the site's own styles; what was saved stays as written.
  assert.match(
    html,
    /<style data-contentment-css>\nh1 \{ color: tomato !important; background: url\(\/cms\/media\/x.png\) !important \}\n<\/style>\n<\/head>/,
  );
  assert.equal((await api('GET', '/settings')).data.settings.css, 'h1 { color: tomato; background: url(/cms/media/x.png) }');
  assert.equal((await api('PUT', '/settings', { css: 'a { color: red' })).status, 400);
  assert.match(await cms.headTags('/'), /data-contentment-css/);
  assert.match((await cms.siteCode('/', { nonce: 'abcdefgh123' })).head, /nonce="abcdefgh123"/);
});

test('the HTML section block keeps layout and drops anything that could run code', async (t) => {
  const { api } = await setup(t, {}, 'publisher');
  const dirty =
    '<div class="note" id="top" style="padding:1em;position:fixed;background:url(x)" onclick="x()"><script>alert(1)</script>' +
    '<a href="javascript:alert(1)">a</a><form action="https://evil.test"><input name="p"></form><iframe src="https://evil.test"></iframe>' +
    '<iframe src="https://www.google.com/maps/embed?pb=1"></iframe><iframe src="https://www.google.com/search"></iframe><span id="contentment">s</span>' +
    '<img src="x" onerror="alert(1)"><svg><script>1</script></svg><style>body{}</style></div>';
  const clean = cleanBlockHtml(dirty);
  assert.doesNotMatch(clean, /<script|onclick|onerror|javascript|<form|<input|evil|position|url\(|<style|<svg|\/search|id="contentment"/);
  assert.match(clean, /class="note" id="top" style="padding:1em"/);
  assert.match(clean, /maps\/embed/);
  const saved = await api('PUT', '/entries/about.more', { type: 'sections', value: [{ type: 'html', html: dirty }], rev: 0 });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.value[0].html, clean);
  assert.equal(sectionsHtml(saved.data.value), `<div class="cms-block cms-html">${clean}</div>`);
});

test('code snippets: placed where asked, on the pages asked, and the off switch stops them', async (t) => {
  const { cms, api, as } = await setup(t, {}, 'admin');
  const publisher = await as('publisher');
  assert.equal((await publisher('GET', '/code')).status, 403);
  assert.equal((await publisher('PUT', '/code', { snippets: [snippet()], rev: 0 })).status, 403);

  for (const bad of [[snippet({ place: 'footer' })], [snippet({ name: '' })], [snippet({ pages: ['blog'] })], [snippet(), snippet()]])
    assert.equal((await api('PUT', '/code', { snippets: bad, rev: 0 })).status, 400);
  const put = await api('PUT', '/code', {
    rev: 0,
    snippets: [
      snippet(),
      snippet({ id: 'b', name: 'Fonts', place: 'head', code: '<link rel="preconnect" href="https://fonts.test">' }),
      snippet({ id: 'c', name: 'Blog chat', place: 'bodyStart', pages: ['/blog/*'], code: '<script>chat()</script>' }),
      snippet({ id: 'd', name: 'Off', on: false, code: '<b>never</b>' }),
    ],
  });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  assert.equal(put.data.rev, 1);
  assert.equal((await api('PUT', '/code', { snippets: [], rev: 0 })).status, 409);

  const home = (await cms.renderPage(PAGE, { url: '/' })).html;
  assert.match(home, /<link rel="preconnect" href="https:\/\/fonts.test">\n<\/head>/);
  assert.match(home, /<script src="https:\/\/stats.test\/s.js"><\/script>\n<\/body>/);
  assert.doesNotMatch(home, /chat\(\)|never/);
  const post = (await cms.renderPage(PAGE, { url: '/blog/hello', nonce: 'n0nce-value' })).html;
  assert.match(post, /<body class="x">\n<script nonce="n0nce-value">chat\(\)<\/script>/);
  assert.match(post, /<script nonce="n0nce-value" src="https:\/\/stats.test/);

  const off = await api('POST', '/code/off', { off: true });
  assert.equal(off.data.off, true);
  assert.doesNotMatch((await cms.renderPage(PAGE, { url: '/' })).html, /stats.test|fonts.test/);
  await api('POST', '/code/off', { off: false });
  assert.match((await cms.renderPage(PAGE, { url: '/' })).html, /stats.test/);
  await cms.disableCode();
  assert.doesNotMatch((await cms.renderPage(PAGE, { url: '/' })).html, /stats.test/);
  const after = await api('GET', '/code');
  assert.equal(after.data.off, true);
  assert.equal(after.data.history.length, 0);
  const second = await api('PUT', '/code', { snippets: [], rev: 1 });
  assert.deepEqual(
    second.data.history.map((h) => h.names.length),
    [4],
  );
});

test('code snippets: with approval, a change waits for another admin', async (t) => {
  const { cms, api, as } = await setup(t, { customCode: { approval: true } }, { id: 1, email: 'one@x.test', role: 'admin' });
  const two = await as({ id: 2, email: 'two@x.test', role: 'admin' });
  const asked = await api('PUT', '/code', { snippets: [snippet()], rev: 0 });
  assert.equal(asked.status, 200);
  assert.equal(asked.data.pending.by, 'one@x.test');
  assert.doesNotMatch((await cms.renderPage(PAGE, { url: '/' })).html, /stats.test/);
  assert.equal((await api('POST', '/code/approve', { rev: 0 })).status, 403);
  const ok = await two('POST', '/code/approve', { rev: 0 });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.pending, null);
  assert.match((await cms.renderPage(PAGE, { url: '/' })).html, /stats.test/);
  assert.equal((await two('POST', '/code/approve', { rev: 1 })).status, 404);
});

test('code snippets: customCode false turns them off in code, CSS still works', async (t) => {
  const { cms, api } = await setup(t, { customCode: false }, 'admin');
  assert.equal((await api('PUT', '/code', { snippets: [snippet()], rev: 0 })).status, 403);
  assert.equal((await api('GET', '/code')).data.enabled, false);
  await api('PUT', '/settings', { css: 'p{color:red}' });
  assert.match((await cms.renderPage(PAGE, { url: '/' })).html, /p\{color:red !important\}/);
});

test('code snippets come back from a backup switched off', async (t) => {
  const { cms, api } = await setup(t, {}, 'admin');
  await api('PUT', '/code', { snippets: [snippet()], rev: 0 });
  const lines = [];
  for await (const l of cms.exportBundle()) lines.push(l);
  const { cms: other } = await setup(t, {}, 'admin');
  await other.importBundle(() => lines);
  const restored = await other.siteCode('/');
  assert.equal(restored.bodyEnd, '');
});

test('helpers: pages, insertion and checks', () => {
  assert.equal(coversPath([], '/x'), true);
  assert.equal(coversPath(['/blog/*'], '/blog'), true);
  assert.equal(coversPath(['/blog/*'], '/blog/a/b'), true);
  assert.equal(coversPath(['/blog/*'], '/blogger'), false); // /blog/* is /blog and what is under it, not /blogger
  assert.equal(coversPath(['/contact'], '/contact/x'), false);
  assert.equal(insertCode('<p>x</p>', { head: 'H', bodyStart: 'S', bodyEnd: 'E' }), '<p>x</p>\nE');
  assert.throws(() => cleanSnippets([{ name: 'x', place: 'head', code: 'a'.repeat(50001) }]));
  assert.equal(cleanCss('  a { color: red }  '), 'a { color: red }');
  assert.equal(
    importantCss(
      'a{color:red;margin:0 !important} @media (x){.b{display:none}} @keyframes k{from{opacity:0}} @font-face{font-family:x} .x{&:hover{color:blue}}',
    ),
    'a{color:red !important;margin:0 !important} @media (x){.b{display:none !important}} @keyframes k{from{opacity:0}} @font-face{font-family:x} .x{&:hover{color:blue !important}}',
  );
});

test('cookie consent: analytics and marketing snippets wait for the visitor, necessary ones run', async (t) => {
  const { cms, api } = await setup(t, {}, 'admin');
  const snippets = [
    snippet({ id: 'a', name: 'Stats', category: 'analytics' }),
    snippet({ id: 'b', name: 'Fonts', place: 'head', code: '<link rel="preconnect" href="https://fonts.test">' }),
    snippet({ id: 'c', name: 'Ads', category: 'marketing', place: 'head', code: '<script>ads()</script>' }),
  ];
  assert.equal((await api('PUT', '/code', { snippets: [snippet({ category: 'spying' })], rev: 0 })).status, 400);
  assert.equal((await api('PUT', '/code', { snippets, rev: 0, consent: { on: true, accept: '' } })).status, 400);
  // Without the banner, every snippet runs as before.
  let saved = await api('PUT', '/code', { snippets, rev: 0 });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.consent.on, false);
  assert.match((await cms.renderPage(PAGE, { url: '/' })).html, /<script>ads\(\)<\/script>\n<\/head>/);

  saved = await api('PUT', '/code', {
    snippets,
    rev: 1,
    consent: { on: true, text: 'Cookies <b>please</b>', policy: '/privacy', accept: 'Yes', reject: 'No', choose: 'Pick' },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const html = (await cms.renderPage(PAGE, { url: '/', nonce: 'n0nce-value' })).html;
  // Necessary code runs; the rest is held in inert templates until the visitor agrees.
  assert.match(html, /<link rel="preconnect" href="https:\/\/fonts.test">\n<\/head>/);
  assert.doesNotMatch(html, /<script nonce="n0nce-value">ads\(\)<\/script>\n<\/head>/);
  assert.match(
    html,
    /<template data-cms-consent="analytics" data-cms-place="bodyEnd"><script nonce="n0nce-value" src="https:\/\/stats.test/,
  );
  assert.match(
    html,
    /<template data-cms-consent="marketing" data-cms-place="head"><script nonce="n0nce-value">ads\(\)<\/script><\/template>/,
  );
  // The banner: escaped words, the privacy link, one box per category in use, and a script with the page's nonce.
  assert.match(html, /Cookies &#60;b&#62;please&#60;\/b&#62; <a href="\/privacy">/);
  assert.match(html, /value="analytics"[\s\S]*value="marketing"/);
  assert.match(html, /<script nonce="n0nce-value">\(\(\)=>\{const box=document.getElementById\('cms-consent'\)/);

  // A page whose snippets are all necessary gets no banner.
  await api('PUT', '/code', { snippets: [snippets[1]], rev: 2 });
  assert.doesNotMatch((await cms.renderPage(PAGE, { url: '/' })).html, /cms-consent/);
  assert.equal((await api('GET', '/code')).data.consent.on, true);
});
