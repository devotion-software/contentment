import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { createHmac } from 'node:crypto';
import { createCMS } from '../src/index.js';
import { setup } from './helpers.js';

test('webhooks are signed, filtered, retried, and never block publishing for long', async (t) => {
  const got = [];
  let failures = 1;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      if (failures > 0 && req.url === '/flaky') {
        failures--;
        res.statusCode = 500;
        return res.end();
      }
      got.push({ url: req.url, headers: req.headers, body });
      res.end('ok');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const seen = [];
  const secret = 'x'.repeat(24);
  const { cms, api, page } = await setup(t, {
    webhooks: [
      { url: `${base}/all`, secret },
      { url: `${base}/flaky`, secret },
      { url: `${base}/gone`, secret, events: ['deleted'] },
    ],
    onPublish: (e) => {
      seen.push(e.event);
    },
    collections: { posts: { fields: { title: 'text' }, seo: { url: '/blog/{slug}' } } },
    seo: { siteUrl: 'https://example.com' },
  });
  await page('hello', 'text', 'Hi');
  const made = await api('POST', '/collections/posts/items', { value: { title: 'First' } });
  const pub = await api('POST', `/collections/posts/items/${made.data.id}/publish`, { rev: made.data.rev });
  assert.equal(pub.status, 200);
  await api('POST', `/collections/posts/items/${made.data.id}/unpublish`, { rev: pub.data.rev });
  await cms.settleWebhooks();
  const all = got.filter((g) => g.url === '/all');
  assert.deepEqual(
    all.map((g) => JSON.parse(g.body).event),
    ['published', 'published', 'unpublished'],
  );
  assert.deepEqual(seen, ['published', 'published', 'unpublished']);
  const item = JSON.parse(all[1].body);
  assert.deepEqual([item.kind, item.collection, item.url], ['item', 'posts', `/blog/${item.slug}`]);
  const { headers, body } = all[0];
  assert.equal(
    headers['x-contentment-signature'],
    'sha256=' + createHmac('sha256', secret).update(`${headers['x-contentment-timestamp']}.${body}`).digest('hex'),
  );
  assert.equal(got.filter((g) => g.url === '/flaky').length, 3, 'the failed one was retried');
  assert.equal(got.filter((g) => g.url === '/gone').length, 0, 'filtered by event');
});

test('webhook settings are checked', () => {
  for (const bad of [
    [{ url: 'http://example.com/x', secret: 'x'.repeat(20) }],
    [{ url: 'https://a.test', secret: 'short' }],
    [{ url: 'https://u:p@a.test', secret: 'x'.repeat(20) }],
    [{ url: 'https://a.test', secret: 'x'.repeat(20), events: ['nope'] }],
    [{ url: 'not a url', secret: 'x'.repeat(20) }],
  ]) {
    assert.throws(() => createCMS({ storage: { type: 'file', dir: tmpdir() }, webhooks: bad }), TypeError);
  }
});

const ld = (html) => [...html.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)].map((m) => JSON.parse(m[1]));

test('structured data: site and organisation on the home page, an article on item pages, nothing unsafe', async (t) => {
  const { api, cms } = await setup(t, {
    seo: {
      siteUrl: 'https://example.com',
      siteName: 'Bakery',
      organization: { name: 'Bakery Ltd', logo: '/logo.png', sameAs: ['https://social.example/bakery'] },
    },
    collections: {
      people: { fields: { name: 'text' } },
      posts: {
        fields: { title: 'text', body: 'rich', author: { type: 'relation', collection: 'people' } },
        seo: { url: '/blog/{slug}', schemaType: 'BlogPosting', author: 'author' },
      },
    },
  });
  const home = ld((await cms.renderPage('<html><head><title>x</title></head><body></body></html>', { url: '/' })).html);
  assert.equal(home[0]['@type'], 'WebSite');
  assert.deepEqual(
    [home[1]['@type'], home[1].name, home[1].logo, home[1].sameAs],
    ['Organization', 'Bakery Ltd', 'https://example.com/logo.png', ['https://social.example/bakery']],
  );

  const person = (await api('POST', '/collections/people/items', { value: { name: 'Ann </script><b>' } })).data;
  await api('POST', `/collections/people/items/${person.id}/publish`, { rev: person.rev });
  const post = (
    await api('POST', '/collections/posts/items', { value: { title: 'Buns </script>', body: '<p>Warm.</p>', author: person.id } })
  ).data;
  await api('POST', `/collections/posts/items/${post.id}/publish`, { rev: post.rev });
  const out = (
    await cms.renderPage('<html><head></head><body><article data-cms-item="posts"></article></body></html>', { url: `/blog/${post.slug}` })
  ).html;
  assert.ok(!out.includes('</script><b>'), 'closing tags in data cannot end the block');
  const [article] = ld(out);
  assert.equal(article['@type'], 'BlogPosting');
  assert.equal(article.headline, 'Buns </script>');
  assert.equal(article.author.name, 'Ann </script><b>');
  assert.equal(article.url, `https://example.com/blog/${post.slug}`);
  assert.match(article.datePublished, /^\d{4}-\d\d-\d\dT/);
  assert.equal(article.publisher.name, 'Bakery Ltd');
  // Drafts and previews are not described to search engines.
  const draft = (await api('POST', '/collections/posts/items', { value: { title: 'Secret' } })).data;
  const missing = await cms.renderPage('<html><head></head><body></body></html>', { url: `/blog/${draft.slug}` });
  assert.deepEqual(ld(missing.html), []);
  assert.throws(
    () =>
      createCMS({
        storage: { type: 'file', dir: tmpdir() },
        seo: { siteUrl: 'https://a.test' },
        collections: { p: { fields: { t: 'text' }, seo: { url: '/p/{slug}', schemaType: 'Evil' } } },
      }),
    /schemaType/,
  );
});

test('structured data: products, events and questions', async (t) => {
  const { api, cms } = await setup(t, {
    seo: { siteUrl: 'https://example.com', organization: { name: 'Bakery Ltd' } },
    collections: {
      makers: { fields: { name: 'text' } },
      products: {
        fields: {
          name: 'text',
          price: 'number',
          stock: { type: 'select', options: ['InStock', 'Out of stock', 'nonsense'] },
          sku: 'text',
          maker: { type: 'relation', collection: 'makers' },
          faq: { type: 'list', fields: { q: 'text', a: 'rich' } },
        },
        seo: {
          url: '/shop/{slug}',
          schemaType: 'Product',
          price: 'price',
          currency: 'GBP',
          availability: 'stock',
          sku: 'sku',
          brand: 'maker',
          faq: { field: 'faq', question: 'q', answer: 'a' },
        },
      },
      events: {
        fields: { title: 'text', starts: 'date', ends: 'date', venue: 'text' },
        seo: { url: '/events/{slug}', schemaType: 'Event', startDate: 'starts', endDate: 'ends', location: 'venue' },
      },
    },
  });
  const add = async (c, value) => {
    const made = (await api('POST', `/collections/${c}/items`, { value })).data;
    assert.ok(made.id, JSON.stringify(made));
    await api('POST', `/collections/${c}/items/${made.id}/publish`, { rev: made.rev });
    return made;
  };
  const at = async (url) => ld((await cms.renderPage('<html><head></head><body></body></html>', { url })).html);
  const maker = await add('makers', { name: 'Flour & Co' });
  const loaf = await add('products', {
    name: 'Sourdough',
    price: 0,
    stock: 'Out of stock',
    sku: 'SD-1',
    maker: maker.id,
    faq: [
      { q: 'Vegan?', a: '<p>Yes, <b>always</b>.</p>' },
      { q: '', a: '<p>No question, left out</p>' },
    ],
  });
  const [product, faq] = await at(`/shop/${loaf.slug}`);
  assert.deepEqual(
    [product['@type'], product.name, product.sku, product.brand, product.offers],
    [
      'Product',
      'Sourdough',
      'SD-1',
      { '@type': 'Brand', name: 'Flour & Co' },
      {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'GBP',
        availability: 'https://schema.org/OutOfStock',
        url: `https://example.com/shop/${loaf.slug}`,
      },
    ],
  );
  assert.deepEqual(faq, {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [{ '@type': 'Question', name: 'Vegan?', acceptedAnswer: { '@type': 'Answer', text: 'Yes, always.' } }],
  });
  // An option that is not a schema.org availability is left out; no price, no offer.
  const odd = await add('products', { name: 'Odd', stock: 'nonsense' });
  const [oddLd, ...rest] = await at(`/shop/${odd.slug}`);
  assert.deepEqual([oddLd.offers, rest.map((x) => x['@type'])], [undefined, ['BreadcrumbList']]);
  // Where the page sits: the home page, then the page.
  assert.deepEqual(
    rest[0].itemListElement.map((x) => [x.position, x.name, new URL(x.item).pathname]),
    [
      [1, rest[0].itemListElement[0].name, '/'],
      [2, 'Odd', `/shop/${odd.slug}`],
    ],
  );

  const fair = await add('events', { title: 'Bread fair', starts: '2027-05-01', ends: '2027-05-02', venue: 'Town hall' });
  const [event] = await at(`/events/${fair.slug}`);
  assert.deepEqual(
    [event['@type'], event.name, event.startDate, event.endDate, event.location, event.organizer.name],
    ['Event', 'Bread fair', '2027-05-01', '2027-05-02', { '@type': 'Place', name: 'Town hall', address: 'Town hall' }, 'Bakery Ltd'],
  );
  const undated = await add('events', { title: 'Some day' });
  assert.deepEqual(
    (await at(`/events/${undated.slug}`)).map((x) => x['@type']),
    ['BreadcrumbList'],
    'no start date, no event',
  );

  const bad = (seo, fields = { t: 'text', p: 'number', d: 'date', l: { type: 'list', fields: { x: 'text' } } }) =>
    assert.throws(() =>
      createCMS({
        storage: { type: 'file', dir: tmpdir() },
        seo: { siteUrl: 'https://a.test' },
        collections: { p: { fields, seo: { url: '/p/{slug}', ...seo } } },
      }),
    );
  bad({ schemaType: 'Product', price: 'p' }); // no currency
  bad({ schemaType: 'Product', price: 't', currency: 'GBP' }); // not a number field
  bad({ schemaType: 'Product', price: 'p', currency: 'pounds' });
  bad({ schemaType: 'Article', price: 'p', currency: 'GBP' }); // price only for products
  bad({ schemaType: 'Event' }); // no start date
  bad({ schemaType: 'Event', startDate: 't' });
  bad({ faq: 't' });
  bad({ faq: 'l' }); // no question and answer sub-fields
});

test('redirects: managed by publishers, loop-free, applied when rendering', async (t) => {
  const { api, cms } = await setup(t);
  const add = (from, to, status) => api('POST', '/redirects', { from, to, status });
  assert.equal((await add('/old', '/new')).status, 201);
  assert.equal((await add('/old?x=1', '/other')).status, 201, 'the same address is replaced');
  assert.equal((await add('/a', '/b', 302)).status, 201);
  assert.equal((await add('/b', '/a')).status, 400, 'loop');
  assert.equal((await add('/x', '/x')).status, 400);
  for (const bad of [
    ['/', '/y'],
    ['/cms/admin', '/y'],
    ['/y', '//evil.example'],
    ['/y', 'javascript:alert(1)'],
    ['/y', 'http://plain.example'],
    ['/y', '/z', 200],
    ['no-slash', '/z'],
    ['/a b', '/z'],
  ]) {
    assert.equal((await add(...bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await add('/ext', 'https://elsewhere.example/page')).status, 201);
  const moved = await cms.renderPage('<html></html>', { url: '/old/?utm=1' });
  assert.deepEqual([moved.status, moved.redirect.to], [301, '/other']);
  assert.equal((await cms.renderPage('<html></html>', { url: '/a' })).status, 302);
  assert.equal((await cms.renderPage('<html></html>', { url: '/ext' })).redirect.to, 'https://elsewhere.example/page');
  assert.equal((await cms.renderPage('<html></html>', { url: '/fine' })).redirect, undefined);
  const list = (await api('GET', '/redirects')).data;
  assert.deepEqual(
    list.map((r) => r.from),
    ['/a', '/ext', '/old'],
  );
  assert.equal((await api('DELETE', `/redirects/${list[2].id}`)).status, 200);
  assert.equal((await cms.renderPage('<html></html>', { url: '/old' })).redirect, undefined);
  assert.equal((await api('DELETE', `/redirects/${'0'.repeat(64)}`)).status, 404);
});

test('redirects for whole folders: /blog/* to /news/*, exact addresses first, deepest folder first, no loops', async (t) => {
  const { api, cms } = await setup(t);
  const add = (from, to, status) => api('POST', '/redirects', { from, to, status });
  const to = async (url) => (await cms.redirect(url))?.to;
  assert.equal((await add('/blog/*', '/news/*')).status, 201);
  assert.equal((await add('/blog/2020/*', '/archive')).status, 201, 'a folder can go to one address');
  assert.equal((await add('/blog/special', '/special')).status, 201);
  assert.equal((await add('/shop/*', 'https://shop.example/store/*', 308)).status, 201);
  assert.equal(await to('/blog/2024/bread'), '/news/2024/bread');
  assert.equal(await to('/blog/2024/bread/?utm=x'), '/news/2024/bread');
  assert.equal(await to('/blog'), '/news/', 'the folder itself');
  assert.equal(await to('/blog/2020/old-post'), '/archive', 'the deeper folder wins');
  assert.equal(await to('/blog/special'), '/special', 'an exact address wins');
  assert.equal(await to('/blogging'), undefined, 'only whole folder names');
  assert.deepEqual(await cms.redirect('/shop/bread'), { to: 'https://shop.example/store/bread', status: 308 });
  // The rest of the address can never make a link to another site.
  assert.equal(await to('/blog//evil.example'), '/news/evil.example');
  assert.equal(await to('/blog/%2F%2Fevil.example'), '/news/%2F%2Fevil.example', 'encoded, so still a path here');
  assert.equal(await to('/blog/a"b'), '/news/a%22b');

  for (const bad of [
    ['/news/*', '/blog/*'], // /news/x → /blog/x → /news/x
    ['/a/*', '/a/b/*'], // into itself
    ['/a/*', '/a'],
    ['/*', '/y'],
    ['/a/*', '/b/*/c'],
    ['/a', '/b/*'], // * needs a folder
    ['/a*', '/b'],
    ['/a/*', '/b/*?x=1'],
    ['/a/*', 'https://x.example/*?q'],
    ['/cms/*', '/y'],
  ]) {
    assert.equal((await add(...bad)).status, 400, JSON.stringify(bad));
  }
  const list = (await api('GET', '/redirects')).data;
  assert.ok(list.some((r) => r.from === '/blog/*' && r.to === '/news/*'));
  assert.equal((await api('DELETE', `/redirects/${list.find((r) => r.from === '/blog/*').id}`)).status, 200);
  assert.equal(await to('/blog/2024/bread'), undefined);
  assert.equal((await add('/news/*', '/blog/*')).status, 201, 'no loop once the other is gone');
});

test('redirects need a publisher', async (t) => {
  const { api } = await setup(t, {}, 'editor');
  assert.equal((await api('POST', '/redirects', { from: '/a', to: '/b' })).status, 403);
  assert.equal((await api('GET', '/redirects')).status, 403);
});

test('languages: prefixes, fallbacks, hreflang, per-language SEO and sitemap', async (t) => {
  const { page, cms, api } = await setup(t, {
    languages: ['en', 'fr'],
    seo: { siteUrl: 'https://example.com', siteName: 'Bakery', pages: ['/', '/about'] },
  });
  await page('headline', 'text', 'Fresh bread');
  await page('headline', 'text', 'Du pain frais', 'fr');
  await page('only-en', 'text', 'English only');
  await page('seo:about', 'seo', { title: 'About us', description: 'We bake', image: { src: '', alt: '' }, noindex: false });
  await page('seo:about', 'seo', { title: 'À propos', description: 'Nous cuisons', image: { src: '', alt: '' }, noindex: false }, 'fr');
  const html = '<html lang="en"><head><title>x</title></head><body><h1 data-cms="headline"></h1><p data-cms="only-en"></p></body></html>';
  const en = (await cms.renderPage(html, { url: '/about' })).html;
  assert.match(en, /<h1[^>]*>Fresh bread<\/h1>/);
  assert.match(en, /<title>About us<\/title>/);
  assert.match(en, /rel="canonical" href="https:\/\/example.com\/about"/);
  assert.match(en, /hreflang="fr" href="https:\/\/example.com\/fr\/about"/);
  assert.match(en, /hreflang="x-default" href="https:\/\/example.com\/about"/);
  const fr = (await cms.renderPage(html, { url: '/fr/about' })).html;
  assert.match(fr, /<h1[^>]*>Du pain frais<\/h1>/);
  assert.match(fr, /<p[^>]*>English only<\/p>/, 'falls back to the default language');
  assert.match(fr, /<title>À propos<\/title>/);
  assert.match(fr, /rel="canonical" href="https:\/\/example.com\/fr\/about"/);
  // A page can also say its language itself.
  assert.match((await cms.renderPage(html.replace('lang="en"', 'lang="fr-CA"'), { url: '/about' })).html, /Du pain frais/);
  const map = await cms.sitemap();
  for (const u of ['https://example.com/', 'https://example.com/fr', 'https://example.com/about', 'https://example.com/fr/about'])
    assert.ok(map.includes(`<loc>${u}</loc>`), u);
  // Only configured languages can be written.
  assert.equal((await api('PUT', '/entries/x@de', { type: 'text', value: 'a', rev: 0 })).status, 400);
  assert.equal((await api('PUT', '/entries/x@fr', { type: 'text', value: 'a', rev: 0 })).status, 200);
  assert.throws(() => createCMS({ storage: { type: 'file', dir: tmpdir() }, languages: ['en'] }), /languages/);
  assert.throws(() => createCMS({ storage: { type: 'file', dir: tmpdir() }, languages: ['en', 'FR'] }), /languages/);
});

test('toNode: failures on the server side are 500s, and bodies are streamed', async (t) => {
  const { createServer } = await import('node:http');
  const { toNode } = await import('../src/index.js');
  const responses = {
    '/boom': () => {
      throw new Error('storage is down');
    },
    '/big': () => new Response('x'.repeat(3 * 1024 * 1024), { headers: { 'content-type': 'text/plain' } }),
  };
  const fake = {
    handle: async (req) => {
      const f = responses[new URL(req.url).pathname];
      return f ? f() : null;
    },
  };
  const errors = [];
  const original = console.error;
  console.error = (...a) => errors.push(a);
  t.after(() => {
    console.error = original;
  });
  const server = createServer(toNode(fake));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const boom = await fetch(`${base}/boom`);
  assert.equal(boom.status, 500);
  assert.equal(await boom.text(), 'Server error');
  assert.ok(errors.length, 'the error is logged');
  const big = await fetch(`${base}/big`);
  assert.equal((await big.text()).length, 3 * 1024 * 1024);
  const head = await fetch(`${base}/big`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal((await fetch(`${base}/none`)).status, 404);

  // onError gets the failure instead of the console; one that throws itself does not break the response.
  const seen = [];
  const reporting = createServer(toNode(fake, { onError: (e, req) => seen.push([e.message, req.url]) }));
  const throwing = createServer(
    toNode(fake, {
      onError: () => {
        throw new Error('logger down');
      },
    }),
  );
  for (const s of [reporting, throwing]) {
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    t.after(() => s.close());
  }
  errors.length = 0;
  assert.equal((await fetch(`http://127.0.0.1:${reporting.address().port}/boom`)).status, 500);
  assert.deepEqual(seen, [['storage is down', '/boom']]);
  assert.equal(errors.length, 0, 'not logged when onError handles it');
  assert.equal((await fetch(`http://127.0.0.1:${throwing.address().port}/boom`)).status, 500);
  assert.ok(errors.length, 'a throwing onError is logged');
});

test('adminPath moves the dashboard and every link to it', async (t) => {
  const { createCMS } = await import('../src/index.js');
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'cms-admin-'));
  const cms = createCMS({ storage: { type: 'file', dir }, adminPath: '/editor/', origin: 'https://site.test' });
  t.after(() => cms.close());
  assert.equal(cms.adminPath, '/editor');
  const page = await cms.handle(new Request('https://site.test/editor'));
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await page.text(), /src="\/cms\/client\/admin\/main\.js\?v=/);
  assert.equal((await cms.handle(new Request('https://site.test/cms/admin'))).status, 404);
  assert.equal(await cms.handle(new Request('https://site.test/editor/x')), null);
  assert.equal((await cms.handle(new Request('https://site.test/editor/media'))).status, 200, 'screens of the dashboard');
  assert.equal((await (await cms.handle(new Request('https://site.test/cms/api/me'))).json()).admin, '/editor');
  for (const bad of ['editor', '/cms/api', '/cms/api/x', '/cms/client.js', '/cms', '/', '/a//b', '/a b', '/sitemap.xml', '/.well-known/x'])
    assert.throws(() => createCMS({ storage: { type: 'file', dir }, adminPath: bad }), /adminPath/, bad);
  // The default stays where it was.
  const plain = createCMS({ storage: { type: 'file', dir } });
  t.after(() => plain.close());
  assert.equal(plain.adminPath, '/cms/admin');
  assert.equal((await plain.handle(new Request('https://site.test/cms/admin'))).status, 200);
});

test('branding: name, logo, colour and message reach the sign-in screen, and bad values are refused', async (t) => {
  const { createCMS } = await import('../src/index.js');
  const { mkdtemp } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'cms-brand-'));
  const make = (branding, seo) => createCMS({ storage: { type: 'file', dir }, branding, seo });
  const cms = make({ name: 'Crumb', logo: '/logo.svg', color: '#9A3412', message: 'Staff only' });
  t.after(() => cms.close());
  const me = await (await cms.handle(new Request('https://site.test/cms/api/me'))).json();
  assert.deepEqual(me.brand, { name: 'Crumb', logo: '/logo.svg', color: '#9a3412', message: 'Staff only' });
  // The name falls back to seo.siteName.
  const named = make(undefined, { siteUrl: 'https://site.test', siteName: 'Bakery' });
  t.after(() => named.close());
  assert.equal((await (await named.handle(new Request('https://site.test/cms/api/me'))).json()).brand.name, 'Bakery');
  for (const bad of [
    { logo: 'javascript:alert(1)' },
    { logo: '//evil.test/x.png' },
    { color: 'red' },
    { color: '#fff;background:url(x)' },
    { name: 'x'.repeat(81) },
    { message: 42 },
    'Crumb',
  ])
    assert.throws(() => make(bad), /branding/, JSON.stringify(bad));
});
