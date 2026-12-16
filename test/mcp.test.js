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

async function boot(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cms-mcp-'));
  const cms = createCMS({
    storage: { type: 'file', dir: join(dir, 'data') }, secureCookies: false,
    collections: { posts: { fields: { title: { type: 'text', required: true }, body: 'rich', views: 'number' } } },
  });
  await cms.createUser('pub@x.test', PASS, 'publisher');
  const server = createServer(toNode(cms));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/cms`;
  t.after(async () => { server.close(); await cms.close(); rmSync(dir, { recursive: true }); });
  const login = await fetch(`${url}/api/login`, { method: 'POST', headers: { origin: new URL(url).origin, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'pub@x.test', password: PASS }) });
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const { csrf } = await (await fetch(`${url}/api/me`, { headers: { cookie } })).json();
  const token = async (cap) => (await (await fetch(`${url}/api/tokens`, { method: 'POST', headers: { cookie, origin: new URL(url).origin, 'x-csrf-token': csrf, 'content-type': 'application/json' }, body: JSON.stringify({ name: `t-${cap}`, cap }) })).json()).token;
  const connect = async (tok, env = {}) => {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StdioClientTransport({ command: 'node', args: [new URL('../bin/mcp.js', import.meta.url).pathname], env: { PATH: process.env.PATH, CONTENTMENT_URL: url, CONTENTMENT_TOKEN: tok, ...env } }));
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

  assert.equal((await drafter.call('set_content', { key: 'home.title' , value: 'x' })).error, true); // type needed
  assert.equal((await drafter.call('set_content', { key: 'home.title', type: 'text', value: 'Hello' })).data.status, 'unpublished');
  assert.equal((await drafter.call('set_content', { key: 'home.title', value: 'Hello again' })).data.value, 'Hello again');
  const dirty = (await drafter.call('set_content', { key: 'home.about', type: 'rich', value: '<p onclick=x>Hi</p><script>alert(1)</script>' })).data.value;
  assert.doesNotMatch(dirty, /script|onclick/);
  assert.match((await drafter.call('set_content', { key: 'bad', type: 'link', value: { href: 'javascript:alert(1)', text: 'x' } })).data, /not allowed/);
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
  const allowed = join(dir, 'allowed'); mkdirSync(allowed);
  writeFileSync(join(allowed, 'a.png'), PNG); writeFileSync(join(dir, 'secret.png'), PNG); writeFileSync(join(dir, 'notes.txt'), 'hi');
  symlinkSync(join(dir, 'secret.png'), join(allowed, 'link.png'));
  const a = await connect(await token('editor'), { CONTENTMENT_MCP_UPLOAD_DIR: allowed });
  const up = (await a.call('upload_media', { path: 'a.png', alt: 'logo' })).data;
  assert.match(up.url, /\/cms\/media\/[\w-]+\.png$/);
  assert.equal((await a.call('list_media')).data[0].url, up.url);
  assert.equal((await a.call('upload_media', { data_base64: PNG.toString('base64'), filename: 'b.png' })).data.mime, 'image/png');
  for (const path of ['../secret.png', 'link.png', '/etc/passwd']) assert.equal((await a.call('upload_media', { path })).error, true, path);
  assert.match((await a.call('upload_media', { data_base64: Buffer.from('<svg onload=1>').toString('base64') })).data, /Only PNG/);
  const noDir = await connect(await token('editor'));
  assert.match((await noDir.call('upload_media', { path: 'a.png' })).data, /Uploading from a path is off/);

  const bad = await connect('cmt_nonsense');
  await assert.rejects(bad.client.listTools(), /refused/);
  const { spawnSync } = await import('node:child_process');
  const run = (env) => spawnSync('node', [new URL('../bin/mcp.js', import.meta.url).pathname], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  assert.match(run({ CONTENTMENT_URL: 'http://example.com/cms', CONTENTMENT_TOKEN: 'cmt_x' }).stderr, /https/);
  assert.match(run({ CONTENTMENT_URL: url, CONTENTMENT_TOKEN: 'password123' }).stderr, /cmt_/);
});
