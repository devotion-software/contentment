import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ORIGIN } from './helpers.js';
import { parseCsv, toCsv } from '../src/csv.js';

const COLLECTIONS = {
  products: {
    fields: {
      title: { type: 'text', required: true },
      price: 'number',
      inStock: 'boolean',
      kind: { type: 'select', options: ['bread', 'cake'] },
      body: 'rich',
      photo: 'image',
    },
  },
};

test('CSV cells survive quotes, commas, line breaks and formula protection', () => {
  const rows = [
    ['a', 'b,c', 'say "hi"'],
    ['line\nbreak', '=SUM(A1)', '-3'],
  ];
  const text = toCsv(rows);
  assert.match(text, /'=SUM\(A1\)/);
  assert.deepEqual(parseCsv(text), [
    ['a', 'b,c', 'say "hi"'],
    ['line\nbreak', "'=SUM(A1)", "'-3"],
  ]);
  assert.throws(() => parseCsv('"open'), /never closed/);
});

test('a collection exports to CSV and imports back as drafts, checked like the API', async (t) => {
  const { cms, api } = await setup(t, { collections: COLLECTIONS });
  const { csrf } = await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`))).json();
  const call = (path, body) =>
    cms.handle(
      new Request(`${ORIGIN}/cms/api${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { origin: ORIGIN, 'x-csrf-token': csrf, 'content-type': 'text/csv' },
        body,
      }),
      { ip: '1.1.1.1' },
    );
  const made = (
    await api('POST', '/collections/products/items', {
      value: {
        title: 'Rye',
        price: 4.5,
        inStock: true,
        kind: 'bread',
        body: '<p>Dark <script>x</script></p>',
        photo: { src: '/a.png', alt: 'A' },
      },
    })
  ).data;
  const res = await call('/collections/products/export.csv');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /products\.csv/);
  const table = parseCsv(await res.text());
  assert.deepEqual(table[0], ['id', 'slug', 'status', 'title', 'price', 'inStock', 'kind', 'body', 'photo']);
  assert.deepEqual(table[1].slice(0, 7), [made.id, 'rye', 'unpublished', 'Rye', '4.5', 'true', 'bread']);

  // The same file again adds nothing; a new row is checked first, then added as a draft.
  const csv = toCsv([...table, ['', '', '', 'Seeded loaf', '5', 'yes', 'bread', '<p>Hi<img src=x onerror=alert(1)></p>', '/b.png']]);
  const dry = await (await call('/collections/products/import?dryRun=1', csv)).json();
  assert.deepEqual([dry.added, dry.skipped.length, dry.errors.length], [1, 1, 0]);
  assert.equal((await api('GET', '/collections/products/items')).data.total, 1);
  const done = await (await call('/collections/products/import', csv)).json();
  assert.equal(done.added, 1);
  const { items } = (await api('GET', '/collections/products/items')).data;
  const seeded = items.find((i) => i.slug === 'seeded-loaf');
  assert.equal(seeded.status, 'unpublished');
  assert.deepEqual([seeded.value.price, seeded.value.inStock, seeded.value.photo.src], [5, true, '/b.png']);
  assert.doesNotMatch(seeded.value.body, /onerror/);

  // One bad row stops the whole file.
  const bad = toCsv([
    ['title', 'kind', 'price'],
    ['Good', 'cake', '1'],
    ['Bad', 'pie', 'x'],
  ]);
  const report = await (await call('/collections/products/import', bad)).json();
  assert.equal(report.added, 0);
  assert.equal(report.errors[0].row, 3);
  assert.equal((await api('GET', '/collections/products/items')).data.total, 2);
  assert.equal((await call('/collections/products/import', 'nothing,here\n')).status, 400);
});
