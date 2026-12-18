import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ORIGIN } from './helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';
import { defineComments } from '../src/core/comments.js';

const real = Date.now;
const COLLECTIONS = { posts: { fields: { title: 'text' }, seo: { url: '/blog/{slug}' } }, notes: { fields: { title: 'text' } } };

async function site(t, comments = true) {
  const ctx = await setup(t, { collections: COLLECTIONS, seo: { siteUrl: ORIGIN }, comments });
  const made = (await ctx.api('POST', '/collections/posts/items', { value: { title: 'Rye bread' } })).data;
  await ctx.api('POST', `/collections/posts/items/${made.id}/publish`, { rev: made.rev });
  /** Posts a comment as a visitor's page script would: the form first (for its start time), then the comment. */
  const post = async (fields, { wait = true, ip = '203.0.113.9', slug = made.slug } = {}) => {
    const got = await (await ctx.cms.handle(new Request(`${ORIGIN}/cms/api/comments/posts/${slug}`))).json();
    if (wait) t.mock.method(Date, 'now', () => real() + 5000);
    const res = await ctx.cms.handle(
      new Request(`${ORIGIN}/cms/api/comments/posts/${slug}`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ cms_t: got.started, cms_page: '/blog/rye-bread', ...fields }),
      }),
      { ip },
    );
    if (wait) t.mock.restoreAll();
    return { status: res.status, data: await res.json() };
  };
  return { ...ctx, made, post };
}

test('visitors comment; nothing shows until a publisher approves it; values are escaped', async (t) => {
  const { cms, api, post, as } = await site(t);
  const good = { name: 'Ann <b>', email: 'ann@example.test', text: 'Lovely <script>alert(1)</script>\nbread' };
  const sent = await post(good);
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.equal(sent.data.pending, true);
  const page = () =>
    cms.renderPage('<html><head><title>P</title></head><body><section data-cms-comments="posts"></section></body></html>', {
      url: '/blog/rye-bread',
    });
  assert.match((await page()).html, /0 comments/);

  // Moderation: publishers, in the dashboard.
  const queue = (await api('GET', '/comments')).data;
  assert.deepEqual([queue.counts.pending, queue.comments[0].email, queue.comments[0].itemTitle], [1, 'ann@example.test', 'Rye bread']);
  const editor = await as('editor');
  assert.equal((await editor('GET', '/comments')).status, 403);
  const c = queue.comments[0];
  assert.equal((await api('PATCH', `/comments/posts/${c.id}`, { status: 'approved' })).status, 200);

  const html = (await page()).html;
  assert.match(html, /1 comment</);
  assert.match(html, /<strong class="cms-comment-name">Ann (&#60;|&lt;)b(&#62;|&gt;)<\/strong>/);
  assert.match(html, /Lovely (&#60;|&lt;)script(&#62;|&gt;)alert\(1\)(&#60;|&lt;)\/script(&#62;|&gt;)<br>bread/);
  assert.doesNotMatch(html, /ann@example\.test/);
  assert.match(html, /<form class="cms-comment-form" method="post" action="\/cms\/api\/comments\/posts\/rye-bread">/);
  const pub = await (await cms.handle(new Request(`${ORIGIN}/cms/api/comments/posts/rye-bread`))).json();
  assert.deepEqual(Object.keys(pub.comments[0]).sort(), ['at', 'id', 'name', 'text']);

  assert.equal((await api('DELETE', `/comments/posts/${c.id}`)).status, 200);
  assert.equal((await api('GET', '/comments?status=approved')).data.counts.approved, 0);
});

test('spam checks: the hidden box, a start time too recent, wrong fields and too many comments', async (t) => {
  const { api, post } = await site(t);
  const good = { name: 'Bo', email: 'bo@example.test', text: 'Nice' };
  // Bots are told it worked, and nothing is kept.
  assert.equal((await post({ ...good, cms_hp: 'x' })).status, 200);
  assert.equal((await post(good, { wait: false })).status, 200);
  assert.equal((await post({ ...good, cms_t: 'made.up' })).status, 200);
  assert.equal((await api('GET', '/comments')).data.counts.pending, 0);
  const bad = await post({ name: '', email: 'nope', text: '' });
  assert.equal(bad.status, 400);
  assert.deepEqual(Object.keys(bad.data.errors).sort(), ['email', 'name', 'text']);
  assert.equal((await post(good, { slug: 'no-such-post' })).status, 404);
  // Five from one address in an hour.
  for (let i = 0; i < 5; i++) assert.equal((await post(good, { ip: '198.51.100.4' })).status, 200);
  assert.equal((await post(good, { ip: '198.51.100.4' })).status, 429);
});

test('comments: off unless asked for, never through tokens, and options are checked', async (t) => {
  const { api, as } = await site(t, false);
  assert.equal((await api('GET', '/comments')).data.enabled, false);
  void as;
  // Without moderation a comment shows at once.
  const open = await site(t, { collections: ['posts'], moderation: false });
  const sent = await open.post({ name: 'Cy', email: 'cy@example.test', text: 'Hello' });
  assert.equal(sent.data.pending, false);
  const shown = await (await open.cms.handle(new Request(`${ORIGIN}/cms/api/comments/posts/${open.made.slug}`))).json();
  assert.deepEqual(
    shown.comments.map((c) => c.text),
    ['Hello'],
  );
  const cols = new Map(Object.entries({ posts: { name: 'posts' } }));
  assert.throws(() => defineComments({ collections: ['nope'] }, cols), /no collection "nope"/);
  assert.throws(() => defineComments({ collections: ['posts'], maxLength: 5 }, cols), /maxLength/);
});

test("API tokens never reach comments: they hold visitors' personal details", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-comments-'));
  const cms = createCMS({ storage: { type: 'file', dir }, collections: COLLECTIONS, comments: true });
  t.after(async () => (await cms.close(), rmSync(dir, { recursive: true })));
  await cms.createUser('pub@x.test', 'correct horse battery', 'publisher');
  const call = (path, { method = 'GET', body, headers = {} } = {}) =>
    cms.handle(
      new Request(`${ORIGIN}/cms/api${path}`, {
        method,
        headers: { ...(method !== 'GET' && { origin: ORIGIN }), ...(body && { 'content-type': 'application/json' }), ...headers },
        body: body && JSON.stringify(body),
      }),
      { ip: '1.1.1.1' },
    );
  const login = await call('/login', { method: 'POST', body: { email: 'pub@x.test', password: 'correct horse battery' } });
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  const { csrf } = await (await call('/me', { headers: { cookie } })).json();
  const made = await call('/tokens', {
    method: 'POST',
    body: { name: 'robot', cap: 'publisher' },
    headers: { cookie, 'x-csrf-token': csrf },
  });
  assert.equal(made.status, 201);
  const { token } = await made.json();
  assert.equal((await call('/comments', { headers: { cookie } })).status, 200);
  assert.equal((await call('/comments', { headers: { authorization: `Bearer ${token}` } })).status, 403);
});

test('comments go with exports, checked on the way back in', async (t) => {
  const { cms, post } = await site(t);
  await post({ name: 'Di', email: 'di@example.test', text: 'Kept' });
  const lines = [];
  for await (const l of cms.exportBundle()) lines.push(l);
  assert.ok(lines.some((l) => l.includes('"k":"comments/posts/')));
  const fresh = await setup(t, { collections: COLLECTIONS, seo: { siteUrl: ORIGIN }, comments: true });
  await fresh.cms.importBundle(() => lines);
  const queue = (await fresh.api('GET', '/comments')).data;
  assert.deepEqual(
    queue.comments.map((c) => [c.name, c.text, c.status]),
    [['Di', 'Kept', 'pending']],
  );
  // A tampered comment is refused.
  const bad = lines.map((l) => (l.includes('"k":"comments/posts/') ? l.replace('"status":"pending"', '"status":"shown"') : l));
  const third = await setup(t, { collections: COLLECTIONS, seo: { siteUrl: ORIGIN }, comments: true });
  await assert.rejects(third.cms.importBundle(() => bad));
});
