import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';

const ORIGIN = 'https://site.test';
const OTHER = process.env.TEST_STORAGE && JSON.parse(process.env.TEST_STORAGE);
const COLLECTIONS = {
  authors: { fields: { name: { type: 'text', required: true }, bio: 'rich' } },
  tags: { fields: { label: 'text' } },
  posts: {
    fields: {
      title: { type: 'text', required: true },
      author: { type: 'relation', collection: 'authors' },
      tags: { type: 'relation', collection: 'tags', many: true },
      steps: { type: 'list', max: 3, fields: { heading: { type: 'text', required: true }, text: 'rich', photo: 'image' } },
      body: 'rich',
    },
    seo: { url: '/post/{slug}' },
  },
};

async function setup(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  const id = dir.slice(-6);
  const storage = !OTHER
    ? { type: 'file', dir }
    : OTHER.type === 's3'
      ? { ...OTHER, prefix: `run/${id}` }
      : { ...OTHER, table: `c_${id}`, file: join(dir, 'cms.db') };
  let role = 'publisher';
  const cms = createCMS({
    storage,
    cacheMs: 0,
    collections: COLLECTIONS,
    seo: { siteUrl: ORIGIN },
    auth: { getUser: () => (role ? { id: 1, email: 'p@x.test', role } : null) },
    ...extra,
  });
  t.after(async () => {
    await cms.close();
    rmSync(dir, { recursive: true });
  });
  const call = async (path, method = 'GET', body) => {
    const me = method === 'GET' ? {} : await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`))).json();
    const res = await cms.handle(
      new Request(`${ORIGIN}/cms/api${path}`, {
        method,
        body: body && JSON.stringify(body),
        headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-csrf-token': me.csrf ?? '' },
      }),
    );
    return { status: res.status, data: await res.json() };
  };
  const add = async (c, value, publish = true) => {
    const made = await call(`/collections/${c}/items`, 'POST', { value });
    assert.equal(made.status, 201, JSON.stringify(made.data));
    if (publish) assert.equal((await call(`/collections/${c}/items/${made.data.id}/publish`, 'POST', { rev: made.data.rev })).status, 200);
    return made.data;
  };
  return {
    cms,
    call,
    add,
    as: (r) => {
      role = r;
    },
  };
}

test('repeatable blocks are cleaned and checked', async (t) => {
  const { cms, call, add } = await setup(t);
  const post = await add(
    'posts',
    { title: 'Recipe', steps: [{ heading: 'Mix', text: '<p onclick=x>flour</p><script>1</script>', photo: { src: 'javascript:x' } }] },
    false,
  ).catch((e) => e);
  assert.ok(post instanceof Error); // unsafe image address refused
  const ok = await add('posts', {
    title: 'Recipe',
    steps: [{ heading: 'Mix', text: '<p onclick=x>flour</p><script>1</script>', extra: 1 }, { heading: 'Bake' }],
  });
  assert.deepEqual(Object.keys(ok.value.steps[0]).sort(), ['heading', 'photo', 'text']);
  assert.doesNotMatch(ok.value.steps[0].text, /script|onclick/);
  assert.equal(
    (await call('/collections/posts/items', 'POST', { value: { title: 'x', steps: [1, 2, 3, 4].map((n) => ({ heading: String(n) })) } }))
      .status,
    400,
  );
  assert.equal((await call('/collections/posts/items', 'POST', { value: { title: 'x', steps: 'nope' } })).status, 400);
  const blank = await call('/collections/posts/items', 'POST', { value: { title: 'x', steps: [{ heading: '' }] } });
  assert.match(
    (await call(`/collections/posts/items/${blank.data.id}/publish`, 'POST', { rev: 1 })).data.error,
    /Heading is required in every Steps/,
  );
  assert.equal((await cms.find('posts')).items[0].steps.length, 2);
  assert.equal((await cms.find('posts', { search: 'flour' })).total, 1);
});

test('relations: checked, expanded, filtered', async (t) => {
  const { cms, call, add } = await setup(t);
  const ann = await add('authors', { name: 'Ann' });
  const draftAuthor = await add('authors', { name: 'Draft Dan' }, false);
  const t1 = await add('tags', { label: 'bread' }),
    t2 = await add('tags', { label: 'cake' });
  assert.equal((await call('/collections/posts/items', 'POST', { value: { title: 'x', author: 'not-an-id' } })).status, 400);
  const ghost = await call('/collections/posts/items', 'POST', { value: { title: 'x', author: 'a'.repeat(24) } });
  assert.match((await call(`/collections/posts/items/${ghost.data.id}/publish`, 'POST', { rev: 1 })).data.error, /no longer exists/);
  const p1 = await add('posts', { title: 'One', author: ann.id, tags: [t1.id, t2.id, t1.id] });
  await add('posts', { title: 'Two', author: draftAuthor.id });
  await add('posts', { title: 'Three' });
  assert.equal(p1.value.tags.length, 2);
  const plain = (await cms.find('posts', { where: { author: ann.id } })).items;
  assert.deepEqual([plain.length, plain[0].author], [1, ann.id]);
  const full = (await cms.find('posts', { expand: 'author,tags', sort: 'title' })).items;
  assert.deepEqual(
    full.map((p) => p.author?.name ?? null),
    ['Ann', null, null],
  );
  assert.deepEqual(full[0].tags.map((x) => x.label).sort(), ['bread', 'cake']);
  assert.equal(full[0].author.createdAt > 0 && full[0].author.draft === undefined, true);
  assert.equal((await cms.findBySlug('posts', p1.slug, { expand: 'author' })).author.name, 'Ann');
  assert.equal((await call(`/public/posts/${p1.slug}?expand=author`)).data.author.name, 'Ann');
  assert.equal((await call('/public/posts?expand=title')).status, 400);
  // Several values: any of them. A relation to several items matches when it holds any of the ids.
  const p4 = await add('posts', { title: 'Four', author: ann.id, tags: [t2.id] });
  const titles = (r) => r.items.map((p) => p.title).sort();
  assert.deepEqual(titles(await cms.find('posts', { where: { author: [ann.id, draftAuthor.id] } })), ['Four', 'One', 'Two']);
  assert.deepEqual(titles(await cms.find('posts', { where: { tags: t1.id } })), ['One']);
  assert.deepEqual(titles(await cms.find('posts', { where: { tags: [t1.id, t2.id] } })), ['Four', 'One']);
  assert.deepEqual(titles(await cms.find('posts', { where: { tags: t2.id, title: ['Four', 'Three'] } })), ['Four']);
  const byUrl = (await call(`/public/posts?where.tags=${t1.id}&where.tags=${t2.id}&sort=title`)).data;
  assert.deepEqual([byUrl.total, byUrl.items.map((p) => p.title)], [2, ['Four', 'One']]);
  assert.equal((await call('/public/posts?where.tags=nothing')).data.total, 0);
  assert.equal((await call('/public/posts?sort=tags')).status, 400); // filtered by, never sorted by
  assert.equal((await call(`/public/posts?${Array.from({ length: 51 }, (_, i) => `where.title=${i}`).join('&')}`)).status, 400);
  // A change to the item's links is picked up by the index.
  const changed = await call(`/collections/posts/items/${p4.id}`, 'PUT', { value: { title: 'Four', tags: [t1.id] }, rev: p4.rev });
  await call(`/collections/posts/items/${p4.id}/publish`, 'POST', { rev: changed.data.rev });
  assert.deepEqual(titles(await cms.find('posts', { where: { tags: t1.id } })), ['Four', 'One']);
  // Rendered on the server as well as by the page script.
  const html =
    '<ul data-cms-collection="posts" data-cms-sort="title" data-cms-where="tags=' +
    t1.id +
    '&tags=' +
    t2.id +
    '"><template><li data-field="title"></li></template></ul>';
  const out = (await cms.renderPage(`<html><head><title>x</title></head><body>${html}</body></html>`, { url: '/' })).html;
  assert.match(out, />Four<\/li>/);
  assert.match(out, />One<\/li>/);
  assert.doesNotMatch(out, />Two<\/li>/);
});

test('richer text is kept; embeds only when switched on, and only from known players', async (t) => {
  const html =
    '<figure><img src="https://x.test/a.png" alt="a"><figcaption>Cap</figcaption></figure><table><tr><th colspan="2">H</th></tr><tr><td>1</td><td>2</td></tr></table><p style="text-align:center;position:fixed">c</p><hr>';
  const embeds =
    '<iframe src="https://www.youtube-nocookie.com/embed/abc" width="560"></iframe><iframe src="https://evil.test/x"></iframe><iframe src="//www.youtube.com/embed/x"></iframe><iframe src="javascript:alert(1)"></iframe>';
  const off = await setup(t);
  const a = (await off.call('/entries/r', 'PUT', { type: 'rich', value: html + embeds, rev: 0 })).data.value;
  assert.match(a, /<figure><img[^>]*><figcaption>Cap<\/figcaption><\/figure>/);
  assert.match(a, /<th colspan="2">H<\/th>/);
  assert.match(a, /style="text-align:center"/);
  assert.doesNotMatch(a, /position|iframe/);
  const on = await setup(t, { richText: { embeds: true } });
  const b = (await on.call('/entries/r', 'PUT', { type: 'rich', value: embeds, rev: 0 })).data.value;
  assert.equal(b.match(/<iframe/g).length, 1);
  assert.match(b, /src="https:\/\/www.youtube-nocookie.com\/embed\/abc"/);
  assert.match(b, /sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"/);
  assert.doesNotMatch(b, /evil|javascript|\/\/www\.youtube\.com/);
  const item = await on.add('posts', { title: 'v', body: embeds });
  assert.equal(item.value.body.match(/<iframe/g).length, 1);
});

test('preview links show drafts to people without accounts', async (t) => {
  const { cms, call, add, as } = await setup(t);
  const post = await add('posts', { title: 'Live title' });
  await call(`/collections/posts/items/${post.id}`, 'PUT', { value: { title: 'Draft title' }, rev: post.rev + 1 }).then(
    async (r) =>
      r.status === 200 ||
      call(`/collections/posts/items/${post.id}`, 'PUT', {
        value: { title: 'Draft title' },
        rev: (await call(`/collections/posts/items/${post.id}`)).data.rev,
      }),
  );
  await add('posts', { title: 'Unpublished idea' }, false);
  // A preview link shows the page drafts of the person who made it.
  as('editor');
  await call('/entries/home', 'PUT', { type: 'text', value: 'Draft home', rev: 0 });
  const PAGE =
    '<head><title>T</title></head><body><h1 data-cms="home">x</h1><ul data-cms-collection="posts" data-cms-sort="title"><template><li data-field="title"></li></template></ul></body>';

  as('read-only-nobody');
  as(null);
  assert.equal((await call('/previews', 'POST', { hours: 24 })).status, 401);
  as('editor');
  assert.equal((await call('/previews', 'POST', { hours: 999 })).status, 400);
  const { token } = (await call('/previews', 'POST', { hours: 1 })).data;
  as(null);
  const normal = (await cms.renderPage(PAGE, { url: '/' })).html;
  assert.doesNotMatch(normal, /Draft|Unpublished/);
  assert.match(normal, /Live title/);
  const shown = await cms.renderPage(PAGE, { url: `/?cms-preview=${token}` });
  assert.equal(shown.preview, true);
  assert.match(shown.html, /Draft home/);
  assert.match(shown.html, /Draft title/);
  assert.match(shown.html, /Unpublished idea/);
  assert.match(shown.html, /name="robots" content="noindex"/);
  for (const bad of ['x', token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a'), '../x', 'a'.repeat(40)]) {
    assert.doesNotMatch((await cms.renderPage(PAGE, { url: `/?cms-preview=${bad}` })).html, /Draft|Unpublished/, bad);
  }
  assert.equal((await call(`/public/posts?preview=${token}`)).data.total, 2);
  assert.equal((await call(`/public/posts?preview=nope`)).data.total, 1);
  assert.equal((await call(`/content?preview=${token}`)).data.home.value, 'Draft home');
  assert.equal((await call(`/public/posts/${post.slug}?preview=${token}`)).data.title, 'Draft title');
  // Drafts are never kept by browsers or checked against a kept copy.
  for (const path of [`/public/posts?preview=${token}`, `/content?preview=${token}`, `/public/posts/${post.slug}?preview=${token}`]) {
    const res = await cms.handle(new Request(`${ORIGIN}/cms/api${path}`));
    assert.deepEqual([res.headers.get('cache-control'), res.headers.get('etag')], ['no-store', null], path);
  }
  as('publisher');
  await call('/previews', 'DELETE');
  as(null);
  assert.doesNotMatch((await cms.renderPage(PAGE, { url: `/?cms-preview=${token}` })).html, /Draft home/);
});

test('templates reach into related items and repeatable blocks', async () => {
  const { renderHtml } = await import('../src/render.js');
  const item = { title: 'Hi', author: { name: 'Ann <b>' }, blocks: [{ heading: 'One' }, { heading: 'Two' }], __proto__: null };
  const html =
    '<div data-cms-item="posts"><h1 data-field="title"></h1><p data-field="author.name"></p><i data-field="author.__proto__.x"></i>' +
    '<ul data-field="blocks"><template><li data-field="heading"></li></template></ul></div>';
  const out = await renderHtml(html, { content: {}, item: async () => item, listItems: async () => [], locale: 'en' }, {});
  assert.match(out, /<p data-field="author.name">Ann &lt;b&gt;<\/p>/);
  assert.match(out, /<li data-field="heading">One<\/li><li data-field="heading">Two<\/li>/);
  assert.match(out, /<template><li data-field="heading"><\/li><\/template><li/);
  assert.doesNotMatch(out, /data-field="author.__proto__.x">[^<]/);
});

test('a text field is never shown as HTML, even when a template marks it rich', async (t) => {
  const { cms, add } = await setup(t);
  const evil = '<img src=x onerror=alert(1)>';
  const author = await add('authors', { name: evil, bio: '<p><b>Real bio</b></p>' });
  await add('posts', {
    title: evil,
    body: '<p><em>Body</em></p>',
    author: author.id,
    steps: [{ heading: evil, text: '<p><i>Step</i></p>' }],
  });
  const page =
    '<div data-cms-collection="posts" data-cms-expand="author"><template><article>' +
    '<h1 data-field="title" data-field-type="rich"></h1><div data-field="body" data-field-type="rich"></div>' +
    '<p data-field="author.name" data-field-type="rich"></p><p data-field="author.bio" data-field-type="rich"></p>' +
    '<ol data-field="steps"><template><li><b data-field="heading" data-field-type="rich"></b><span data-field="text" data-field-type="rich"></span></li></template></ol>' +
    '</article></template></div>';
  const { html } = await cms.renderPage(page, { url: '/' });
  assert.doesNotMatch(html, /<img/);
  assert.equal((html.match(/&lt;img src=x onerror=alert\(1\)&gt;/g) ?? []).length, 3);
  // Real rich fields (top level, related item, list entry) are still HTML.
  assert.match(html, /<em>Body<\/em>/);
  assert.match(html, /<b>Real bio<\/b>/);
  assert.match(html, /<i>Step<\/i>/);
  // The page script gets the same list of rich fields from the public API.
  const res = await cms.handle(new Request(`${ORIGIN}/cms/api/public/posts`));
  assert.deepEqual(res.headers.get('x-contentment-rich').split(',').sort(), ['author.bio', 'body', 'steps.text']);
});

test('values never land unescaped in raw-text elements, and head tags go in the right place', async () => {
  const { renderHtml } = await import('../src/render.js');
  const { scanHtml } = await import('../src/scan.js');
  const evil = { type: 'text', value: '</iframe><b id=x>live</b>' };
  for (const tag of ['iframe', 'xmp', 'noembed', 'noframes', 'plaintext', 'noscript']) {
    const html = `<${tag} data-cms="k">fallback</${tag}><div data-cms-item="posts"><${tag} data-field="title">f</${tag}></div>`;
    const out = await renderHtml(
      html,
      { content: { k: evil }, item: async () => ({ title: evil.value }), listItems: async () => [], locale: 'en' },
      {},
    );
    assert.doesNotMatch(out, /<b id=x>/, tag);
    const problems = scanHtml([{ file: 'a.html', html }], null).problems ?? scanHtml([{ file: 'a.html', html }], null);
    assert.ok(JSON.stringify(problems).includes(`data-cms on <${tag}>`), tag);
  }
  // Lower-casing İ makes it longer: the meta tags must still go just before </head>.
  const page = '<html><head><title>İİİİ</title></head><body></body></html>';
  const out = await renderHtml(
    page,
    { content: {}, item: async () => null, listItems: async () => [], locale: 'en' },
    { title: 'T', description: 'D' },
  );
  assert.match(out, /<meta[^>]*>\n<\/head>/);
  assert.doesNotMatch(out, /<\/he<|<\/hea</);
});

test('renderPage edge cases: implicitly closed tags, <title data-cms>, structured data, odd fields', async () => {
  const { renderHtml } = await import('../src/render.js');
  const d = {
    content: { a: { type: 'text', value: 'A!' }, t: { type: 'text', value: 'T!' } },
    item: async () => ({ title: 'x', author: { id: '1', name: 'Ann' } }),
    listItems: async () => [],
    locale: 'en',
  };
  assert.equal(await renderHtml('<div><p data-cms="a">x<p>y</div>', d, {}), '<div><p data-cms="a" data-cms-rendered>A!</p><p>y</div>');
  assert.equal(await renderHtml('<ul><li data-cms="a">x<li>y</ul>', d, {}), '<ul><li data-cms="a" data-cms-rendered>A!</li><li>y</ul>');
  const titled = await renderHtml('<html><head><title data-cms="t">old</title></head><body></body></html>', d, { title: 'SEO' });
  assert.match(titled, /<title data-cms="t" data-cms-rendered>T!<\/title><meta property="og:title"/);
  assert.equal(titled.match(/<title/g).length, 1);
  const ld = await renderHtml(
    '<html><head><script type="application/ld+json">{"@type":"BlogPosting"}</script><script type="application/ld+json">{"@type":"Organization"}</script></head><body></body></html>',
    d,
    { jsonld: [{ '@type': 'BlogPosting', headline: 'h' }] },
  );
  assert.equal(ld.match(/BlogPosting/g).length, 1);
  assert.match(ld, /"headline":"h"/);
  assert.match(ld, /Organization/, 'other structured data is kept');
  const odd = await renderHtml(
    '<div data-cms-item="posts"><a data-cms-href="/x/{constructor}/{title}"></a><span data-field="author"></span></div>',
    d,
    {},
  );
  assert.match(odd, /href="\/x\/\/x"/);
  assert.match(odd, /<span data-field="author"><\/span>/);
});
