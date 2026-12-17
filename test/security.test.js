import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';
import { PNG } from './fixtures.js';

const ORIGIN = 'https://site.test';
const PASS = 'correct horse battery';

async function boot(t) {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  const cms = createCMS({
    storage: { type: 'file', dir },
    collections: { posts: { fields: { title: 'text', body: 'rich', site: 'link' } } },
    seo: { siteUrl: ORIGIN },
    secureCookies: true,
  });
  t.after(async () => {
    await cms.close();
    rmSync(dir, { recursive: true });
  });
  for (const r of ['admin', 'editor']) await cms.createUser(`${r}@x.test`, PASS, r);
  const raw = (path, init = {}) => cms.handle(new Request(ORIGIN + path, init), { ip: init.ip ?? '3.3.3.3' });
  const login = async (who) => {
    const r = await raw('/cms/api/login', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ email: `${who}@x.test`, password: PASS }),
    });
    const cookie = r.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    const me = await (await raw('/cms/api/me', { headers: { cookie } })).json();
    return { cookie, csrf: me.csrf };
  };
  const as = (who, path, method = 'GET', body, extra = {}) =>
    raw(`/cms/api${path}`, {
      method,
      headers: { origin: ORIGIN, cookie: who.cookie, 'x-csrf-token': who.csrf, 'content-type': 'application/json', ...extra },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
  return { cms, raw, login: login, as };
}

test('paths cannot escape: media, static files, odd URLs', async (t) => {
  const { raw } = await boot(t);
  for (const path of [
    '/cms/media/..%2fcsrf.key',
    '/cms/media/%2e%2e/csrf.key',
    '/cms/media/..%5ccsrf.key',
    '/cms/media/a.png/../../csrf.key',
    '/cms/media/x.png%00.html',
    '/cms//admin.js/../../package.json',
    '/cms/api/../csrf.key',
    '/cms/admin.js%00',
    '/cms/%2e%2e/admin',
    '/cms/media/',
    '/cms/media/%00.png',
  ]) {
    const r = await raw(path);
    if (!r) continue; // the address resolves outside the CMS, so another handler would deal with it
    assert.ok([400, 404].includes(r.status), `${path} -> ${r.status}`);
    assert.doesNotMatch(await r.text(), /[A-Za-z0-9_-]{40,}/, path); // never the secret key's contents
  }
  assert.equal(await raw('/elsewhere'), null);
});

test('CSRF and request-shape tricks are refused', async (t) => {
  const { raw, login, as } = await boot(t);
  const ed = await login('editor');
  const body = JSON.stringify({ type: 'text', value: 'x', rev: 0 });
  const put = (headers) => raw('/cms/api/entries/k', { method: 'PUT', body, headers: { cookie: ed.cookie, ...headers } });
  assert.equal((await put({ origin: ORIGIN, 'content-type': 'text/plain', 'x-csrf-token': ed.csrf })).status, 415); // a plain HTML form can only send this
  assert.equal((await put({ origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', 'x-csrf-token': ed.csrf })).status, 415);
  assert.equal((await put({ origin: 'null', 'content-type': 'application/json', 'x-csrf-token': ed.csrf })).status, 403);
  assert.equal((await put({ origin: `${ORIGIN}.evil.test`, 'content-type': 'application/json', 'x-csrf-token': ed.csrf })).status, 403);
  assert.equal((await put({ origin: ORIGIN, 'content-type': 'application/json' })).status, 403);
  assert.equal((await put({ origin: ORIGIN, 'content-type': 'application/json', 'x-csrf-token': 'x'.repeat(43) })).status, 403);
  // Method override headers do nothing: a GET stays a GET.
  const get = await raw('/cms/api/entries/k', { headers: { cookie: ed.cookie, 'x-http-method-override': 'DELETE', origin: ORIGIN } });
  assert.equal(get.status, 404); // still a GET of something that does not exist, never a delete
  assert.equal((await as(ed, '/entries')).status, 200);
  // Forged and borrowed credentials.
  for (const cookie of [
    '__Host-contentment=' + 'a'.repeat(43),
    '__Host-contentment=',
    '__Host-contentment=../x',
    'contentment=' + ed.cookie.split('=')[1],
  ]) {
    assert.equal((await raw('/cms/api/entries', { headers: { cookie } })).status, 401, cookie);
  }
  for (const auth of ['Bearer cmt_' + 'a'.repeat(43), 'Bearer cmt_' + 'a'.repeat(500), 'Bearer ', 'Basic YTpi']) {
    assert.equal((await raw('/cms/api/entries', { headers: { authorization: auth } })).status, 401, auth.slice(0, 20));
  }
});

test('roles hold, and odd JSON cannot pollute or crash', async (t) => {
  const { raw, login, as } = await boot(t);
  const ed = await login('editor'),
    admin = await login('admin');
  assert.equal((await as(ed, '/users')).status, 403);
  assert.equal((await as(ed, '/users/' + 'a'.repeat(64), 'PATCH', { role: 'admin' })).status, 403);
  assert.equal((await as(ed, '/entries/x/publish', 'POST', { rev: 1 })).status, 403);
  // Names that exist on every object are ordinary keys, not special.
  assert.equal((await as(ed, '/entries/constructor', 'PUT', { type: 'text', value: 'ok', rev: 0 })).status, 200);
  assert.equal((await as(ed, '/entries/toString', 'PUT', { type: 'text', value: 'ok', rev: 0 })).status, 200);
  assert.equal((await as(ed, '/entries/__proto__', 'PUT', { type: 'text', value: 'x', rev: 0 })).status, 400);
  assert.equal({}.polluted, undefined);
  const made = await (
    await as(ed, '/collections/posts/items', 'POST', {
      value: JSON.parse('{"title":"t","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}}}'),
    })
  ).json();
  assert.equal({}.polluted, undefined);
  assert.deepEqual(Object.keys(made.value).sort(), ['body', 'site', 'title']);
  for (const bad of ['[]', '"str"', 'null', '{', '', '{"type":{},"value":{},"rev":{}}']) {
    const r = await raw('/cms/api/entries/q', {
      method: 'PUT',
      body: bad,
      headers: { cookie: ed.cookie, origin: ORIGIN, 'x-csrf-token': ed.csrf, 'content-type': 'application/json' },
    });
    assert.ok(r.status >= 400 && r.status < 500, `${bad} -> ${r.status}`);
  }
  const huge = await raw('/cms/api/entries/q', {
    method: 'PUT',
    body: '{"value":"' + 'a'.repeat(1.2e6) + '"}',
    headers: { cookie: ed.cookie, origin: ORIGIN, 'x-csrf-token': ed.csrf, 'content-type': 'application/json' },
  });
  assert.equal(huge.status, 413);
  for (const body of [
    { email: {}, password: [] },
    { email: null, password: null },
    { email: 'a'.repeat(5000), password: 'b'.repeat(5000) },
  ]) {
    const r = await raw('/cms/api/login', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      ip: '7.7.7.' + Math.floor(Math.random() * 200),
    });
    assert.equal(r.status, 401);
  }
  assert.ok(admin);
  for (const q of [
    '?where.title[]=a',
    '?sort=-title&limit=0',
    '?search=' + 'a'.repeat(5000),
    '?where.title=a&where.title=b',
    '?limit=1e2',
  ]) {
    const r = await raw('/cms/api/public/posts' + q);
    assert.ok(r.status === 200 || r.status === 400, q + r.status);
  }
  assert.equal((await raw('/cms/api/public/posts/..%2f..%2fx')).status, 404);
});

test('script cannot get into pages through content', async (t) => {
  const { cms, login, as } = await boot(t);
  const ed = await login('editor');
  const rich = [
    '<a href="jav&#x09;ascript:alert(1)">x</a>',
    '<a href=" javascript:alert(1)">x</a>',
    '<a href="&#106;avascript:alert(1)">x</a>',
    '<a href="\u0001javascript:alert(1)">x</a>',
    '<img src="x" onerror="alert(1)">',
    '<img src=data:image/svg+xml;base64,PHN2Zz4=>',
    '<svg><script>alert(1)</script></svg>',
    '<math><mtext><script>alert(1)</script></mtext></math>',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    '<object data="javascript:alert(1)"></object>',
    '<embed src="javascript:alert(1)">',
    '<form action="javascript:alert(1)"><button>x</button></form>',
    '<style>@import "javascript:alert(1)"</style>',
    '<base href="//evil.test/">',
    '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
    '<a href="//evil.test" target="_blank">x</a>',
    '<div style="background:url(javascript:alert(1))">x</div>',
    '<scr<script>ipt>alert(1)</scr</script>ipt>',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
    '<a href="vbscript:x">x</a>',
    '<details open ontoggle=alert(1)>',
  ];
  for (const html of rich) {
    const r = await (await as(ed, '/entries/r' + rich.indexOf(html), 'PUT', { type: 'rich', value: html, rev: 0 })).json();
    assert.doesNotMatch(
      r.value ?? '',
      /<script|<iframe|<object|<embed|<form|<style|<base|<meta|<svg|<math|\bon\w+\s*=|javascript:|vbscript:|data:|style=/i,
      html,
    );
    if (/target=/i.test(r.value ?? '')) assert.match(r.value, /rel="noopener noreferrer"/, html);
  }
  for (const href of [
    ' javascript:x',
    '\tjavascript:x',
    'JAVASCRIPT:x',
    'vbscript:x',
    'data:text/html,x',
    '//evil.test',
    '/\\evil.test',
    '\\\\evil.test',
    'java\nscript:x',
    'file:///etc/passwd',
    'blob:x',
  ]) {
    const r = await as(ed, '/entries/l', 'PUT', { type: 'link', value: { href, text: 't' }, rev: 0 });
    assert.equal(r.status, 400, JSON.stringify(href));
  }
  // Text is escaped when pages are rendered on the server.
  const nasty = '"><script>alert(1)</script><img src=x onerror=alert(1)>';
  await as(ed, '/entries/t', 'PUT', { type: 'text', value: nasty, rev: 0 });
  await as(await login('admin'), '/entries/t/publish', 'POST', { rev: 1 });
  const { html } = await cms.renderPage(
    '<head><title>T</title></head><body><h1 data-cms="t">x</h1><a data-cms="t2" href="/a">y</a></body>',
    { url: '/' },
  );
  assert.doesNotMatch(html.replace(/<script type="application\/ld\+json">[^<]*<\/script>/g, ''), /<script|<img/);
  await as(ed, '/entries/t2', 'PUT', { type: 'link', value: { href: '/ok', text: nasty }, rev: 0 });
  await as(await login('admin'), '/entries/t2/publish', 'POST', { rev: 1 });
  assert.doesNotMatch(
    (await cms.renderPage('<a data-cms="t2" href="/a">y</a>', { url: '/' })).html.replace(
      /<script type="application\/ld\+json">[^<]*<\/script>/g,
      '',
    ),
    /<script|<img/,
  );
});

test('uploads and responses carry safe headers', async (t) => {
  const { raw, login, as } = await boot(t);
  const ed = await login('editor');
  const png = PNG;
  const up = await raw('/cms/api/media?name=' + encodeURIComponent('a\r\nSet-Cookie: x=1.png'), {
    method: 'POST',
    body: png,
    headers: { cookie: ed.cookie, origin: ORIGIN, 'x-csrf-token': ed.csrf },
  });
  const m = await up.json();
  const file = await raw(m.url);
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
  assert.match(file.headers.get('content-security-policy'), /sandbox/);
  assert.equal(file.headers.get('set-cookie'), null);
  // Polyglots: a file that starts like an image but carries markup is still served as an image only.
  const poly = await (
    await raw('/cms/api/media', {
      method: 'POST',
      body: Buffer.concat([png, Buffer.from('<script>alert(1)</script>')]),
      headers: { cookie: ed.cookie, origin: ORIGIN, 'x-csrf-token': ed.csrf },
    })
  ).json();
  assert.equal((await raw(poly.url)).headers.get('content-type'), 'image/png');
  const admin = await raw('/cms/admin');
  assert.match(admin.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(admin.headers.get('content-security-policy'), /default-src 'self'/);
  // Each dashboard screen has its own address, with the same page and policy; nothing else under it is served.
  for (const path of ['/cms/admin/media', '/cms/admin/people', '/cms/admin/_pages/'])
    assert.match((await raw(path)).headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/, path);
  for (const path of ['/cms/admin/a/b/c', '/cms/admin/%2e%2e', '/cms/admin/Media', '/cms/admin/nothing-here'])
    assert.equal((await raw(path)).status, 404, path);
  const api = await as(ed, '/entries');
  assert.equal(api.headers.get('cache-control'), 'no-store');
  const login2 = await raw('/cms/api/login', {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'editor@x.test', password: PASS }),
    ip: '8.8.8.8',
  });
  for (const c of login2.headers.getSetCookie()) assert.match(c, /Secure/);
  assert.match(login2.headers.getSetCookie()[0], /HttpOnly/);
  assert.equal((await raw('/cms/api/users/anything', { method: 'OPTIONS' })).status, 404);
});

test('visitor addresses: forwarded headers only behind trusted proxies, IPv6 per /64', async () => {
  const { clientAddress } = await import('../src/security.js');
  const h = (xff) => new Headers(xff ? { 'x-forwarded-for': xff } : {});
  assert.equal(clientAddress(h('6.6.6.6'), '1.2.3.4'), '1.2.3.4', 'without trustProxy the header is ignored');
  assert.equal(clientAddress(h('6.6.6.6, 9.9.9.9'), '10.0.0.1', 1), '9.9.9.9', 'the address your proxy saw, not what the visitor sent');
  assert.equal(clientAddress(h('6.6.6.6, 9.9.9.9, 172.16.0.5'), '10.0.0.1', 2), '9.9.9.9');
  assert.equal(clientAddress(h('9.9.9.9'), undefined, 1), '9.9.9.9', 'platforms that only give the header');
  assert.equal(clientAddress(h(), '::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(clientAddress(h(), '2001:db8:aa:bb:1:2:3:4'), '2001:db8:aa:bb::/64');
  assert.equal(clientAddress(h(), '2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(clientAddress(h('not an address'), undefined, 1), 'unknown');
  assert.equal(clientAddress(h(), undefined), 'unknown');
  assert.throws(() => createCMS({ trustProxy: -1 }), /trustProxy/);
});

test('behind a trusted proxy, visitors get their own sign-in limits; a password reset ends a lockout', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  const cms = createCMS({ storage: { type: 'file', dir }, trustProxy: 1 });
  t.after(async () => {
    await cms.close();
    rmSync(dir, { recursive: true });
  });
  await cms.createUser('a@x.test', PASS, 'admin');
  const login = (email, password, visitor) =>
    cms.handle(
      new Request(`${ORIGIN}/cms/api/login`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-forwarded-for': visitor },
        body: JSON.stringify({ email, password }),
      }),
      { ip: '10.0.0.1' },
    ); // every request arrives from the proxy
  // 60 wrong guesses at other accounts from one visitor exhaust that visitor's limit only.
  for (let i = 0; i < 60; i++) await login(`nobody${i}@x.test`, 'wrong password!', '6.6.6.6');
  assert.equal((await login('a@x.test', PASS, '6.6.6.6')).status, 429);
  assert.equal((await login('a@x.test', PASS, '7.7.7.7')).status, 200, 'another visitor behind the same proxy is not locked out');
  // Faking the header does not escape the limit: the proxy appends the real address.
  assert.equal((await login('a@x.test', PASS, '1.1.1.1, 6.6.6.6')).status, 429);
  // Someone guessing at one account from many addresses locks it, until its password is reset.
  for (let i = 0; i < 31; i++) await login('a@x.test', 'wrong password!', `8.8.${i}.1`);
  assert.equal((await login('a@x.test', PASS, '9.9.9.9')).status, 429);
  await cms.setPassword('a@x.test', 'a brand new long password');
  assert.equal((await login('a@x.test', 'a brand new long password', '9.9.9.9')).status, 200);
});

test('sign-in limits hold across servers sharing one storage, or one rateLimits.store', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const login = (cms, ip) =>
    cms.handle(
      new Request(`${ORIGIN}/cms/api/login`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'a@x.test', password: 'wrong password!' }),
      }),
      { ip },
    );
  // Two servers in front of the same storage: guesses spread over both still add up to one limit of 5.
  const one = createCMS({ storage: { type: 'file', dir } });
  const two = createCMS({ storage: { type: 'file', dir } });
  t.after(() => Promise.all([one.close(), two.close()]));
  await one.createUser('a@x.test', PASS, 'admin');
  const spread = [];
  for (let i = 0; i < 6; i++) spread.push((await login(i % 2 ? two : one, '5.5.5.5')).status);
  assert.deepEqual(spread, [401, 401, 401, 401, 401, 429]);

  // A store the host provides (shared by both servers here) is used instead of storage, with hashed keys.
  const counts = new Map();
  const seen = [];
  const store = {
    hit(key, windowMs) {
      seen.push([key, windowMs]);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return counts.get(key);
    },
    clear: (key) => void counts.delete(key),
  };
  const dir2 = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir2, { recursive: true }));
  const a = createCMS({ storage: { type: 'file', dir: dir2 }, rateLimits: { store } });
  const b = createCMS({ storage: { type: 'file', dir: dir2 }, rateLimits: { store } });
  t.after(() => Promise.all([a.close(), b.close()]));
  await a.createUser('a@x.test', PASS, 'admin');
  const viaStore = [];
  for (let i = 0; i < 6; i++) viaStore.push((await login(i % 2 ? b : a, '6.6.6.6')).status);
  assert.deepEqual(viaStore, [401, 401, 401, 401, 401, 429]);
  assert.ok(seen.length && seen.every(([k, w]) => /^contentment:900000:[a-f0-9]{64}$/.test(k) && w === 900000));
  assert.ok(!seen.some(([k]) => k.includes('a@x.test') || k.includes('6.6.6.6')), 'the store never sees emails or addresses');
  const { readdirSync, existsSync } = await import('node:fs');
  assert.ok(!existsSync(join(dir2, 'limits')) || !readdirSync(join(dir2, 'limits')).length, 'nothing written to storage');

  // A store that cannot count turns attempts away rather than letting them all through.
  const broken = createCMS({ storage: { type: 'file', dir: dir2 }, rateLimits: { store: { hit: () => undefined, clear() {} } } });
  t.after(() => broken.close());
  assert.equal((await login(broken, '7.7.7.7')).status, 429);
  assert.throws(() => createCMS({ rateLimits: { store: {} } }), /rateLimits.store/);
});

test('secrets are compared without leaking how much matched', async () => {
  const { sameSecret } = await import('../src/security.js');
  assert.equal(sameSecret('abc', 'abc'), true);
  assert.equal(sameSecret('abc', 'abd'), false);
  assert.equal(sameSecret('abc', 'abcd'), false);
  for (const bad of [null, undefined, '', 5]) {
    assert.equal(sameSecret(bad, 'abc'), false);
    assert.equal(sameSecret('abc', bad), false);
  }
  assert.equal(sameSecret('', ''), false, 'two missing secrets never match');
});

test('a damaged password hash is a wrong password, not a crash; update can skip writing', async (t) => {
  const { verifyPassword, hashPassword } = await import('../src/security.js');
  for (const bad of ['', 'abc', 'a:b', `${'A'.repeat(24)}:short`, undefined, null, 'x:y:z'])
    assert.equal(await verifyPassword('pw', bad), false, String(bad));
  assert.equal(await verifyPassword('right password', await hashPassword('right password')), true);

  const { createRecords } = await import('../src/records.js');
  const { createStorage } = await import('../src/storage.js');
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const records = createRecords(createStorage({ type: 'file', dir }));
  assert.equal(await records.update('sessions/gone.json', (row) => row && { ...row, a: 1 }), null);
  assert.equal(await records.read('sessions/gone.json'), null, 'no literal null was written');
  const { readdirSync } = await import('node:fs');
  assert.ok(!readdirSync(dir).includes('sessions') || !readdirSync(join(dir, 'sessions')).length);
});

test("with the auth option the session check value changes daily, and yesterday's still works", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  t.after(() => rmSync(dir, { recursive: true }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 5, 1, 12) });
  const cms = createCMS({ storage: { type: 'file', dir }, auth: { getUser: () => ({ id: 'u1', email: 'u@x.test', role: 'editor' }) } });
  t.after(() => cms.close());
  const O = 'https://x.test';
  const { csrf } = await (await cms.handle(new Request(`${O}/cms/api/me`))).json();
  const save = (value) =>
    cms.handle(
      new Request(`${O}/cms/api/entries/k`, {
        method: 'PUT',
        headers: { origin: O, 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ type: 'text', value, rev: 0 }),
      }),
    );
  assert.notEqual((await save('a')).status, 403);
  t.mock.timers.setTime(Date.UTC(2026, 5, 2, 12));
  assert.notEqual((await save('b')).status, 403, "yesterday's value still works");
  t.mock.timers.setTime(Date.UTC(2026, 5, 3, 12));
  assert.equal((await save('c')).status, 403, 'two days later it does not');
  const fresh = (await (await cms.handle(new Request(`${O}/cms/api/me`))).json()).csrf;
  assert.notEqual(fresh, csrf);
});

test('password rules: a site option, with a floor of 8 characters', async (t) => {
  const { checkPassword, passwordRules } = await import('../src/security.js');
  // The default: 12 characters, nothing else.
  assert.throws(() => checkPassword('short'), /12\+ characters/);
  checkPassword('twelve chars');
  const rules = passwordRules({ minLength: 8, uppercase: true, numbers: true, symbols: true });
  assert.equal(rules.hint, '8+ characters, with an uppercase letter, a number and a symbol');
  assert.throws(() => checkPassword('abcdefgh', rules), /uppercase/);
  assert.throws(() => checkPassword('Abcdefg1', rules), /Password needs/);
  checkPassword('Abcdef1!', rules);
  // Characters, not bytes: eight accented letters are eight.
  checkPassword('éééééééé', passwordRules({ minLength: 8 }));
  assert.throws(() => passwordRules({ minLength: 6 }), /8 to 128/);
  assert.throws(() => passwordRules({ digits: true }), /Unknown passwords option/);
  assert.throws(() => passwordRules({ numbers: 'yes' }), /true or false/);
  assert.throws(() => createCMS({ passwords: { minLength: 4 } }), /8 to 128/);

  // The option reaches accounts and /me.
  const dir = mkdtempSync(join(tmpdir(), 'cms-pw-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cms = createCMS({ storage: { type: 'file', dir }, origin: ORIGIN, passwords: { minLength: 8, numbers: true } });
  t.after(() => cms.close());
  await assert.rejects(cms.createUser('a@site.test', 'no numbers here', 'admin'), /a number/);
  await cms.createUser('a@site.test', 'pass1234', 'admin');
  assert.equal(cms.passwordHint, '8+ characters, with a number');
  const me = await (await cms.handle(new Request(`${ORIGIN}/cms/api/me`))).json();
  assert.deepEqual(me.password, { minLength: 8, hint: '8+ characters, with a number' });
});
