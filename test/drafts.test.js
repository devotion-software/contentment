import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

test('your own draft comes with what is live, to compare the two', async (t) => {
  const { api, page, as } = await setup(t, {}, 'publisher');
  // Never published: live is null.
  const first = await api('PUT', '/entries/home.new', { type: 'text', value: 'Hello', rev: 0 });
  assert.equal(first.data.live, null);
  assert.equal(first.data.value, 'Hello');

  await page('home.title', 'text', 'Hello');
  const live = (await api('GET', '/entries?keys=home.title')).data[0];
  assert.equal(live.live, undefined, 'no draft of your own: nothing to compare');
  const edited = await api('PUT', '/entries/home.title', { type: 'text', value: 'Hello there', rev: live.rev });
  assert.equal(edited.data.value, 'Hello there');
  assert.equal(edited.data.live, 'Hello');

  // Someone else sees what is live, not your draft and not a comparison.
  const other = await (await as('editor'))('GET', '/entries?keys=home.title');
  assert.equal(other.data[0].value, 'Hello');
  assert.equal(other.data[0].live, undefined);

  // Publishing only some changes leaves the others as drafts.
  await page('home.intro', 'text', 'Intro');
  const intro = await api('PUT', '/entries/home.intro', {
    type: 'text',
    value: 'New intro',
    rev: (await api('GET', '/entries?keys=home.intro')).data[0].rev,
  });
  assert.equal((await api('POST', '/entries/home.title/publish', { rev: edited.data.rev })).status, 200);
  const after = Object.fromEntries((await api('GET', '/entries?keys=home.title,home.intro')).data.map((e) => [e.key, e]));
  assert.equal(after['home.title'].mine, false);
  assert.equal(after['home.title'].value, 'Hello there');
  assert.equal(after['home.intro'].mine, true);
  assert.equal(after['home.intro'].rev, intro.data.rev);
});
