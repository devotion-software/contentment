import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';
import { createStorage } from '../src/storage.js';
import { PNG } from './fixtures.js';

const ORIGIN = 'https://site.test';
const PASS = 'correct horse battery';

// TEST_STORAGE runs the whole suite against S3 or a database instead of files.
// It takes a storage config as JSON; each test gets its own table or prefix.
const OTHER = process.env.TEST_STORAGE && JSON.parse(process.env.TEST_STORAGE);
function store(dir) {
  const id = dir.slice(-6);
  if (!OTHER) return { type: 'file', dir };
  if (OTHER.type === 's3') return { ...OTHER, prefix: `run/${id}` };
  return { ...OTHER, table: `t_${id}`, file: join(dir, 'cms.db') };
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  const config = store(dir);
  const cms = createCMS({ storage: config, maxUploadBytes: 1024 });
  for (const role of ['admin', 'publisher', 'editor']) await cms.createUser(`${role}@x.test`, PASS, role);
  const call = async (path, { method = 'GET', body, raw, as, origin = ORIGIN, csrf, ip = '1.1.1.1', headers: extra } = {}) => {
    const headers = { ...extra };
    if (method !== 'GET' && origin) headers.origin = origin;
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (as) {
      headers.cookie = as.cookie;
      headers['x-csrf-token'] = csrf ?? as.csrf;
    }
    const res = await cms.handle(new Request(ORIGIN + '/cms' + path, { method, headers, body: raw ?? (body && JSON.stringify(body)) }), {
      ip,
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, data: res.headers.get('content-type').includes('json') ? JSON.parse(text) : text };
  };
  const login = async (role, password = PASS) => {
    const r = await call('/api/login', { method: 'POST', body: { email: `${role}@x.test`, password } });
    assert.equal(r.status, 200);
    const cookie = r.headers.getSetCookie()[0].split(';')[0];
    const me = await call('/api/me', { as: { cookie } });
    return { cookie, csrf: me.data.csrf, id: me.data.user.id, setCookie: r.headers.getSetCookie()[0] };
  };
  return {
    cms,
    config,
    call,
    login,
    done: async () => {
      await cms.close();
      rmSync(dir, { recursive: true });
    },
  };
}

test('draft, publish, schedule, history, restore', async (t) => {
  const { call, login, done } = await setup();
  t.after(done);
  const ed = await login('editor'),
    pub = await login('publisher');
  const save = (value, rev, as = ed) => call('/api/entries/title', { method: 'PUT', as, body: { type: 'text', value, rev } });
  const publish = (body, as = pub) => call('/api/entries/title/publish', { method: 'POST', as, body });
  assert.equal((await save('One', 0)).data.status, 'unpublished');
  assert.deepEqual((await call('/api/content')).data, {});
  assert.equal((await publish({ rev: 1 }, ed)).status, 403);
  // The editor's draft is theirs: a publisher can publish it once it is shared with them (here by asking for a review).
  assert.equal((await publish({ rev: 1 })).status, 400);
  assert.equal((await publish({ rev: 1, from: 'editor@x.test' })).status, 400);
  await call('/api/entries/title/review', { method: 'POST', as: ed, body: { rev: 1 } });
  assert.equal((await publish({ rev: 1, from: 'editor@x.test' })).status, 200);
  assert.equal((await call('/api/content')).data.title.value, 'One');
  const two = await save('Two', 0);
  assert.equal(two.data.status, 'changed');
  assert.equal((await save('stale', 0)).status, 409);
  await call('/api/entries/title/share', { method: 'POST', as: ed, body: { with: 'all' } });
  // Wide enough that a slow disk (each write is flushed) cannot reach the scheduled time before the first check.
  const at = Date.now() + 400;
  assert.equal((await publish({ rev: two.data.rev, at, from: 'editor@x.test' })).status, 200);
  assert.equal((await call('/api/content')).data.title.value, 'One');
  await new Promise((r) => setTimeout(r, at - Date.now() + 30));
  assert.equal((await call('/api/content')).data.title.value, 'Two');
  const versions = (await call('/api/entries/title/versions', { as: ed })).data;
  assert.deepEqual(
    versions.map((v) => v.state),
    ['live', 'old'],
  );
  const restored = await call('/api/entries/title/restore', { method: 'POST', as: ed, body: { rev: 0, versionId: versions[1].id } });
  assert.equal(restored.data.value, 'One');
  assert.equal(restored.data.status, 'changed');
});

test('drafts are personal until shared or published', async (t) => {
  const { call, login, config, done } = await setup();
  t.after(done);
  const ed = await login('editor'),
    pub = await login('publisher'),
    adm = await login('admin');
  const put = (as, value, rev = 0) => call('/api/entries/home', { method: 'PUT', as, body: { type: 'text', value, rev } });
  const seen = async (as) => (await call('/api/entries?keys=home', { as })).data[0];
  const shared = async (as) => (await seen(as))?.shared.map((d) => [d.by, d.value]);
  await put(pub, 'Live');
  await call('/api/entries/home/publish', { method: 'POST', as: pub, body: { rev: 1 } });

  // Two people edit the same text: each sees their own, visitors see what is live.
  await put(ed, 'Editor draft');
  await put(pub, 'Publisher draft');
  assert.deepEqual([(await seen(ed)).value, (await seen(ed)).mine, (await seen(ed)).status], ['Editor draft', true, 'changed']);
  assert.equal((await seen(pub)).value, 'Publisher draft');
  assert.deepEqual([(await seen(adm)).value, (await seen(adm)).mine, (await seen(adm)).otherDrafts], ['Live', false, 2]);
  assert.deepEqual(await shared(adm), []);
  assert.equal((await call('/api/content')).data.home.value, 'Live');

  // Sharing: with chosen people, with everyone, or nobody again.
  const share = (as, body) => call('/api/entries/home/share', { method: 'POST', as, body });
  assert.equal((await share(adm, { with: 'all' })).status, 400, 'nothing of theirs to share');
  assert.equal((await share(ed, { with: ['not an email'] })).status, 400);
  assert.equal((await share(ed, { with: ['ADMIN@x.test'] })).data.share[0], 'admin@x.test');
  assert.deepEqual(await shared(adm), [['editor@x.test', 'Editor draft']]);
  assert.deepEqual(await shared(pub), []);
  await share(ed, { with: 'all' });
  assert.deepEqual(await shared(pub), [['editor@x.test', 'Editor draft']]);
  // Sharing outlives further edits.
  await put(ed, 'Editor draft 2', (await seen(ed)).rev);
  assert.deepEqual(await shared(pub), [['editor@x.test', 'Editor draft 2']]);
  await share(ed, { with: 'none' });
  assert.deepEqual(await shared(pub), []);

  // Publishing one person's draft leaves the other's alone; discarding takes only your own.
  const mine = await seen(pub);
  await call('/api/entries/home/publish', { method: 'POST', as: pub, body: { rev: mine.rev } });
  assert.equal((await call('/api/content')).data.home.value, 'Publisher draft');
  assert.deepEqual([(await seen(pub)).mine, (await seen(ed)).value], [false, 'Editor draft 2']);
  const gone = await call('/api/entries/home/discard', { method: 'POST', as: ed, body: { rev: (await seen(ed)).rev } });
  assert.deepEqual([gone.data.value, gone.data.mine], ['Publisher draft', false]);
  assert.equal((await call('/api/entries/home/discard', { method: 'POST', as: ed, body: { rev: 0 } })).status, 400);

  // A draft saved as your own value disappears: nothing is waiting.
  assert.equal((await put(ed, 'Publisher draft')).data.mine, false);

  // Rows saved before personal drafts: the single draft belongs to whoever saved it last, shared with everyone.
  const storage = createStorage(config);
  t.after(() => storage.close?.());
  const sha = (await import('node:crypto')).createHash('sha256').update('legacy').digest('hex');
  const legacy = { key: 'legacy', type: 'text', rev: 3, draft: 'Old draft', updatedBy: 'editor@x.test', updatedAt: 1, releases: [] };
  await storage.put(`entries/${sha}.json`, JSON.stringify(legacy), { type: 'application/json' });
  const old = (await call('/api/entries?keys=legacy', { as: pub })).data[0];
  assert.deepEqual([old.value, old.shared[0].by, old.shared[0].value], [null, 'editor@x.test', 'Old draft']);
  const theirs = (await call('/api/entries?keys=legacy', { as: ed })).data[0];
  assert.deepEqual([theirs.value, theirs.mine, theirs.rev], ['Old draft', true, 3]);
  assert.equal((await call('/api/entries/legacy', { method: 'PUT', as: ed, body: { type: 'text', value: 'Newer', rev: 3 } })).status, 200);
  assert.equal((await call('/api/entries?keys=legacy', { as: pub })).data[0].shared[0].value, 'Newer');
});

test('authentication, CSRF and rate limiting', async (t) => {
  const { call, login, done } = await setup();
  t.after(done);
  const ed = await login('editor');
  for (const attr of ['__Host-', 'HttpOnly', 'Secure', 'SameSite=Strict']) assert.match(ed.setCookie, new RegExp(attr));
  const body = { type: 'text', value: 'x', rev: 0 };
  const put = (o) => call('/api/entries/a', { method: 'PUT', body, ...o });
  assert.equal((await put({})).status, 401);
  assert.equal((await put({ as: ed, origin: 'https://evil.test' })).status, 403);
  assert.equal((await put({ as: ed, origin: null })).status, 403);
  assert.equal((await put({ as: ed, csrf: 'wrong' })).status, 403);
  assert.equal((await call('/api/entries')).status, 401);
  const guess = () => call('/api/login', { method: 'POST', ip: '9.9.9.9', body: { email: 'admin@x.test', password: 'nope' } });
  const results = await Promise.all(Array.from({ length: 8 }, guess));
  assert.equal(results.filter((r) => r.status === 401).length, 5);
  assert.equal(results.filter((r) => r.status === 429).length, 3);
});

test('hostile content is stripped or refused', async (t) => {
  const { call, login, done } = await setup();
  t.after(done);
  const ed = await login('editor');
  const put = (key, type, value) => call(`/api/entries/${key}`, { method: 'PUT', as: ed, body: { type, value, rev: 0 } });
  const rich = await put(
    'r',
    'rich',
    '<p onclick="x()">hi<script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">l</a><iframe src="//e"></iframe><svg/onload=alert(1)></p>',
  );
  assert.doesNotMatch(rich.data.value, /script|onerror|onclick|javascript:|iframe|svg|onload/i);
  for (const [i, href] of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html,x',
    '//evil.test',
    '\\\\evil.test',
  ].entries()) {
    assert.equal((await put('l' + i, 'link', { href, text: 't' })).status, 400, href);
  }
  assert.equal((await put('__proto__', 'text', 'x')).status, 400);
  assert.equal((await put('bad', 'script', 'x')).status, 400);
});

test('uploads are checked by content and size', async (t) => {
  const { call, login, done } = await setup();
  t.after(done);
  const ed = await login('editor');
  const up = (raw) => call('/api/media?name=../../evil.html', { method: 'POST', as: ed, raw });
  assert.equal((await up(Buffer.from('<svg onload=alert(1)>'))).status, 415);
  assert.equal((await up(Buffer.alloc(2000))).status, 413);
  const ok = await up(PNG);
  assert.equal(ok.status, 201);
  assert.match(ok.data.url, /^\/cms\/media\/[\w-]+\.png$/);
  const file = await call(ok.data.url.slice(4));
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await call('/media/..%2Fcsrf.key')).status, 404);
});

test('user management', async (t) => {
  const { call, login, done } = await setup();
  t.after(done);
  const admin = await login('admin'),
    ed = await login('editor');
  assert.equal((await call('/api/users', { as: ed })).status, 403);
  assert.equal((await call(`/api/users/${admin.id}`, { method: 'PATCH', as: admin, body: { role: 'editor' } })).status, 400);
  await call(`/api/users/${ed.id}`, { method: 'PATCH', as: admin, body: { disabled: true } });
  assert.equal((await call('/api/entries', { as: ed })).status, 401);
  const weak = await call('/api/users', { method: 'POST', as: admin, body: { email: 'n@x.test', password: 'short', role: 'editor' } });
  assert.equal(weak.status, 400);
});

test('each person can keep their own accent colour', async (t) => {
  const { call, login, done } = await setup();
  t.after(done);
  const ed = await login('editor'),
    pub = await login('publisher');
  const accent = async (who) => (await call('/api/me', { as: who })).data.accent;
  assert.equal(await accent(ed), undefined);
  assert.equal((await call('/api/me/accent', { method: 'PUT', as: ed, body: { color: '#AA3366' } })).status, 200);
  assert.equal(await accent(ed), '#aa3366');
  assert.equal(await accent(pub), undefined);
  for (const color of ['red', '#abc', 'url(x)', '#aa3366; x'])
    assert.equal((await call('/api/me/accent', { method: 'PUT', as: ed, body: { color } })).status, 400, color);
  assert.equal((await call('/api/me/accent', { method: 'PUT', as: ed, body: { color: null } })).status, 200);
  assert.equal(await accent(ed), undefined);
  assert.equal((await call('/api/me/accent', { method: 'PUT', body: { color: '#000000' } })).status, 401);
});

test('host-provided logins', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  const users = { a: { id: 7, email: 'h@x.test', role: 'publisher' }, bad: { id: 8, role: 'superuser' } };
  const cms = createCMS({ storage: store(dir), auth: { getUser: (req) => users[req.headers.get('x-test-user')] ?? null } });
  t.after(async () => {
    await cms.close();
    rmSync(dir, { recursive: true });
  });
  const call = async (path, who, { method = 'GET', body, csrf } = {}) => {
    const headers = { 'x-test-user': who, origin: ORIGIN, 'content-type': 'application/json', ...(csrf && { 'x-csrf-token': csrf }) };
    const res = await cms.handle(new Request(ORIGIN + '/cms' + path, { method, headers, body: body && JSON.stringify(body) }));
    return { status: res.status, data: await res.json() };
  };
  const script = await (await cms.handle(new Request(ORIGIN + '/cms/client/config.js'))).text();
  assert.match(script, /const ALWAYS_CHECK = true;/);
  const me = (await call('/api/me', 'a')).data;
  assert.equal(me.user.role, 'publisher');
  const put = { method: 'PUT', body: { type: 'text', value: 'x', rev: 0 } };
  assert.equal((await call('/api/entries/t', 'a', put)).status, 403); // no CSRF token
  assert.equal((await call('/api/entries/t', 'a', { ...put, csrf: me.csrf })).status, 200);
  assert.equal((await call('/api/entries', 'bad')).status, 401);
  assert.equal((await call('/api/entries', 'nobody')).status, 401);
  assert.equal((await call('/api/login', 'a', { method: 'POST', body: {} })).status, 404);
  assert.equal((await call('/api/users', 'a')).status, 404);
  await assert.rejects(cms.createUser('z@x.test', PASS), /host site/);
});

test('two instances sharing storage lose no edits', async (t) => {
  const { cms, config, call, login, done } = await setup();
  t.after(done);
  const second = createCMS({ storage: config });
  t.after(() => second.close());
  await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? cms : second).createUser(`p${i}@x.test`, PASS)));
  const admin = await login('admin');
  assert.equal((await call('/api/users', { as: admin })).data.length, 15);
  const [a, b] = await Promise.all(
    ['one', 'two'].map((value) => call('/api/entries/same', { method: 'PUT', as: admin, body: { type: 'text', value, rev: 0 } })),
  );
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
});

test('file storage: an unchanged file is not read again, a changed one is', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cms-stamp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const storage = createStorage({ type: 'file', dir });
  const etag = await storage.put('entries/a.json', '{"v":1}', { type: 'application/json' });
  const first = await storage.get('entries/a.json');
  assert.equal(first.etag, etag);
  assert.ok(first.stamp);
  assert.deepEqual(await storage.get('entries/a.json', { ifNoneMatch: etag, ifStamp: first.stamp }), {
    notModified: true,
    stamp: first.stamp,
  });
  // A stamp alone is not enough: the caller must hold a copy.
  assert.equal(String((await storage.get('entries/a.json', { ifStamp: first.stamp })).body), '{"v":1}');
  // Every write puts a new file in place, so the old stamp no longer matches and the new body is read.
  await storage.put('entries/a.json', '{"v":2}', { type: 'application/json', ifMatch: etag });
  const next = await storage.get('entries/a.json', { ifNoneMatch: etag, ifStamp: first.stamp });
  assert.equal(String(next.body), '{"v":2}');
  assert.notEqual(next.stamp, first.stamp);
});

test('bad storage settings are refused', () => {
  assert.throws(() => createCMS({ storage: { type: 's3', bucket: 'b' } }), /needs accessKeyId/);
  const keys = { type: 's3', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's' };
  assert.throws(() => createCMS({ storage: { ...keys, endpoint: 'http://storage.example.com' } }), /https/);
  assert.throws(() => createCMS({ storage: { type: 'ftp' } }), /storage.type/);
});

test('records are stored separately', async (t) => {
  const { config, call, login, done } = await setup();
  t.after(done);
  const pub = await login('publisher');
  const storage = createStorage(config);
  t.after(() => storage.close?.());
  const put = (key, value, rev) => call(`/api/entries/${key}`, { method: 'PUT', as: pub, body: { type: 'text', value, rev } });
  const publish = (key, rev) => call(`/api/entries/${key}/publish`, { method: 'POST', as: pub, body: { rev } });
  await put('Title', 'upper', 0);
  await put('title', 'lower', 0);
  assert.equal((await storage.list('entries/')).length, 2);
  const before = await storage.list('entries/');
  for (let i = 1; i <= 54; i++) {
    const saved = await put('Title', `v${i}`, i);
    assert.equal((await publish('Title', saved.data.rev)).status, 200);
  }
  const versions = (await call('/api/entries/Title/versions', { as: pub })).data;
  assert.equal(versions.length, 50);
  assert.deepEqual([versions[0].value, versions[0].state, versions[49].value], ['v54', 'live', 'v5']);
  assert.equal((await call('/api/content?keys=Title,title,missing')).data.Title.value, 'v54');
  const dir = `history/${(await import('node:crypto')).createHash('sha256').update('Title').digest('hex')}/`;
  assert.equal((await storage.list(dir)).length, 49);
  // Saving one item leaves the others untouched.
  assert.equal((await storage.list('entries/')).length, before.length);
  assert.equal((await call('/api/entries?keys=title', { as: pub })).data[0].value, 'lower');
  const gone = await call('/api/entries/title/discard', { method: 'POST', as: pub, body: { rev: 1 } });
  assert.equal(gone.data.removed, true);
  assert.equal((await put('title', 'again', 0)).data.rev, 2);
});

test('admins cannot all be removed at once', async (t) => {
  const { cms, call, login, done } = await setup();
  t.after(done);
  await cms.createUser('admin2@x.test', PASS, 'admin');
  const a = await login('admin'),
    b = await login('admin2');
  const demote = (who, as) => call(`/api/users/${who.id}`, { method: 'PATCH', as, body: { role: 'editor' } });
  const results = await Promise.all([demote(b, a), demote(a, b)]);
  const ok = results.filter((r) => r.status === 200).length;
  assert.equal(ok, 1, results.map((r) => r.status).join());
});

test('large uploads, and uploads kept outside the main store', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  const main = store(dir);
  const png = Buffer.concat([PNG, randomBytes(9 * 1024 * 1024)]);
  for (const [n, config] of [main, { ...main, media: { type: 'file', dir: join(dir, 'uploads') } }].entries()) {
    const cms = createCMS({ storage: config, auth: { getUser: () => ({ id: 1, role: 'admin' }) } });
    const call = (path, init) => cms.handle(new Request(ORIGIN + path, init));
    const { csrf } = await (await call('/cms/api/me')).json();
    const up = await call('/cms/api/media', { method: 'POST', body: png, headers: { origin: ORIGIN, 'x-csrf-token': csrf } });
    assert.equal(up.status, 201);
    const { url } = await up.json();
    assert.ok(Buffer.from(await (await call(url)).arrayBuffer()).equals(png));
    if (n) assert.equal(readdirSync(join(dir, 'uploads', 'media')).length, 1);
    await cms.close();
  }
  t.after(() => rmSync(dir, { recursive: true }));
});

test('API tokens: scoped, audited and revocable', async (t) => {
  const { call, login, done, cms } = await setup();
  t.after(done);
  const pub = await login('publisher'),
    ed = await login('editor');
  const make = (as, body) => call('/api/tokens', { method: 'POST', as, body });
  assert.equal((await make(ed, { name: 'x', cap: 'publisher' })).status, 403);
  assert.equal((await make(pub, { name: '', cap: 'editor' })).status, 400);
  assert.equal((await make(pub, { name: 'x', cap: 'admin' })).status, 403);
  const read = (await make(pub, { name: 'reader', cap: 'read' })).data;
  const drafts = (await make(pub, { name: 'drafter', cap: 'editor' })).data;
  const full = (await make(pub, { name: 'full', cap: 'publisher' })).data;
  assert.match(full.token, /^cmt_/);
  // A bearer request: no cookie. It needs origin and the CSRF value from /me like any other.
  const as = async (tok) => {
    const me = await cms.handle(new Request(ORIGIN + '/cms/api/me', { headers: { authorization: `Bearer ${tok.token}` } }));
    const { csrf, user } = await me.json();
    return {
      user,
      hdr: { authorization: `Bearer ${tok.token}`, origin: ORIGIN, 'x-csrf-token': csrf, 'content-type': 'application/json' },
    };
  };
  const send = async (who, path, method = 'GET', body) => {
    const res = await cms.handle(
      new Request(ORIGIN + '/cms/api' + path, {
        method,
        headers: who.hdr,
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      }),
    );
    return { status: res.status, data: await res.json() };
  };
  const [r, d, f] = await Promise.all([as(read), as(drafts), as(full)]);
  assert.equal((await send(r, '/entries')).status, 200);
  assert.equal((await send(r, '/entries/a', 'PUT', { type: 'text', value: 'x', rev: 0 })).status, 403);
  const saved = await send(d, '/entries/a', 'PUT', { type: 'text', value: 'x', rev: 0 });
  assert.equal(saved.status, 200);
  assert.match(saved.data.updatedBy, /publisher@x.test via drafter/);
  assert.equal((await send(d, '/entries/a/publish', 'POST', { rev: 1 })).status, 403);
  assert.equal((await send(f, '/entries/a/publish', 'POST', { rev: 1 })).status, 200);
  for (const path of ['/tokens', '/logout', '/password'])
    assert.equal((await send(f, path, path === '/tokens' ? 'GET' : 'POST', {})).status, 403, path);
  // Missing the CSRF value or origin is still refused.
  const bare = await cms.handle(
    new Request(ORIGIN + '/cms/api/entries/a', {
      method: 'PUT',
      headers: { authorization: `Bearer ${full.token}`, 'content-type': 'application/json' },
      body: '{}',
    }),
  );
  assert.equal(bare.status, 403);
  assert.equal((await call('/api/entries', { headers: { authorization: 'Bearer cmt_wrong' } })).status, 401);
  const list = (await call('/api/tokens', { as: pub })).data;
  assert.deepEqual(list.map((x) => x.name).sort(), ['drafter', 'full', 'reader']);
  assert.ok(!JSON.stringify(list).includes(full.token));
  assert.equal((await call(`/api/tokens/${read.id}`, { method: 'DELETE', as: ed })).status, 404);
  await call(`/api/tokens/${full.id}`, { method: 'DELETE', as: pub });
  assert.equal((await send(f, '/entries')).status, 401);
  // Password change ends every token of that user.
  await call('/api/password', { method: 'POST', as: pub, body: { current: PASS, next: 'another long password' } });
  assert.equal((await send(d, '/entries')).status, 401);
});

test('admin-level API tokens cannot add people or change admins', async (t) => {
  const { call, login, done, cms } = await setup();
  t.after(done);
  const admin = await login('admin');
  await cms.createUser('admin2@x.test', PASS, 'admin');
  const tok = (await call('/api/tokens', { method: 'POST', as: admin, body: { name: 'ops', cap: 'admin' } })).data;
  const { csrf } = await (
    await cms.handle(new Request(ORIGIN + '/cms/api/me', { headers: { authorization: `Bearer ${tok.token}` } }))
  ).json();
  const send = async (path, method, body) => {
    const res = await cms.handle(
      new Request(ORIGIN + '/cms/api' + path, {
        method,
        headers: { authorization: `Bearer ${tok.token}`, origin: ORIGIN, 'x-csrf-token': csrf, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      }),
    );
    return { status: res.status, data: await res.json() };
  };
  const users = (await send('/users', 'GET')).data;
  const id = (email) => users.find((u) => u.email === email).id;
  // Adding anyone (and so choosing a password or making an admin) is refused.
  assert.equal((await send('/users', 'POST', { email: 'evil@x.test', password: 'a long enough password', role: 'admin' })).status, 403);
  assert.equal((await send('/users', 'POST', { email: 'new@x.test', password: 'a long enough password', role: 'editor' })).status, 403);
  assert.equal(
    (await call('/api/login', { method: 'POST', body: { email: 'evil@x.test', password: 'a long enough password' } })).status,
    401,
  );
  // Admins cannot be demoted, disabled or re-enabled by a token.
  assert.equal((await send(`/users/${id('admin2@x.test')}`, 'PATCH', { role: 'editor' })).status, 403);
  assert.equal((await send(`/users/${id('admin2@x.test')}`, 'PATCH', { disabled: true })).status, 403);
  await call(`/api/users/${id('admin2@x.test')}`, { method: 'PATCH', as: admin, body: { disabled: true } });
  assert.equal((await send(`/users/${id('admin2@x.test')}`, 'PATCH', { disabled: false })).status, 403);
  // What the admin level is for still works: managing editors and publishers.
  assert.equal((await send(`/users/${id('editor@x.test')}`, 'PATCH', { role: 'publisher' })).status, 200);
  assert.equal((await send(`/users/${id('editor@x.test')}`, 'PATCH', { disabled: true })).status, 200);
  assert.equal((await send(`/users/${id('editor@x.test')}`, 'PATCH', { role: 'admin' })).status, 403);
  // Routes that do not open themselves to tokens stay closed, whatever the token's level.
  for (const [path, method] of [
    ['/export', 'GET'],
    ['/2fa/setup', 'POST'],
    ['/logout', 'POST'],
    ['/password', 'POST'],
    ['/tokens', 'GET'],
    ['/tokens', 'POST'],
    ['/oauth/approve', 'POST'],
  ]) {
    assert.equal((await send(path, method, method === 'GET' ? undefined : {})).status, 403, `${method} ${path}`);
  }
  assert.equal((await send('/audit', 'GET')).status, 200);
  // The dashboard (a signed-in admin) can still add people.
  assert.equal(
    (
      await call('/api/users', {
        method: 'POST',
        as: admin,
        body: { email: 'new@x.test', password: 'a long enough password', role: 'editor' },
      })
    ).status,
    201,
  );
});

test(
  'preview links last as long as they were made for, and expired tokens and sign-in attempts are swept',
  { skip: !!OTHER },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
    t.after(() => rmSync(dir, { recursive: true }));
    const signIn = async (cms) => {
      const r = await cms.handle(
        new Request(ORIGIN + '/cms/api/login', {
          method: 'POST',
          headers: { origin: ORIGIN, 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'a@x.test', password: PASS }),
        }),
        { ip: '1.1.1.1' },
      );
      const cookie = r.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
      const { csrf } = await (await cms.handle(new Request(ORIGIN + '/cms/api/me', { headers: { cookie } }))).json();
      return { cookie, csrf };
    };
    const first = createCMS({ storage: store(dir) });
    await first.createUser('a@x.test', PASS, 'admin');
    const a = await signIn(first);
    const make = async (hours) =>
      (
        await (
          await first.handle(
            new Request(ORIGIN + '/cms/api/previews', {
              method: 'POST',
              headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: a.cookie, 'x-csrf-token': a.csrf },
              body: JSON.stringify({ hours }),
            }),
          )
        ).json()
      ).token;
    const week = await make(168);
    await first.close();
    // Three hours later, a new process signs someone in, which sweeps old records.
    const old = new Date(Date.now() - 3 * 3600000);
    for (const f of readdirSync(join(dir, 'previews'))) utimesSync(join(dir, 'previews', f), old, old);
    // Leftovers the sweep should clear: an expired token, an access token whose connection is gone, an abandoned SSO attempt.
    const put = (key, value) => {
      mkdirSync(join(dir, key, '..'), { recursive: true });
      writeFileSync(join(dir, key), JSON.stringify(value));
    };
    const live = { id: 'b'.repeat(64), userId: 'u', name: 'live', expires: Date.now() + 86400000 };
    put(`tokens/${'a'.repeat(64)}.json`, { id: 'a'.repeat(64), userId: 'u', name: 'old', expires: Date.now() - 1000 });
    put(`tokens/${live.id}.json`, live);
    put(`tokens/${'c'.repeat(64)}.json`, {
      id: 'c'.repeat(64),
      parent: 'd'.repeat(64),
      userId: 'u',
      name: 'orphan',
      expires: Date.now() + 3600000,
    });
    put('sso/abandoned.json', { nonce: 'n', expires: Date.now() - 1000 });
    put('sso/fresh.json', { nonce: 'n', expires: Date.now() + 60000 });
    const second = createCMS({ storage: store(dir) });
    await signIn(second);
    // The sweep runs beside the sign-in; close() waits for it.
    await second.close();
    const third = createCMS({ storage: store(dir) });
    t.after(() => third.close());
    assert.equal((await third.renderPage('<h1>x</h1>', { url: `/?cms-preview=${week}` })).preview, true);
    assert.deepEqual(readdirSync(join(dir, 'tokens')), [`${live.id}.json`]);
    assert.deepEqual(readdirSync(join(dir, 'sso')), ['fresh.json']);
  },
);

test('the browser code is cached: versioned imports, ETags, compression', async (t) => {
  const { cms, done } = await setup();
  t.after(done);
  const get = (path, headers = {}) => cms.handle(new Request(ORIGIN + path, { headers }));
  const main = await get('/cms/client/page/main.js');
  const text = await main.text();
  const v = text.match(/from '\.\/content\.js\?v=([0-9a-f]{16})'/)?.[1];
  assert.ok(v, 'imports carry the version');
  // Every relative import carries it, so a module from one release never loads one from another.
  assert.deepEqual(
    [...text.matchAll(/(?:from|import\()\s*'(\.[^']+)'/g)].filter(([, s]) => !s.endsWith(`?v=${v}`)),
    [],
  );
  // Asked for without the version (as a site links client.js): checked on each use.
  assert.equal(main.headers.get('cache-control'), 'no-cache');
  assert.equal(main.headers.get('x-content-type-options'), 'nosniff');
  const again = await get('/cms/client/page/main.js', { 'if-none-match': main.headers.get('etag') });
  assert.equal(again.status, 304);
  assert.equal(await again.text(), '');
  // With the current version: kept for good.
  assert.match((await get(`/cms/client/page/main.js?v=${v}`)).headers.get('cache-control'), /immutable/);
  assert.equal((await get('/cms/client/page/main.js?v=0000000000000000')).headers.get('cache-control'), 'no-cache');
  // Compressed when the browser accepts it, and the dashboard page links the versioned files.
  const br = await get('/cms/client/page/editor.js', { 'accept-encoding': 'gzip, deflate, br' });
  assert.equal(br.headers.get('content-encoding'), 'br');
  assert.equal(br.headers.get('vary'), 'accept-encoding');
  const gz = await get('/cms/client/page/editor.js', { 'accept-encoding': 'gzip, br;q=0' });
  assert.equal(gz.headers.get('content-encoding'), 'gzip');
  const { gunzipSync } = await import('node:zlib');
  assert.match(gunzipSync(Buffer.from(await gz.arrayBuffer())).toString(), /export async function startEditor/);
  assert.equal((await get('/cms/client/page/editor.js', { 'if-none-match': `W/${gz.headers.get('etag')}` })).status, 304);
  const admin = await (await get('/cms/admin')).text();
  assert.ok(admin.includes(`/cms/client/admin/main.js?v=${v}"`) && admin.includes(`/cms/admin.css?v=${v}"`));
});

test('the browser code: client.js loads its modules, and every module file is served', async (t) => {
  const { cms, done } = await setup();
  t.after(done);
  const loader = await cms.handle(new Request(ORIGIN + '/cms/client.js'));
  assert.match(await loader.text(), /import\(`\$\{BASE\}\/client\/page\/main\.js\?v=[0-9a-f]{16}`\)/);
  const dir = new URL('../src/client/', import.meta.url).pathname;
  const files = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.js') && f.includes('/'));
  assert.ok(files.length > 30);
  for (const f of [...files, 'config.js']) {
    const res = await cms.handle(new Request(`${ORIGIN}/cms/client/${f}`));
    assert.equal(res?.status, 200, `${f} is not served: add it to STATIC in src/core.js`);
    assert.match(res.headers.get('content-type'), /^text\/javascript/);
  }
  // Every import names a file that exists (a typo would only show in the browser).
  for (const f of files) {
    const text = readFileSync(join(dir, f), 'utf8');
    for (const [, path] of text.matchAll(/from '(\.[^']+)'/g)) {
      const target = join(dir, f, '..', path).slice(dir.length);
      assert.ok(files.includes(target) || target === 'config.js', `${f} imports ${path}, which does not exist`);
    }
  }
  assert.equal((await cms.handle(new Request(`${ORIGIN}/cms/client/../package.json`))).status, 404);
  assert.equal((await cms.handle(new Request(`${ORIGIN}/cms/admin.js`)))?.status ?? 404, 404, 'the old single file is gone');
});
