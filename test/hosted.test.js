import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createCMS, toNode } from '../src/index.js';

const PASS = 'correct horse battery';
const REDIRECT = 'https://app.example/callback';

async function boot(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cms-host-'));
  let cms;
  const server = createServer((q, r) => toNode(cms)(q, r));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  cms = createCMS({
    storage: { type: 'file', dir: join(dir, 'data') },
    secureCookies: false,
    origin,
    mcp: true,
    ...extra,
    collections: { posts: { fields: { title: { type: 'text', required: true } } } },
  });
  await cms.createUser('pub@x.test', PASS, 'publisher');
  t.after(async () => {
    server.close();
    await cms.close();
    rmSync(dir, { recursive: true });
  });
  const url = `${origin}/cms`;
  const login = await fetch(`${url}/api/login`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'pub@x.test', password: PASS }),
  });
  const cookie = login.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const { csrf } = await (await fetch(`${url}/api/me`, { headers: { cookie } })).json();
  const session = (method, path, body) =>
    fetch(`${url}/api${path}`, {
      method,
      headers: { cookie, origin, 'x-csrf-token': csrf, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  return { origin, url, session, cms };
}

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};
const form = (o) => new URLSearchParams(o).toString();

async function connectApp(h, cap = 'editor', name = 'Test Agent') {
  const reg = await (
    await fetch(`${h.url}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: name, redirect_uris: [REDIRECT] }),
    })
  ).json();
  const { verifier, challenge } = pkce();
  const approved = await (
    await h.session('POST', '/oauth/approve', {
      client_id: reg.client_id,
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      state: 'xyz',
      cap,
    })
  ).json();
  const back = new URL(approved.redirect);
  const token = (body) =>
    fetch(`${h.url}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({ client_id: reg.client_id, ...body }),
    });
  return { reg, verifier, challenge, back, token, code: back.searchParams.get('code') };
}

test('hosted MCP: discovery, registration and refusing strangers', async (t) => {
  const h = await boot(t);
  const none = await fetch(`${h.url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(none.status, 401);
  assert.match(none.headers.get('www-authenticate'), /resource_metadata="[^"]+\/cms\/oauth\/resource-metadata"/);
  const rm = await (await fetch(`${h.url}/oauth/resource-metadata`)).json();
  assert.equal(rm.resource, `${h.url}/mcp`);
  const as = await (await fetch(`${h.url}/oauth/.well-known/oauth-authorization-server`)).json();
  assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
  assert.equal(as.token_endpoint, `${h.url}/oauth/token`);
  assert.equal((await fetch(`${h.origin}/.well-known/oauth-protected-resource/cms/mcp`)).status, 200);
  const bad = await fetch(`${h.url}/mcp`, {
    method: 'POST',
    headers: { authorization: 'Bearer cmt_nonsense', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(bad.status, 401);
  assert.equal((await fetch(`${h.url}/mcp`, { method: 'GET' })).status, 405);
  // Registration: bad redirect addresses are refused, tampered ids are unknown.
  for (const uris of [['javascript:alert(1)'], ['http://evil.example/cb'], ['https://a.example/cb#frag'], [], undefined]) {
    const r = await fetch(`${h.url}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'x', redirect_uris: uris }),
    });
    assert.equal(r.status, 400, JSON.stringify(uris));
  }
  const reg = await (
    await fetch(`${h.url}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Local <b>tool</b>', redirect_uris: ['http://127.0.0.1:8123/cb'] }),
    })
  ).json();
  assert.equal(reg.client_name, 'Local btoolb');
  const forged = reg.client_id.replace(/\.[\w-]+$/, `.${'A'.repeat(43)}`);
  const { challenge } = pkce();
  const q = (id, extra = {}) =>
    `${h.url}/oauth/authorize?${form({ response_type: 'code', client_id: id, redirect_uri: 'http://127.0.0.1:8123/cb', code_challenge: challenge, code_challenge_method: 'S256', ...extra })}`;
  assert.equal((await fetch(q(forged))).status, 400);
  assert.equal((await fetch(q(reg.client_id, { redirect_uri: 'https://evil.example/cb' }))).status, 400);
  assert.equal((await fetch(q(reg.client_id, { code_challenge_method: 'plain' }))).status, 400);
  const page = await fetch(q(reg.client_id, { state: '"><script>alert(1)</script>' }));
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  const html = await page.text();
  assert.ok(!html.includes('<script>alert(1)'), 'state is escaped');
});

test('hosted MCP: full sign-in, use through the official client, refresh and removal', async (t) => {
  const h = await boot(t);
  const a = await connectApp(h, 'editor');
  assert.equal(a.back.searchParams.get('state'), 'xyz');
  // Wrong verifier burns the code.
  const wrong = await a.token({ grant_type: 'authorization_code', code: a.code, redirect_uri: REDIRECT, code_verifier: pkce().verifier });
  assert.equal((await wrong.json()).error, 'invalid_grant');
  assert.equal(
    (await (await a.token({ grant_type: 'authorization_code', code: a.code, redirect_uri: REDIRECT, code_verifier: a.verifier })).json())
      .error,
    'invalid_grant',
  );

  const b = await connectApp(h, 'editor');
  assert.equal(
    (
      await (
        await b.token({
          grant_type: 'authorization_code',
          code: b.code,
          redirect_uri: 'https://app.example/other',
          code_verifier: b.verifier,
        })
      ).json()
    ).error,
    'invalid_grant',
    'return address must match',
  );
  const c = await connectApp(h, 'editor');
  const issued = await (
    await c.token({ grant_type: 'authorization_code', code: c.code, redirect_uri: REDIRECT, code_verifier: c.verifier })
  ).json();
  assert.match(issued.access_token, /^cmt_/);
  assert.match(issued.refresh_token, /^cmr_/);
  assert.equal(issued.token_type, 'Bearer');
  assert.equal(issued.scope, 'contentment:edit');
  // A refresh token is not a usable bearer token, and neither can approve more apps.
  assert.equal(
    (
      await fetch(`${h.url}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${issued.refresh_token}`, 'content-type': 'application/json' },
        body: '{}',
      })
    ).status,
    401,
  );
  const viaToken = await fetch(`${h.url}/api/oauth/approve`, {
    method: 'POST',
    headers: { authorization: `Bearer ${issued.access_token}`, origin: h.origin, 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(viaToken.status, 403);

  // Foreign browser origins are refused.
  const foreign = await fetch(`${h.url}/mcp`, {
    method: 'POST',
    headers: { origin: 'https://evil.example', authorization: `Bearer ${issued.access_token}`, 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(foreign.status, 403);

  const client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${h.url}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${issued.access_token}` } },
    }),
  );
  t.after(() => client.close());
  const names = (await client.listTools()).tools.map((x) => x.name);
  assert.ok(names.includes('create_item') && !names.includes('publish_item'), 'edit access cannot publish');
  const info = JSON.parse((await client.callTool({ name: 'site_info', arguments: {} })).content[0].text);
  assert.equal(info.access, 'editor');
  assert.match(info.actingAs, /pub@x\.test/);
  const made = await client.callTool({ name: 'create_item', arguments: { collection: 'posts', value: { title: 'From an agent' } } });
  assert.ok(!made.isError, JSON.stringify(made));

  // Refresh rotates; the old one is dead.
  const next = await (await c.token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token })).json();
  assert.match(next.access_token, /^cmt_/);
  assert.notEqual(next.refresh_token, issued.refresh_token);
  // Another client cannot use it.
  const other = await connectApp(h, 'editor', 'Someone Else');
  assert.equal(
    (await (await other.token({ grant_type: 'refresh_token', refresh_token: next.refresh_token })).json()).error,
    'invalid_grant',
  );

  // The person sees the connection and can remove it; everything it issued stops at once.
  const listed = await (await h.session('GET', '/tokens')).json();
  const conn = listed.find((x) => x.name.startsWith('AI app: Test Agent'));
  assert.ok(conn);
  assert.equal((await h.session('DELETE', `/tokens/${conn.id}`)).status, 200);
  for (const tok of [issued.access_token, next.access_token]) {
    const r = await fetch(`${h.url}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(r.status, 401);
  }
});

test('hosted MCP: a reused refresh token or code ends the whole connection', async (t) => {
  const h = await boot(t);
  const bearer = (tok) =>
    fetch(`${h.url}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
  const a = await connectApp(h, 'editor');
  const first = await (
    await a.token({ grant_type: 'authorization_code', code: a.code, redirect_uri: REDIRECT, code_verifier: a.verifier })
  ).json();
  const second = await (await a.token({ grant_type: 'refresh_token', refresh_token: first.refresh_token })).json();
  assert.equal((await bearer(second.access_token)).status, 200);
  // Someone replays the first refresh token: refused, and the tokens the real app holds stop too.
  assert.equal((await (await a.token({ grant_type: 'refresh_token', refresh_token: first.refresh_token })).json()).error, 'invalid_grant');
  assert.equal((await bearer(second.access_token)).status, 401);
  assert.equal((await (await a.token({ grant_type: 'refresh_token', refresh_token: second.refresh_token })).json()).error, 'invalid_grant');
  assert.ok(!(await (await h.session('GET', '/tokens')).json()).some((x) => x.name.startsWith('AI app:')));
  // Same for an authorization code used twice.
  const b = await connectApp(h, 'editor');
  const got = await (
    await b.token({ grant_type: 'authorization_code', code: b.code, redirect_uri: REDIRECT, code_verifier: b.verifier })
  ).json();
  assert.equal((await bearer(got.access_token)).status, 200);
  assert.equal(
    (await (await b.token({ grant_type: 'authorization_code', code: b.code, redirect_uri: REDIRECT, code_verifier: b.verifier })).json())
      .error,
    'invalid_grant',
  );
  assert.equal((await bearer(got.access_token)).status, 401);
});

test('hosted MCP: answers as a stream when the client takes one, with progress', async (t) => {
  const h = await boot(t, { mcp: { heartbeatMs: 20 } });
  const a = await connectApp(h, 'editor');
  const { access_token } = await (
    await a.token({ grant_type: 'authorization_code', code: a.code, redirect_uri: REDIRECT, code_verifier: a.verifier })
  ).json();
  const post = (accept, body) =>
    fetch(`${h.url}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${access_token}`, 'content-type': 'application/json', accept },
      body: JSON.stringify(body),
    });
  const upload = {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'upload_media',
      arguments: { filename: 'note.txt', data_base64: Buffer.from('hello').toString('base64') },
      _meta: { progressToken: 'up-1' },
    },
  };
  const streamed = await post('application/json, text/event-stream', upload);
  assert.equal(streamed.status, 200);
  assert.match(streamed.headers.get('content-type'), /^text\/event-stream/);
  const events = (await streamed.text())
    .split('\n\n')
    .filter((e) => e.startsWith('event: message'))
    .map((e) => JSON.parse(e.split('\ndata: ')[1]));
  assert.equal(events[0].method, 'notifications/progress');
  assert.equal(events[0].params.progressToken, 'up-1');
  const answer = events.at(-1);
  assert.equal(answer.id, 3);
  assert.match(JSON.parse(answer.result.content[0].text).url, /\/cms\/media\//);
  // Without text/event-stream in Accept, plain JSON as before; notifications alone get 202.
  const plain = await post('application/json', { ...upload, id: 4, params: { ...upload.params, _meta: undefined } });
  assert.match(plain.headers.get('content-type'), /^application\/json/);
  assert.equal((await plain.json()).id, 4);
  assert.equal((await post('application/json, text/event-stream', { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);

  // The official client hears the progress too.
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${h.url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${access_token}` } } }),
  );
  t.after(() => client.close());
  const heard = [];
  const r = await client.callTool(
    { name: 'upload_media', arguments: { filename: 'b.txt', data_base64: Buffer.from('hi').toString('base64') } },
    undefined,
    { onprogress: (p) => heard.push(p) },
  );
  assert.ok(!r.isError, JSON.stringify(r));
  assert.ok(heard.length >= 1 && heard[0].message === 'Uploading and checking the file');
});

test('hosted MCP: access is limited by role and by what the person chose', async (t) => {
  const h = await boot(t);
  const reg = await (
    await fetch(`${h.url}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'A', redirect_uris: [REDIRECT] }),
    })
  ).json();
  const { challenge } = pkce();
  const ask = (body) =>
    h.session('POST', '/oauth/approve', {
      client_id: reg.client_id,
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      cap: 'read',
      ...body,
    });
  assert.equal((await ask({})).status, 200);
  assert.equal((await ask({ cap: 'admin' })).status, 403, 'a publisher cannot grant admin');
  assert.equal((await ask({ cap: 'root' })).status, 400);
  assert.equal((await ask({ redirect_uri: 'https://evil.example/cb' })).status, 400);
  assert.equal((await ask({ code_challenge: 'short' })).status, 400);
  const read = await connectApp(h, 'read');
  const issued = await (
    await read.token({ grant_type: 'authorization_code', code: read.code, redirect_uri: REDIRECT, code_verifier: read.verifier })
  ).json();
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${h.url}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${issued.access_token}` } },
    }),
  );
  t.after(() => client.close());
  const names = (await client.listTools()).tools.map((x) => x.name);
  assert.ok(names.includes('list_content') && !names.includes('set_content'));
});

test('hosted MCP: needs origin and built-in accounts', () => {
  assert.throws(() => createCMS({ mcp: true, storage: { type: 'file', dir: '/tmp/x-never' } }), /origin/);
  assert.throws(
    () => createCMS({ mcp: true, origin: 'https://a.test', auth: { getUser: () => null }, storage: { type: 'file', dir: '/tmp/x-never' } }),
    /built-in/,
  );
});

test('agent tools for admin work: users, versions, media, activity', async (t) => {
  const h = await boot(t);
  await h.cms.createUser('admin@x.test', PASS, 'admin');
  const login = await fetch(`${h.url}/api/login`, {
    method: 'POST',
    headers: { origin: h.origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@x.test', password: PASS }),
  });
  const cookie = login.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const { csrf } = await (await fetch(`${h.url}/api/me`, { headers: { cookie } })).json();
  const admin = (method, path, body) =>
    fetch(`${h.url}/api${path}`, {
      method,
      headers: { cookie, origin: h.origin, 'x-csrf-token': csrf, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  const mk = async (who, cap) => await (await who('POST', '/tokens', { name: `t-${cap}`, cap })).json();
  // A publisher cannot make an admin token.
  assert.equal((await h.session('POST', '/tokens', { name: 'x', cap: 'admin' })).status, 403);
  const connect = async (token) => {
    const c = new Client({ name: 'test', version: '1' });
    await c.connect(
      new StreamableHTTPClientTransport(new URL(`${h.url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }),
    );
    t.after(() => c.close());
    return {
      c,
      call: async (name, args = {}) => {
        const r = await c.callTool({ name, arguments: args });
        return { error: r.isError, data: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) };
      },
    };
  };
  const pub = await connect((await mk(h.session, 'publisher')).token);
  const pubNames = (await pub.c.listTools()).tools.map((x) => x.name);
  assert.ok(pubNames.includes('delete_media') && pubNames.includes('restore_version'));
  assert.ok(!pubNames.includes('list_users') && !pubNames.includes('update_user') && !pubNames.includes('get_activity_log'));

  // Versions: save, publish, change, then restore the first one as the draft.
  await pub.call('set_content', { key: 'home.title', value: 'One', type: 'text' });
  await pub.call('publish_content', { key: 'home.title' });
  await pub.call('set_content', { key: 'home.title', value: 'Two' });
  await pub.call('publish_content', { key: 'home.title' });
  const versions = (await pub.call('list_versions', { key: 'home.title' })).data;
  const first = versions.find((v) => v.value === 'One');
  const restored = await pub.call('restore_version', {
    key: 'home.title',
    version_id: (await (await h.session('GET', '/entries/home.title/versions')).json()).find((v) => v.value === 'One').id,
  });
  assert.ok(first && !restored.error, JSON.stringify(restored));
  assert.equal(restored.data.value, 'One');
  assert.equal((await pub.call('restore_version', { key: 'home.title', version_id: 'nope' })).error, true);

  // Media: upload then delete by id.
  const { PNG } = await import('./fixtures.js');
  const up = await pub.call('upload_media', { filename: 'dot.png', data_base64: PNG.toString('base64') });
  assert.ok(!up.error, JSON.stringify(up));
  const listed = (await pub.call('list_media')).data;
  assert.equal(listed.length, 1);
  assert.ok((await pub.call('delete_media', { id: listed[0].id })).data.ok !== false);
  assert.equal((await pub.call('list_media')).data.length, 0);

  // Admin token: people and activity, with limits an agent cannot step over.
  const ad = await connect((await mk(admin, 'admin')).token);
  const adNames = (await ad.c.listTools()).tools.map((x) => x.name);
  assert.ok(adNames.includes('list_users') && adNames.includes('update_user') && adNames.includes('get_activity_log'));
  const users = (await ad.call('list_users')).data;
  const editorId = users.find((u) => u.email === 'pub@x.test').id;
  const adminId = users.find((u) => u.email === 'admin@x.test').id;
  assert.ok(users.every((u) => !('hash' in u) && !('password' in u)));
  assert.equal((await ad.call('update_user', { id: editorId, role: 'editor' })).error, undefined);
  assert.equal((await ad.call('update_user', { id: editorId, role: 'admin' })).error, true, 'agents cannot make admins');
  assert.equal((await ad.call('update_user', { id: adminId, disabled: true })).error, true, 'agents cannot lock out their own owner');
  assert.equal(
    (await ad.call('update_user', { id: editorId, password: 'a new long password here' })).error,
    true,
    'passwords are not something the tool can set',
  );
  const log = (await ad.call('get_activity_log', { limit: 5 })).data;
  assert.ok(log.events.length > 0);
});

test('hosted MCP: the consent page shows where access goes, and owners can allow only known apps', async (t) => {
  const h = await boot(t);
  const reg = async (host) =>
    fetch(`${h.url}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Claude', redirect_uris: [`https://${host}/cb`] }),
    });
  const id = (await (await reg('evil.example')).json()).client_id;
  const page = await (
    await fetch(
      `${h.url}/oauth/authorize?${form({ client_id: id, redirect_uri: 'https://evil.example/cb', response_type: 'code', code_challenge_method: 'S256', code_challenge: pkce().challenge })}`,
    )
  ).text();
  assert.match(page, /data-redirect="https:\/\/evil.example\/cb"/);
  assert.match(page, /data-checked=""/);

  const strict = await boot(t, { mcp: { redirectHosts: ['claude.ai'] } });
  const regStrict = (host) =>
    fetch(`${strict.url}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Claude', redirect_uris: [`https://${host}/cb`] }),
    });
  assert.equal((await (await regStrict('evil.example')).json()).error, 'invalid_redirect_uri');
  const ok = await (await regStrict('claude.ai')).json();
  const allowed = await fetch(
    `${strict.url}/oauth/authorize?${form({ client_id: ok.client_id, redirect_uri: 'https://claude.ai/cb', response_type: 'code', code_challenge_method: 'S256', code_challenge: pkce().challenge })}`,
  );
  assert.equal(allowed.status, 200);
  assert.match(await allowed.text(), /data-checked="1"/);
  assert.throws(
    () =>
      createCMS({
        storage: { type: 'file', dir: join(tmpdir(), 'unused') },
        origin: 'https://x.test',
        mcp: { redirectHosts: 'claude.ai' },
      }),
    /redirectHosts/,
  );
});

test('hosted MCP: admin access for an app the owner has not listed needs the password or two-step code', async (t) => {
  const totp = await import('../src/totp.js');
  const signInAs = async (h, email) => {
    const r = await fetch(`${h.url}/api/login`, {
      method: 'POST',
      headers: { origin: h.origin, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: PASS }),
    });
    const cookie = r.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    const { csrf } = await (await fetch(`${h.url}/api/me`, { headers: { cookie } })).json();
    return (method, path, body) =>
      fetch(`${h.url}/api${path}`, {
        method,
        headers: { cookie, origin: h.origin, 'x-csrf-token': csrf, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      });
  };
  const register = async (h) =>
    (
      await (
        await fetch(`${h.url}/oauth/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ client_name: 'Claude', redirect_uris: [REDIRECT] }),
        })
      ).json()
    ).client_id;
  const approve = (session, clientId, cap, extra = {}) =>
    session('POST', '/oauth/approve', { client_id: clientId, redirect_uri: REDIRECT, code_challenge: pkce().challenge, cap, ...extra });

  const h = await boot(t);
  await h.cms.createUser('boss@x.test', PASS, 'admin');
  const boss = await signInAs(h, 'boss@x.test');
  const id = await register(h);
  // An open session alone is not enough for admin access.
  assert.equal((await approve(boss, id, 'admin')).status, 403);
  assert.equal((await approve(boss, id, 'admin', { password: 'wrong' })).status, 403);
  assert.equal((await approve(boss, id, 'admin', { password: PASS })).status, 200);
  // Lower levels are unchanged.
  assert.equal((await approve(boss, id, 'publisher')).status, 200);

  // With two-step sign-in, the current code is asked for, and it works once.
  const { secret } = await (await boss('POST', '/2fa/setup', {})).json();
  const step = Math.floor(Date.now() / 30000);
  assert.equal((await boss('POST', '/2fa/enable', { code: totp.code(secret, step) })).status, 200);
  assert.equal((await approve(boss, id, 'admin', { password: PASS })).status, 403, 'the password is not enough now');
  const code = totp.code(secret, step + 1);
  assert.equal((await approve(boss, id, 'admin', { code })).status, 200);
  assert.equal((await approve(boss, id, 'admin', { code })).status, 403, 'a code works once');

  // Once the owner lists where apps may return to, those apps are vetted and need no extra step.
  const listed = await boot(t, { mcp: { redirectHosts: ['app.example'] } });
  await listed.cms.createUser('boss@x.test', PASS, 'admin');
  const boss2 = await signInAs(listed, 'boss@x.test');
  assert.equal((await approve(boss2, await register(listed), 'admin')).status, 200);
});
