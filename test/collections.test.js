import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';

const ORIGIN = 'https://site.test';
const OTHER = process.env.TEST_STORAGE && JSON.parse(process.env.TEST_STORAGE);
const COLLECTIONS = {
  products: {
    fields: {
      name: { type: 'text', required: true },
      price: 'number',
      featured: 'boolean',
      released: 'date',
      category: { type: 'select', options: ['bread', 'cake'] },
      description: 'rich',
      photo: 'image',
    },
  },
};

async function setup(t, collections = COLLECTIONS) {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  const id = dir.slice(-6);
  const storage = !OTHER
    ? { type: 'file', dir }
    : OTHER.type === 's3'
      ? { ...OTHER, prefix: `run/${id}` }
      : { ...OTHER, table: `c_${id}`, file: join(dir, 'cms.db') };
  let role = 'publisher';
  const make = (cols) =>
    createCMS({ storage, cacheMs: 0, collections: cols, auth: { getUser: () => (role ? { id: 1, email: 'p@x.test', role } : null) } });
  const open = [make(collections)];
  t.after(async () => {
    for (const c of open) await c.close();
    rmSync(dir, { recursive: true });
  });
  let cms = open[0];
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
  const items = '/collections/products/items';
  const add = async (value, publish = true) => {
    const made = await call(items, 'POST', { value });
    assert.equal(made.status, 201, JSON.stringify(made.data));
    if (publish) assert.equal((await call(`${items}/${made.data.id}/publish`, 'POST', { rev: made.data.rev })).status, 200);
    return made.data;
  };
  return {
    call,
    add,
    items,
    get cms() {
      return cms;
    },
    as: (r) => {
      role = r;
    },
    reopen: (cols) => {
      cms = make(cols);
      open.push(cms);
    },
  };
}
const names = (r) => r.items.map((i) => i.name);

test('filtering, sorting, searching and paging', async (t) => {
  const { cms, add, call } = await setup(t);
  await add({
    name: 'Sourdough',
    price: 4.5,
    category: 'bread',
    featured: true,
    description: '<p>Slow <b>fermented</b> &amp; crusty</p>',
    released: '2026-02-01',
  });
  await add({ name: 'brownie', price: 3, category: 'cake', description: '<p>100% cocoa_rich!</p>' });
  await add({ name: 'Rye', price: 5, category: 'bread', featured: false, released: '2025-12-01' });
  await add({ name: 'Mystery' });
  await add({ name: 'Draft only', price: 1 }, false);
  const find = async (o) => names(await cms.find('products', o));
  assert.deepEqual(await find({ sort: 'price' }), ['brownie', 'Sourdough', 'Rye', 'Mystery']);
  assert.deepEqual(await find({ sort: '-price' }), ['Rye', 'Sourdough', 'brownie', 'Mystery']);
  assert.deepEqual(await find({ sort: 'name' }), ['brownie', 'Mystery', 'Rye', 'Sourdough']);
  assert.deepEqual((await find({ sort: 'released' })).slice(0, 2), ['Rye', 'Sourdough']);
  assert.deepEqual(await find({ sort: 'price', where: { category: 'bread' } }), ['Sourdough', 'Rye']);
  assert.deepEqual(await find({ where: { category: 'bread', featured: 'true' } }), ['Sourdough']);
  assert.deepEqual(await find({ where: { price: '3' } }), ['brownie']);
  assert.deepEqual(await find({ search: 'FERMENTED & crusty' }), ['Sourdough']);
  assert.deepEqual(await find({ search: '100% cocoa_' }), ['brownie']);
  assert.deepEqual(await find({ search: '%' }), ['brownie']);
  assert.deepEqual(await find({ search: "'; DROP TABLE x; --" }), []);
  const page = await cms.find('products', { sort: 'price', limit: 2, offset: 2 });
  assert.deepEqual([names(page), page.total], [['Rye', 'Mystery'], 4]);
  const api = await call('/public/products?where.category=bread&sort=-price&limit=1');
  assert.deepEqual([names(api.data), api.data.total], [['Rye'], 2]);
  assert.equal(api.data.items[0].by, undefined);
  for (const bad of ['?sort=description', '?where.nope=1', '?limit=1000', '?offset=-1', '?where.__proto__=1']) {
    assert.equal((await call('/public/products' + bad)).status, 400, bad);
  }
  assert.equal((await call('/public/nothing')).status, 404);
});

test('drafts, scheduling, unpublish, slugs and deleting', async (t) => {
  const { cms, add, call, items, as } = await setup(t);
  const first = await add({ name: 'Crème Brûlée!' });
  const second = await add({ name: 'Creme brulee' }, false);
  assert.deepEqual([first.slug, second.slug], ['creme-brulee', 'creme-brulee-2']);
  assert.equal(await cms.findBySlug('products', 'creme-brulee-2'), null);
  await call(`${items}/${first.id}`, 'PUT', { value: { name: 'Changed, not published' }, rev: 1 });
  assert.equal((await cms.findBySlug('products', 'creme-brulee')).name, 'Crème Brûlée!');

  await call(`${items}/${second.id}/publish`, 'POST', { rev: 1, at: Date.now() + 1500 });
  assert.equal((await cms.find('products')).total, 1);
  await new Promise((r) => setTimeout(r, 1700));
  assert.equal((await cms.find('products')).total, 2);

  assert.equal((await call(`${items}/${first.id}/unpublish`, 'POST', { rev: 2 })).data.status, 'unpublished');
  assert.deepEqual(names(await cms.find('products')), ['Creme brulee']);
  assert.equal((await call(`${items}/${first.id}/versions`)).data.length, 1);

  const empty = await add({ name: '' }, false);
  assert.match((await call(`${items}/${empty.id}/publish`, 'POST', { rev: 1 })).data.error, /required/);
  assert.equal((await call(items, 'POST', { value: { name: 'x', released: '2026-02-31' } })).status, 400);
  assert.equal((await call(items, 'POST', { value: { name: 'x', category: 'soup' } })).status, 400);
  const dirty = await add({ name: 'x', description: '<img src=x onerror=alert(1)><script>1</script>', extra: 'dropped' }, false);
  assert.doesNotMatch(JSON.stringify(dirty.value), /onerror|<script|extra/);

  as('editor');
  assert.equal((await call(`${items}/${second.id}`, 'DELETE', { rev: 1 })).status, 403);
  assert.equal((await call(`${items}/${empty.id}`, 'DELETE', { rev: 1 })).status, 200);
  as(null);
  assert.equal((await call(`${items}`)).status, 401);
  assert.equal((await call('/public/products')).status, 200);
  as('publisher');
  assert.equal((await call(`${items}/${second.id}`, 'DELETE', { rev: 1 })).status, 200);
  assert.equal((await cms.find('products')).total, 0);
});

test('adding a field later reindexes existing items', async (t) => {
  const ctx = await setup(t, { products: { fields: { name: 'text', price: 'number' } } });
  await ctx.add({ name: 'b', price: 2 });
  await ctx.add({ name: 'a', price: 1 });
  assert.equal((await ctx.cms.find('products')).total, 2);
  await ctx.cms.reindex();
  assert.equal((await ctx.cms.find('products')).total, 2);
  ctx.reopen({ products: { fields: { name: 'text', price: 'text', colour: 'text' } } });
  assert.deepEqual(names(await ctx.cms.find('products', { sort: 'name' })), ['a', 'b']);
});

test('bad collection definitions are refused', () => {
  for (const collections of [
    { 'Bad Name': { fields: { a: 'text' } } },
    { x: { fields: { slug: 'text' } } },
    { x: { fields: { a: 'blob' } } },
    { x: {} },
    { x: { icon: 'rocket', fields: { a: 'text' } } },
  ]) {
    assert.throws(() => createCMS({ collections }), TypeError);
  }
});

test('a blank filter on a number field is refused instead of matching 0', async () => {
  const { defineCollections, parseQuery } = await import('../src/collections.js');
  const c = defineCollections({ products: { fields: { name: 'text', price: 'number' } } }).get('products');
  for (const blank of ['', '  ']) assert.throws(() => parseQuery(c, { where: { price: blank } }), /must be a number/);
  assert.equal(parseQuery(c, { where: { price: '0' } }).where[0].n, 0);
});
