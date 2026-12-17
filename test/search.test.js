// The dashboard's search on a database: the index narrows it down (drafts included), and each person still sees only
// what is theirs to see.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setup } from './helpers.js';

test('on a database, the dashboard search asks the index, drafts included, and still shows each person only their own', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  const file = join(dir, 'cms.db');
  t.after(() => rmSync(dir, { recursive: true }));
  const collections = { posts: { fields: { title: { type: 'text', required: true }, body: 'rich' } } };
  const { api, as } = await setup(t, { collections, storage: { type: 'sqlite', file } });
  const editor = await as('editor');
  const items = '/collections/posts/items';
  const search = async (who, term) => (await who('GET', `${items}?search=${encodeURIComponent(term)}`)).data.items.map((i) => i.slug);
  const me = api;

  const hidden = (await api('POST', items, { value: { title: 'Sourdough' } })).data; // the publisher's own draft
  const rye = (await api('POST', items, { value: { title: 'Rye' } })).data;
  await api('POST', `${items}/${rye.id}/publish`, { rev: rye.rev });
  const latest = (await api('GET', `${items}/${rye.id}`)).data;
  await api('PUT', `${items}/${rye.id}`, { value: { title: 'Rye', body: '<p>With sesame seeds</p>' }, rev: latest.rev });

  assert.deepEqual(await search(me, 'sourdough'), [hidden.slug]);
  assert.deepEqual(await search(editor, 'sourdough'), [], 'another person’s unshared draft');
  assert.deepEqual(await search(me, 'sesame'), ['rye'], 'a draft saved after publishing is searchable at once');
  assert.deepEqual(await search(editor, 'sesame'), []);
  assert.deepEqual(await search(editor, 'rye'), ['rye']);

  // The answer comes from the index: change it there and the search follows.
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  db.prepare(`UPDATE contentment_items SET d = '' WHERE k LIKE 'items/posts/%'`).run();
  assert.deepEqual(await search(me, 'rye'), []);
  assert.equal((await search(me, '{')).length, 2, 'JSON punctuation is searched the long way, without the index');
  db.prepare(`UPDATE contentment_items SET d = '*' WHERE k LIKE 'items/posts/%'`).run();
  assert.deepEqual((await search(me, 'rye')).sort(), ['rye'], '"*" (too long to store) is checked item by item');

  // Discarding a draft updates the index too.
  const mine = (await api('GET', `${items}/${rye.id}`)).data;
  await api('POST', `${items}/${rye.id}/discard`, { rev: mine.rev });
  assert.deepEqual(await search(me, 'sesame'), []);
});

test('an index made before the dashboard searched it gets the new column and is rebuilt', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  const file = join(dir, 'cms.db');
  t.after(() => rmSync(dir, { recursive: true }));
  const collections = { posts: { fields: { title: { type: 'text', required: true } } } };
  const first = await setup(t, { collections, storage: { type: 'sqlite', file } });
  const made = (await first.api('POST', '/collections/posts/items', { value: { title: 'Barley' } })).data;
  await first.api('POST', `/collections/posts/items/${made.id}/publish`, { rev: made.rev });
  await first.cms.find('posts');
  await first.cms.close();

  // As an older version left it: no column, and an index hash from before.
  const db = new DatabaseSync(file);
  db.exec('ALTER TABLE contentment_items DROP COLUMN d');
  db.prepare(`UPDATE contentment SET body = ? WHERE k = 'schema/posts.json'`).run(Buffer.from('{"hash":"old"}'));
  db.close();
  const second = await setup(t, { collections, storage: { type: 'sqlite', file } });
  assert.deepEqual(
    (await second.api('GET', '/collections/posts/items?search=barley')).data.items.map((i) => i.slug),
    ['barley'],
  );
});
