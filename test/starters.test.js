import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { BUILT_IN, defineStarters } from '../src/core/starters.js';

test('page starters: the built-in layouts, templates publishers save, and who may do what', async (t) => {
  const { api, as, cms } = await setup(t, {});
  const first = (await api('GET', '/page-starters')).data;
  assert.deepEqual(
    first.starters.map((s) => s.name),
    ['Text page', 'About', 'Landing page', 'Questions and answers'],
  );
  assert.deepEqual(first.saved, []);

  const body = [{ type: 'text', html: '<h2>Opening times</h2><p>Mon to Fri</p><script>alert(1)</script>' }, { type: 'divider' }];
  const saved = await api('POST', '/page-starters', { name: '  Opening times ', description: 'For each shop', body });
  assert.equal(saved.status, 201);
  assert.equal(saved.data.name, 'Opening times');
  assert.doesNotMatch(JSON.stringify(saved.data.body), /script/); // cleaned like page content
  assert.deepEqual(
    (await api('GET', '/page-starters')).data.saved.map((s) => s.name),
    ['Opening times'],
  );

  for (const bad of [
    { name: '', body },
    { name: 'x'.repeat(81), body },
    { name: 'Empty', body: [] },
    { name: 'Odd', body: [{ type: 'rocket' }] },
  ])
    assert.equal((await api('POST', '/page-starters', bad)).status, 400, JSON.stringify(bad));

  // Editors start pages from them but do not save or delete them.
  const editor = await as('editor');
  assert.equal((await editor('GET', '/page-starters')).status, 200);
  assert.equal((await editor('POST', '/page-starters', { name: 'Mine', body })).status, 403);
  assert.equal((await editor('DELETE', `/page-starters/${saved.data.id}`)).status, 403);

  // Saved templates go with exports.
  const lines = [];
  for await (const l of cms.exportBundle()) lines.push(l);
  assert.ok(lines.some((l) => l.includes('"k":"starters/')));
  const other = await setup(t, {});
  await other.cms.importBundle(() => lines);
  assert.deepEqual(
    (await other.api('GET', '/page-starters')).data.saved.map((s) => s.name),
    ['Opening times'],
  );

  assert.equal((await api('DELETE', `/page-starters/${saved.data.id}`)).status, 200);
  assert.equal((await api('DELETE', `/page-starters/${saved.data.id}`)).status, 404);
});

test('pages.starters in code replaces the built-in layouts, and is checked', async (t) => {
  const starters = [{ name: 'Shop', description: 'A shop page', body: [{ type: 'text', html: '<p>Hello</p>' }] }];
  const { api } = await setup(t, { pages: { starters } });
  assert.deepEqual(
    (await api('GET', '/page-starters')).data.starters.map((s) => [s.id, s.name]),
    [['code-0', 'Shop']],
  );
  const none = await setup(t, { pages: { starters: false } });
  assert.deepEqual((await none.api('GET', '/page-starters')).data.starters, []);
  assert.throws(() => defineStarters([{ name: '', body: [] }]), /name/);
  assert.throws(() => defineStarters([{ name: 'A', body: [] }]), /at least one block/);
  assert.throws(() => defineStarters([{ name: 'A', body: [{ type: 'rocket' }] }]), /body/);
  // The built-in ones are valid page content.
  for (const st of BUILT_IN) assert.deepEqual(defineStarters([st])[0].body.length, st.body.length);
});
