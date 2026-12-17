import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';

const ORIGIN = 'https://site.test';
const PASS = 'correct horse battery';
const TEMPLATE = `<!doctype html><html><head><title>Site</title></head><body><nav>Menu</nav><main data-cms-page>old</main></body></html>`;

async function setup(pages = { template: TEMPLATE }, more = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-pages-'));
  const cms = createCMS({ storage: { type: 'file', dir }, pages, seo: { siteUrl: ORIGIN, siteName: 'Rescue' }, ...more });
  for (const role of ['publisher', 'editor']) await cms.createUser(`${role}@x.test`, PASS, role);
  const call = async (path, { method = 'GET', body, as } = {}) => {
    const headers = {};
    if (method !== 'GET') headers.origin = ORIGIN;
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (as) Object.assign(headers, { cookie: as.cookie, 'x-csrf-token': as.csrf });
    const res = await cms.handle(new Request(ORIGIN + path, { method, headers, body: body && JSON.stringify(body) }), { ip: '1.1.1.1' });
    if (!res) return null;
    const text = await res.text();
    return {
      status: res.status,
      headers: res.headers,
      text,
      data: (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : text,
    };
  };
  const login = async (role) => {
    const r = await call('/cms/api/login', { method: 'POST', body: { email: `${role}@x.test`, password: PASS } });
    const cookie = r.headers.getSetCookie()[0].split(';')[0];
    const me = await call('/cms/api/me', { as: { cookie } });
    return { cookie, csrf: me.data.csrf };
  };
  return { cms, call, login, done: async () => (await cms.close(), rmSync(dir, { recursive: true })) };
}

const ITEMS = '/cms/api/collections/site-pages/items';
const body = [{ type: 'text', html: '<p>We are <strong>volunteers</strong>.</p><script>alert(1)</script>' }];

test('pages: create, publish, serve, archive and delete', async () => {
  const { call, login, done } = await setup();
  const pub = await login('publisher');
  const ed = await login('editor');
  assert.equal(await call('/about-us'), null, 'nothing is served before a page exists');

  const made = await call(ITEMS, { method: 'POST', as: ed, body: { value: { title: 'About <us>', path: 'About-Us/', body } } });
  assert.equal(made.status, 201);
  assert.equal(made.data.value.path, '/about-us', 'addresses are tidied');
  assert.equal(await call('/about-us'), null, 'a draft is not served');

  const id = made.data.id;
  // The editor's new page is theirs alone until they ask for a review, which shows it to publishers.
  assert.equal((await call(`${ITEMS}/${id}`, { as: pub })).status, 404);
  assert.equal((await call(ITEMS, { as: pub })).data.items.length, 0);
  const asked = await call(`${ITEMS}/${id}/review`, { method: 'POST', as: ed, body: { rev: made.data.rev } });
  assert.equal(asked.status, 200);
  const seen = await call(`${ITEMS}/${id}`, { as: pub });
  assert.equal(seen.data.shared[0].by, 'editor@x.test');
  const published = await call(`${ITEMS}/${id}/publish`, {
    method: 'POST',
    as: pub,
    body: { rev: seen.data.shared[0].rev, from: 'editor@x.test' },
  });
  assert.equal(published.status, 200, JSON.stringify(published.data));
  const page = await call('/about-us/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(page.text, /<nav>Menu<\/nav>/, 'the template is kept');
  assert.match(page.text, /<title>About (&lt;|&#60;)us(&gt;|&#62;) \| Rescue<\/title>/);
  assert.match(page.text, /<h1[^>]*>About &lt;us&gt;<\/h1>/);
  assert.match(page.text, /<strong>volunteers<\/strong>/);
  assert.doesNotMatch(page.text, /<script>alert/);
  assert.doesNotMatch(page.text, />old</);
  assert.match((await call('/sitemap.xml')).text, /https:\/\/site\.test\/about-us/);
  assert.equal((await call('/about-us', { method: 'HEAD' })).status, 200);

  // A second page may not take the same address, nor the CMS's own.
  const twin = await call(ITEMS, { method: 'POST', as: pub, body: { value: { title: 'Twin', path: '/about-us', body: [] } } });
  const tried = await call(`${ITEMS}/${twin.data.id}/publish`, { method: 'POST', as: pub, body: { rev: twin.data.rev } });
  assert.equal(tried.status, 409);
  const cmsPath = await call(ITEMS, { method: 'POST', as: pub, body: { value: { title: 'Sneaky', path: '/cms', body: [] } } });
  assert.equal(
    (await call(`${ITEMS}/${cmsPath.data.id}/publish`, { method: 'POST', as: pub, body: { rev: cmsPath.data.rev } })).status,
    400,
  );
  for (const bad of ['/a.php', '/../etc', '/a b', '//evil.test']) {
    const r = await call(ITEMS, { method: 'POST', as: ed, body: { value: { title: 'Bad', path: bad, body: [] } } });
    assert.equal(r.status, 400, bad);
  }

  // Archiving stops serving the page and keeps its content.
  const live = await call(`${ITEMS}/${id}`, { as: pub });
  assert.equal((await call(`${ITEMS}/${id}/unpublish`, { method: 'POST', as: pub, body: { rev: live.data.rev } })).status, 200);
  assert.equal(await call('/about-us'), null);
  const archived = await call(`${ITEMS}/${id}`, { as: pub });
  assert.equal(archived.data.status, 'unpublished');
  assert.equal(archived.data.value.title, 'About <us>');

  // Deleting removes it for good.
  assert.equal((await call(`${ITEMS}/${id}`, { method: 'DELETE', as: pub, body: { rev: archived.data.rev } })).status, 200);
  assert.equal((await call(`${ITEMS}/${id}`, { as: pub })).status, 404);
  await done();
});

test('pages: default template, and the option is checked', async () => {
  const { call, login, done } = await setup(true);
  const pub = await login('publisher');
  const made = await call(ITEMS, { method: 'POST', as: pub, body: { value: { title: 'Home', path: '/', body } } });
  await call(`${ITEMS}/${made.data.id}/publish`, { method: 'POST', as: pub, body: { rev: made.data.rev } });
  const home = await call('/');
  assert.equal(home.status, 200);
  assert.match(home.text, /\/cms\/client\.js/);
  assert.match(home.text, /data-cms-item="site-pages"/);
  assert.equal(await call('/favicon.ico'), null);
  await done();
  assert.throws(() => createCMS({ pages: { template: '<main></main>' } }), /data-cms-page/);
  assert.throws(() => createCMS({ pages: true, collections: { 'site-pages': { fields: { title: 'text' } } } }), /rename/);
});

test('pages are built in, and frameworks can draw them themselves', async () => {
  // On without asking; a site's own collection of the same name keeps working (and goes without); false turns them off.
  assert.doesNotThrow(() => createCMS({ collections: { 'site-pages': { fields: { title: 'text' } } } }));
  assert.doesNotThrow(() => createCMS({ collections: { pages: { fields: { title: 'text' } } } }));

  const { cms, call, login, done } = await setup({ serve: false });
  const pub = await login('publisher');
  const collections = (await call('/cms/api/collections', { as: pub })).data;
  assert.ok(collections.find((c) => c.name === 'site-pages' && c.served));
  const made = await call(ITEMS, { method: 'POST', as: pub, body: { value: { title: 'Visit us', path: '/visit', body } } });
  await call(`${ITEMS}/${made.data.id}/publish`, { method: 'POST', as: pub, body: { rev: made.data.rev } });
  assert.equal(await call('/visit'), null, 'serve: false leaves the address to the site');
  const page = await cms.findPage('/visit/');
  assert.deepEqual([page.title, page.path], ['Visit us', '/visit']);
  assert.match(page.html, /<strong>volunteers<\/strong>/);
  assert.doesNotMatch(page.html, /<script/);
  assert.equal(await cms.findPage('/cms'), null);
  assert.equal(await cms.findPage('/nowhere'), null);

  // A preview link shows its maker's draft of the page.
  const live = await call(`${ITEMS}/${made.data.id}`, { as: pub });
  await call(`${ITEMS}/${made.data.id}`, {
    method: 'PUT',
    as: pub,
    body: { value: { ...live.data.value, title: 'Visit us soon' }, rev: live.data.rev },
  });
  const token = (await call('/cms/api/previews', { method: 'POST', as: pub, body: { hours: 1 } })).data.token;
  assert.equal((await cms.findPage('/visit', { draft: await cms.previewOk(token) })).title, 'Visit us soon');
  assert.equal((await cms.findPage('/visit')).title, 'Visit us');
  await done();

  const off = await setup(false);
  const admin = await off.login('publisher');
  assert.ok(!(await off.call('/cms/api/collections', { as: admin })).data.some((c) => c.name === 'site-pages'));
  await off.done();
});

test('hidden pages: publishers hide the site’s own pages from visitors, editors still see them', async () => {
  const { cms, call, login, done } = await setup(false);
  const pub = await login('publisher');
  const ed = await login('editor');
  const seo = { method: 'PUT', as: pub, body: { type: 'text', value: 'About' } };
  await call('/cms/api/entries/about.title', seo);
  await call('/cms/api/entries/about.title/publish', { method: 'POST', as: pub, body: {} });

  assert.equal(await call('/about'), null, 'not hidden: the site answers');
  assert.equal((await call('/cms/api/hidden', { method: 'POST', as: ed, body: { path: '/about' } })).status, 403, 'editors cannot hide');
  for (const path of ['/', '/cms/api/me', 'about', '/cms']) {
    const r = await call('/cms/api/hidden', { method: 'POST', as: pub, body: { path } });
    assert.equal(r.status, 400, `${path} cannot be hidden`);
  }
  const hid = await call('/cms/api/hidden', { method: 'POST', as: pub, body: { path: '/about/' } });
  assert.equal(hid.status, 201);
  assert.equal(hid.data.path, '/about');

  const visitor = await call('/about');
  assert.equal(visitor.status, 404, 'visitors get not found');
  assert.match(visitor.text, /Page not found/);
  assert.equal(visitor.headers.get('cache-control'), 'no-store');
  assert.equal((await call('/about?x=1')).status, 404, 'with a query string too');
  assert.equal(await call('/about', { as: ed }), null, 'signed-in editors still reach the page');
  assert.equal(await call('/about/team'), null, 'pages below it are not hidden');
  assert.equal(await cms.isHidden('/about'), true);
  assert.doesNotMatch((await call('/sitemap.xml')).text, /site\.test\/about</, 'left out of the sitemap');

  const list = await call('/cms/api/hidden', { as: ed });
  assert.deepEqual(
    list.data.map((h) => h.path),
    ['/about'],
  );
  assert.equal((await call(`/cms/api/hidden/${list.data[0].id}`, { method: 'DELETE', as: ed })).status, 403);
  assert.equal((await call(`/cms/api/hidden/${list.data[0].id}`, { method: 'DELETE', as: pub })).status, 200);
  assert.equal(await call('/about'), null, 'shown again');
  assert.equal(await cms.isHidden('/about'), false);
  await done();
});

test('pages in other languages: served under the prefix in that language, English where not translated', async () => {
  const { call, login, done } = await setup({ template: TEMPLATE }, { languages: ['en', 'fr'] });
  const pub = await login('publisher');
  const made = await call(ITEMS, { method: 'POST', as: pub, body: { value: { title: 'About us', path: '/about', body } } });
  await call(`${ITEMS}/${made.data.id}/publish`, { method: 'POST', as: pub, body: { rev: made.data.rev } });
  // Not translated yet: the French address shows the English page.
  let fr = await call('/fr/about');
  assert.equal(fr.status, 200);
  assert.match(fr.text, /<h1[^>]*>About us<\/h1>/);

  const tr = `${ITEMS}/${made.data.id}/translations/fr`;
  const saved = await call(tr, { method: 'PUT', as: pub, body: { value: { title: 'À propos' }, rev: 0 } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.match((await call('/fr/about')).text, /<h1[^>]*>About us<\/h1>/, 'a draft translation is not shown');
  await call(`${tr}/publish`, { method: 'POST', as: pub, body: { rev: saved.data.rev } });
  fr = await call('/fr/about');
  assert.match(fr.text, /<h1[^>]*>À propos<\/h1>/);
  assert.match(fr.text, /<title>À propos \| Rescue<\/title>/);
  assert.match(fr.text, /<strong>volunteers<\/strong>/, 'the untranslated body is the English one');
  assert.doesNotMatch(fr.text, /<script>alert/);
  assert.match((await call('/about')).text, /<h1[^>]*>About us<\/h1>/, 'English is unchanged');
  await done();
});
