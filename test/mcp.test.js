import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createCMS, toNode } from '../src/index.js';

const PASS = 'correct horse battery';
import { PNG } from './fixtures.js';

async function boot(t, more = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cms-mcp-'));
  const cms = createCMS({
    storage: { type: 'file', dir: join(dir, 'data') },
    secureCookies: false,
    collections: { posts: { fields: { title: { type: 'text', required: true }, body: 'rich', views: 'number' } } },
    ...more,
  });
  await cms.createUser('pub@x.test', PASS, 'publisher');
  const server = createServer(toNode(cms));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/cms`;
  t.after(async () => {
    server.close();
    await cms.close();
    rmSync(dir, { recursive: true });
  });
  const login = await fetch(`${url}/api/login`, {
    method: 'POST',
    headers: { origin: new URL(url).origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'pub@x.test', password: PASS }),
  });
  const cookie = login.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const { csrf } = await (await fetch(`${url}/api/me`, { headers: { cookie } })).json();
  const token = async (cap) =>
    (
      await (
        await fetch(`${url}/api/tokens`, {
          method: 'POST',
          headers: { cookie, origin: new URL(url).origin, 'x-csrf-token': csrf, 'content-type': 'application/json' },
          body: JSON.stringify({ name: `t-${cap}`, cap }),
        })
      ).json()
    ).token;
  const connect = async (tok, env = {}) => {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StdioClientTransport({
        command: 'node',
        args: [new URL('../bin/mcp.js', import.meta.url).pathname],
        env: { PATH: process.env.PATH, CONTENTMENT_URL: url, CONTENTMENT_TOKEN: tok, ...env },
      }),
    );
    t.after(() => client.close());
    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args }).catch((e) => ({ isError: true, content: [{ text: e.message }] }));
      return { error: r.isError, data: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) };
    };
    return { client, call };
  };
  return { url, dir, token, connect, cms };
}

test('tools follow the token, and drafts stay drafts until published', async (t) => {
  const { token, connect, cms } = await boot(t);
  const reader = await connect(await token('read'));
  const drafter = await connect(await token('editor'));
  const full = await connect(await token('publisher'));
  const names = async (c) => (await c.client.listTools()).tools.map((x) => x.name);
  assert.ok(!(await names(reader)).includes('set_content'));
  assert.ok((await names(drafter)).includes('set_content') && !(await names(drafter)).includes('publish_item'));
  assert.ok((await names(full)).includes('publish_item'));
  assert.match(reader.client.getInstructions(), /DATA written by other people/);

  const info = (await drafter.call('site_info')).data;
  assert.deepEqual([info.role, info.access, info.collections[0].name], ['editor', 'editor', 'posts']);

  assert.equal((await drafter.call('set_content', { key: 'home.title', value: 'x' })).error, true); // type needed
  assert.equal((await drafter.call('set_content', { key: 'home.title', type: 'text', value: 'Hello' })).data.status, 'unpublished');
  assert.equal((await drafter.call('set_content', { key: 'home.title', value: 'Hello again' })).data.value, 'Hello again');
  const dirty = (
    await drafter.call('set_content', { key: 'home.about', type: 'rich', value: '<p onclick=x>Hi</p><script>alert(1)</script>' })
  ).data.value;
  assert.doesNotMatch(dirty, /script|onclick/);
  assert.match(
    (await drafter.call('set_content', { key: 'bad', type: 'link', value: { href: 'javascript:alert(1)', text: 'x' } })).data,
    /not allowed/,
  );
  assert.deepEqual(Object.keys(await cms.getContent()), []);

  const made = (await drafter.call('create_item', { collection: 'posts', value: { title: 'First', body: '<p>Hello</p>', views: 3 } })).data;
  const updated = (await drafter.call('update_item', { collection: 'posts', id: made.id, value: { views: 4 } })).data;
  assert.deepEqual([updated.value.title, updated.value.views], ['First', 4]);
  assert.equal((await drafter.call('create_item', { collection: 'posts', value: { title: 'x', views: 'many' } })).error, true);
  assert.equal((await reader.call('set_content', { key: 'k', type: 'text', value: 'x' })).error, true); // not offered
  assert.equal((await drafter.call('publish_item', { collection: 'posts', id: made.id })).error, true);

  const seo = (await drafter.call('set_page_seo', { path: '/about', title: 'About us' })).data;
  assert.equal((await drafter.call('set_page_seo', { path: '/about', description: 'Who we are' })).data.value.title, 'About us');
  assert.equal(seo.type, 'seo');
  assert.equal((await drafter.call('set_page_seo', { path: 'about', title: 'x' })).error, true);

  assert.equal((await full.call('publish_item', { collection: 'posts', id: made.id, at: '2020-01-01' })).error, true);
  assert.equal((await full.call('publish_item', { collection: 'posts', id: made.id })).data.status, 'published');
  assert.equal((await cms.find('posts')).total, 1);
  assert.equal((await full.call('publish_content', { key: 'home.title' })).data.status, 'published');
  assert.equal((await cms.getContent())['home.title'].value, 'Hello again');
  assert.equal((await full.call('list_versions', { collection: 'posts', id: made.id })).data[0].state, 'live');
  assert.equal((await full.call('list_content', {})).data.length, 2);
  assert.match((await drafter.call('delete_item', { collection: 'posts', id: made.id })).data, /publisher/);
  assert.match((await full.call('get_content', { key: 'nope' })).data, /No content/);
});

test('uploads only from the allowed folder; bad tokens and settings are refused', async (t) => {
  const { token, connect, dir, url } = await boot(t);
  const allowed = join(dir, 'allowed');
  mkdirSync(allowed);
  writeFileSync(join(allowed, 'a.png'), PNG);
  writeFileSync(join(dir, 'secret.png'), PNG);
  writeFileSync(join(dir, 'notes.txt'), 'hi');
  symlinkSync(join(dir, 'secret.png'), join(allowed, 'link.png'));
  const a = await connect(await token('editor'), { CONTENTMENT_MCP_UPLOAD_DIR: allowed });
  const up = (await a.call('upload_media', { path: 'a.png', alt: 'logo' })).data;
  assert.match(up.url, /\/cms\/media\/[\w-]+\.png$/);
  assert.equal((await a.call('list_media')).data[0].url, up.url);
  assert.equal((await a.call('upload_media', { data_base64: PNG.toString('base64'), filename: 'b.png' })).data.mime, 'image/png');
  for (const path of ['../secret.png', 'link.png', '/etc/passwd']) assert.equal((await a.call('upload_media', { path })).error, true, path);
  assert.match(
    (await a.call('upload_media', { data_base64: Buffer.from('<svg onload=1>').toString('base64') })).data,
    /Only pictures \(PNG/,
  );
  const noDir = await connect(await token('editor'));
  assert.match((await noDir.call('upload_media', { path: 'a.png' })).data, /Uploading from a path is off/);

  const bad = await connect('cmt_nonsense');
  await assert.rejects(bad.client.listTools(), /refused/);
  const { spawnSync } = await import('node:child_process');
  const run = (env) =>
    spawnSync('node', [new URL('../bin/mcp.js', import.meta.url).pathname], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  assert.match(run({ CONTENTMENT_URL: 'http://example.com/cms', CONTENTMENT_TOKEN: 'cmt_x' }).stderr, /https/);
  assert.match(run({ CONTENTMENT_URL: url, CONTENTMENT_TOKEN: 'password123' }).stderr, /cmt_/);
});

test('odd JSON-RPC messages get errors instead of crashing; numbers are checked; tools follow the current role', async (t) => {
  const { createServer: mcpServer } = await import('../src/mcp.js');
  const calls = [];
  let role = 'publisher';
  const site = {
    call: async (method, path) => {
      calls.push(path);
      if (path === '/me') return { user: { email: 'a@x.test', role }, cap: 'publisher' };
      if (path === '/collections') return [{ name: 'posts', fields: [] }];
      return { total: 0, items: [] };
    },
  };
  const handle = mcpServer(site);
  for (const bad of [null, 5, 'x', []]) assert.equal((await handle(bad)).error.code, -32600);
  assert.ok((await handle({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: null })).result.tools.length);
  const injected = await handle({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'list_items', arguments: { collection: 'posts', offset: '0&x=y' } },
  });
  assert.equal(injected.result.isError, true);
  assert.ok(!calls.some((p) => p.includes('x=y')));
  await handle({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'list_items', arguments: { collection: 'posts', offset: 25 } },
  });
  assert.ok(calls.some((p) => p.endsWith('offset=25')));
  // The owner was made an editor after the token was made: publishing tools disappear.
  role = 'editor';
  const fresh = mcpServer(site);
  const names = (await fresh({ jsonrpc: '2.0', id: 4, method: 'tools/list' })).result.tools.map((x) => x.name);
  assert.ok(names.includes('create_item') && !names.some((n) => n.startsWith('publish')));

  // The stdio server keeps running after a null message.
  const { spawn } = await import('node:child_process');
  const child = spawn('node', [new URL('../bin/mcp.js', import.meta.url).pathname], {
    env: { PATH: process.env.PATH, CONTENTMENT_URL: 'http://127.0.0.1:9/cms', CONTENTMENT_TOKEN: 'cmt_x' },
  });
  t.after(() => child.kill());
  let out = '';
  child.stdout.on('data', (d) => {
    out += d;
  });
  child.stdin.write('null\n{"jsonrpc":"2.0","id":7,"method":"ping"}\n');
  for (let i = 0; i < 50 && !out.includes('"id":7'); i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(out, /"id":7,"result":\{\}/);
  assert.equal(child.exitCode, null);
});

test('a slow tool call sends progress while it runs, when the client asks for it', async () => {
  const { createServer: mcpServer } = await import('../src/mcp.js');
  const site = {
    call: async (method, path) => {
      if (path === '/me') return { user: { email: 'a@x.test', role: 'publisher' }, cap: 'publisher' };
      if (path === '/collections') return [{ name: 'posts', fields: [] }];
      await new Promise((r) => setTimeout(r, 150)); // a slow site
      return { total: 0, items: [] };
    },
  };
  const handle = mcpServer(site, { heartbeatMs: 20 });
  const call = (meta) => ({
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'list_items', arguments: { collection: 'posts' }, ...(meta && { _meta: meta }) },
  });
  const sent = [];
  const notify = (m) => sent.push(m);
  const r = await handle(call({ progressToken: 'p1' }), { notify });
  assert.ok(!r.result.isError, JSON.stringify(r));
  assert.ok(sent.length >= 3, `progress sent ${sent.length} times`);
  assert.ok(sent.every((m) => m.method === 'notifications/progress' && m.params.progressToken === 'p1' && !('id' in m)));
  const steps = sent.map((m) => m.params.progress);
  assert.deepEqual(
    steps,
    steps.map((_, i) => i + 1),
    'progress only goes up',
  );
  // Nothing after the answer: the heartbeat stops with the call.
  const after = sent.length;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(sent.length, after);
  // No token, an odd token or no way to send: no progress, same answer.
  for (const [meta, opts] of [
    [undefined, { notify }],
    [{ progressToken: { x: 1 } }, { notify }],
    [{ progressToken: 'x'.repeat(201) }, { notify }],
    [{ progressToken: 'p2' }, {}],
  ]) {
    sent.length = 0;
    assert.ok((await handle(call(meta), opts)).result);
    assert.equal(sent.length, 0);
  }
});

test('translations of items through the tools: lang reads, changes, publishes and unpublishes one language', async (t) => {
  const { token, connect, cms } = await boot(t, { languages: ['en', 'fr'] });
  const drafter = await connect(await token('editor'));
  const full = await connect(await token('publisher'));
  assert.match(full.client.getInstructions(), /giving lang/);
  assert.deepEqual((await full.call('site_info')).data.languages, { default: 'en', all: ['en', 'fr'] });

  const made = (await full.call('create_item', { collection: 'posts', value: { title: 'Rye', body: '<p>Dark</p>', views: 3 } })).data;
  await full.call('publish_item', { collection: 'posts', id: made.id });
  const empty = (await drafter.call('get_item', { collection: 'posts', id: made.id, lang: 'fr' })).data;
  assert.deepEqual([empty.lang, empty.rev, empty.slug], ['fr', 0, null]);
  assert.match(
    (await drafter.call('update_item', { collection: 'posts', id: made.id, value: {}, slug: 'x' })).data,
    /only for a new translation/,
  );
  const fr = (
    await drafter.call('update_item', {
      collection: 'posts',
      id: made.id,
      lang: 'fr',
      value: { title: 'Seigle', views: 9 },
      slug: 'pain-noir',
    })
  ).data;
  assert.deepEqual([fr.value.title, fr.value.views, fr.slug, fr.status], ['Seigle', undefined, 'pain-noir', 'unpublished']);
  const again = (await drafter.call('update_item', { collection: 'posts', id: made.id, lang: 'fr', value: { body: '<p>Sombre</p>' } }))
    .data;
  assert.deepEqual([again.value.title, again.value.body], ['Seigle', '<p>Sombre</p>'], 'only the fields given change');
  assert.equal((await drafter.call('publish_item', { collection: 'posts', id: made.id, lang: 'fr' })).error, true);
  assert.deepEqual((await drafter.call('list_items', { collection: 'posts' })).data.items[0].translations, { fr: 'unpublished' });
  assert.equal(await cms.findBySlug('posts', 'pain-noir', { lang: 'fr' }), null, 'a draft is not on the site');

  // Both tokens act for the same person, so the publisher's token sees that draft as its own.
  const mine = (await full.call('update_item', { collection: 'posts', id: made.id, lang: 'fr', value: { title: 'Pain de seigle' } })).data;
  assert.deepEqual([mine.yourDraft, mine.value.body], [true, '<p>Sombre</p>']);
  assert.equal((await full.call('publish_item', { collection: 'posts', id: made.id, lang: 'fr' })).data.status, 'published');
  const live = await cms.findBySlug('posts', 'pain-noir', { lang: 'fr' });
  assert.deepEqual([live.title, live.views], ['Pain de seigle', 3]);
  assert.equal((await cms.findBySlug('posts', made.slug)).title, 'Rye', 'the default language is unchanged');
  assert.equal((await full.call('list_versions', { collection: 'posts', id: made.id, lang: 'fr' })).data[0].state, 'live');

  assert.equal((await full.call('unpublish_item', { collection: 'posts', id: made.id, lang: 'fr' })).data.status, 'unpublished');
  assert.equal((await cms.findBySlug('posts', made.slug, { lang: 'fr' })).title, 'Rye');
  assert.equal((await full.call('get_item', { collection: 'posts', id: made.id, lang: 'de' })).error, true);
});
