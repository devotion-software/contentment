import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createCMS } from '../src/index.js';
import { setup } from './helpers.js';

const SECRET = 'x'.repeat(24);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A receiver that records what it gets; `down` makes it answer 500. */
async function receiver(t) {
  const got = [];
  const state = { down: false };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (state.down) {
        res.statusCode = 500;
        return res.end();
      }
      got.push(JSON.parse(body));
      res.end('ok');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}/hook`, got, state };
}

/** Another server of the same site: same store, same settings. */
function sibling(t, storage, options) {
  const cms = createCMS({ storage, cacheMs: 0, auth: { getUser: () => null }, ...options });
  t.after(() => cms.close());
  return cms;
}

const collections = { posts: { fields: { title: 'text' }, seo: { url: '/blog/{slug}' } } };

test('a scheduled publication sends "published" once, when it goes live', async (t) => {
  const hook = await receiver(t);
  const seen = [];
  const options = { webhooks: [{ url: hook.url, secret: SECRET }], onPublish: (e) => seen.push(e), collections };
  const { cms, api, storage } = await setup(t, options);
  const other = sibling(t, storage, options);

  const saved = await api('PUT', '/entries/home.title', { type: 'text', value: 'Soon', rev: 0 });
  const made = await api('POST', '/collections/posts/items', { value: { title: 'Later' } });
  const at = Date.now() + 2000;
  assert.equal((await api('POST', '/entries/home.title/publish', { rev: saved.data.rev, at })).status, 200);
  assert.equal((await api('POST', `/collections/posts/items/${made.data.id}/publish`, { rev: made.data.rev, at })).status, 200);
  await cms.settleWebhooks();
  assert.equal(hook.got.length, 0, 'nothing is sent when it is scheduled');
  assert.equal(await cms.sendDue(), 0, 'nor before its time');

  await sleep(at - Date.now() + 100);
  // Both servers check at once: each publication is still announced only once.
  const sent = await Promise.all([cms.sendDue(), other.sendDue()]);
  await Promise.all([cms.settleWebhooks(), other.settleWebhooks()]);
  assert.equal(sent[0] + sent[1], 2);
  assert.deepEqual(hook.got.map((e) => [e.event, e.kind, e.scheduled]).sort(), [
    ['published', 'item', true],
    ['published', 'page', true],
  ]);
  const item = hook.got.find((e) => e.kind === 'item');
  assert.deepEqual([item.collection, item.id, item.url, item.by], ['posts', made.data.id, `/blog/${item.slug}`, 'p@x.test']);
  assert.equal(hook.got.find((e) => e.kind === 'page').key, 'home.title');
  assert.equal(seen.length, 2, 'onPublish runs once for each, on the server that sent it');

  assert.equal(await cms.sendDue(), 0);
  assert.equal(await other.sendDue(), 0);
  assert.equal(hook.got.length, 2, 'never twice');
});

test('a cancelled or unpublished scheduled publication sends nothing', async (t) => {
  const hook = await receiver(t);
  const { cms, api } = await setup(t, { webhooks: [{ url: hook.url, secret: SECRET }], collections });
  const at = Date.now() + 2000;

  const saved = await api('PUT', '/entries/home.title', { type: 'text', value: 'Never', rev: 0 });
  const later = await api('POST', '/entries/home.title/publish', { rev: saved.data.rev, at });
  const [scheduled] = later.data.scheduled;
  assert.equal((await api('DELETE', `/entries/home.title/scheduled/${scheduled.id}`)).status, 200);

  const made = await api('POST', '/collections/posts/items', { value: { title: 'Gone' } });
  const pub = await api('POST', `/collections/posts/items/${made.data.id}/publish`, { rev: made.data.rev, at });
  // A new item that is only scheduled is listed, with its title, so it can be found and cancelled or deleted.
  const listed = await api('GET', '/collections/posts/items');
  assert.deepEqual(
    listed.data.items.map((i) => [i.value?.title, i.status, i.scheduled.length]),
    [['Gone', 'unpublished', 1]],
  );
  const gone = await api('DELETE', `/collections/posts/items/${made.data.id}`, { rev: pub.data.rev });
  assert.equal(gone.status, 200, JSON.stringify(gone.data));

  await sleep(at - Date.now() + 100);
  assert.equal(await cms.sendDue(), 0);
  await cms.settleWebhooks();
  assert.deepEqual(hook.got, []);
});

test('a failed delivery is kept, and another server sends it after a restart', async (t) => {
  const hook = await receiver(t);
  hook.state.down = true;
  const logs = [];
  t.mock.method(console, 'error', (...a) => logs.push(a.join(' ')));
  const options = { webhooks: [{ url: hook.url, secret: SECRET }] };
  const { cms, page, storage } = await setup(t, options);

  await page('home.title', 'text', 'Hello');
  assert.equal(hook.got.length, 0);
  assert.ok(logs.some((l) => l.includes('will retry')));
  // The server stops before its own retry.
  await cms.close();

  hook.state.down = false;
  const next = sibling(t, storage, options);
  await sleep(1100); // the first retry waits a second
  await next.sendDue();
  await next.settleWebhooks();
  assert.deepEqual(
    hook.got.map((e) => [e.event, e.key]),
    [['published', 'home.title']],
  );
  await next.sendDue();
  assert.equal(hook.got.length, 1, 'sent once');
  assert.ok(!logs.join('\n').includes(SECRET), 'the secret is never logged');
});

test('a site without webhooks keeps no records for them', async (t) => {
  const { cms, api, storage } = await setup(t, {});
  const saved = await api('PUT', '/entries/home.title', { type: 'text', value: 'Soon', rev: 0 });
  await api('POST', '/entries/home.title/publish', { rev: saved.data.rev, at: Date.now() + 60_000 });
  assert.equal(await cms.sendDue(), 0);
  const { createStorage } = await import('../src/storage.js');
  const store = createStorage(storage);
  assert.deepEqual([...(await store.list('webhooks/due/')), ...(await store.list('webhooks/retry/'))], []);
  await store.close?.();
});
