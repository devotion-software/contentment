import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';
import * as totp from '../src/totp.js';

const ORIGIN = 'https://site.test';
const PASS = 'correct horse battery';
const OTHER = process.env.TEST_STORAGE && JSON.parse(process.env.TEST_STORAGE);

function config(dir) {
  const id = dir.slice(-6);
  return !OTHER
    ? { type: 'file', dir }
    : OTHER.type === 's3'
      ? { ...OTHER, prefix: `run/${id}` }
      : { ...OTHER, table: `a_${id}`, file: join(dir, 'cms.db') };
}
async function setup(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-'));
  const sent = [];
  const make = () =>
    createCMS({
      storage: config(dir),
      origin: ORIGIN,
      mail: {
        send: async (m) => {
          sent.push(m);
        },
      },
      ...extra,
    });
  const cms = make();
  const closers = [cms];
  t.after(async () => {
    for (const c of closers) await c.close();
    rmSync(dir, { recursive: true });
  });
  await cms.createUser('a@x.test', PASS, 'admin');
  const call = async (path, { method = 'POST', body, cookie, csrf, ip = '1.1.1.1', on = cms } = {}) => {
    const res = await on.handle(
      new Request(ORIGIN + '/cms/api' + path, {
        method,
        headers: { origin: ORIGIN, 'content-type': 'application/json', ...(cookie && { cookie }), ...(csrf && { 'x-csrf-token': csrf }) },
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      }),
      { ip },
    );
    return {
      status: res.status,
      data: await res.json(),
      cookie: res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; '),
    };
  };
  const signIn = async (email = 'a@x.test', password = PASS) => {
    const r = await call('/login', { body: { email, password } });
    if (r.status !== 200 || r.data.needs2fa) return r;
    const me = await call('/me', { method: 'GET', cookie: r.cookie });
    return { ...r, csrf: me.data.csrf, me: me.data };
  };
  return {
    cms,
    call,
    signIn,
    sent,
    make: () => {
      const c = make();
      closers.push(c);
      return c;
    },
  };
}
const step = () => Math.floor(Date.now() / 30000);

test('totp matches the RFC 6238 test vector', () => {
  const secret = totp.base32(Buffer.from('12345678901234567890'));
  assert.equal(totp.code(secret, Math.floor(59 / 30)), '287082');
  assert.equal(totp.verify(secret, '287082', 59000), 1);
  assert.equal(totp.verify(secret, '287082', 59000 + 3 * 30000), null);
  assert.equal(totp.verify(secret, '28708', 59000), null);
});

test('two-step sign-in: setup, login, replay, recovery codes, turning off', async (t) => {
  const { call, signIn } = await setup(t);
  // One time step for the whole test: reading the clock again could cross into the next 30 seconds and turn
  // the spent code into a fresh one.
  const now = step();
  const a = await signIn();
  const setup2 = await call('/2fa/setup', { cookie: a.cookie, csrf: a.csrf });
  assert.match(setup2.data.qr, /^<svg/);
  assert.equal((await call('/2fa/enable', { cookie: a.cookie, csrf: a.csrf, body: { code: '000000' } })).status, 400);
  const enabled = await call('/2fa/enable', { cookie: a.cookie, csrf: a.csrf, body: { code: totp.code(setup2.data.secret, now) } });
  assert.equal(enabled.data.recovery.length, 10);
  const { secret } = setup2.data;

  const first = await signIn();
  assert.equal(first.data.needs2fa, true);
  assert.equal(first.cookie, '');
  assert.equal((await call('/login/2fa', { body: { ticket: first.data.ticket, code: '123456' } })).status, 401);
  assert.equal((await call('/login/2fa', { body: { ticket: first.data.ticket + 'x', code: totp.code(secret, now + 1) } })).status, 401);
  // The code used to turn it on is spent; the next time step works once.
  assert.equal((await call('/login/2fa', { body: { ticket: first.data.ticket, code: totp.code(secret, now) } })).status, 401);
  const ok = await call('/login/2fa', { body: { ticket: first.data.ticket, code: totp.code(secret, now + 1) } });
  assert.equal(ok.status, 200);
  assert.match(ok.cookie, /contentment/);
  assert.equal((await call('/login/2fa', { body: { ticket: first.data.ticket, code: totp.code(secret, now + 1) } })).status, 401);

  const recovery = enabled.data.recovery[0];
  const viaRecovery = await call('/login/2fa', { body: { ticket: (await signIn()).data.ticket, code: recovery.toUpperCase() } });
  assert.equal(viaRecovery.status, 200);
  assert.equal((await call('/login/2fa', { body: { ticket: (await signIn()).data.ticket, code: recovery } })).status, 401);

  const me = await call('/me', { method: 'GET', cookie: viaRecovery.cookie });
  assert.equal(me.data.totp, true);
  const off = (body) => call('/2fa/disable', { cookie: viaRecovery.cookie, csrf: me.data.csrf, body });
  assert.equal((await off({ password: 'nope', code: enabled.data.recovery[1] })).status, 403);
  assert.equal((await off({ password: PASS, code: '000000' })).status, 403);
  assert.equal((await off({ password: PASS, code: enabled.data.recovery[1] })).status, 200);
  assert.equal((await signIn()).status, 200);
});

test('too many wrong codes lock the sign-in for a while', async (t) => {
  const { call, signIn, cms } = await setup(t);
  const a = await signIn();
  const s = await call('/2fa/setup', { cookie: a.cookie, csrf: a.csrf });
  await call('/2fa/enable', { cookie: a.cookie, csrf: a.csrf, body: { code: totp.code(s.data.secret, step()) } });
  const { ticket } = (await signIn()).data;
  const tries = [];
  for (let i = 0; i < 7; i++) tries.push((await call('/login/2fa', { body: { ticket, code: String(100000 + i) } })).status);
  assert.deepEqual(tries, [401, 401, 401, 401, 401, 429, 429]);
  assert.equal((await call('/login/2fa', { body: { ticket, code: totp.code(s.data.secret, step() + 1) } })).status, 429);
  assert.ok(cms);
});

test('admin and command line can turn off two-step for a lost device', async (t) => {
  const { call, signIn, cms } = await setup(t);
  const a = await signIn();
  const s = await call('/2fa/setup', { cookie: a.cookie, csrf: a.csrf });
  await call('/2fa/enable', { cookie: a.cookie, csrf: a.csrf, body: { code: totp.code(s.data.secret, step()) } });
  await cms.resetTotp('a@x.test');
  assert.equal((await signIn()).status, 200);
});

test('password reset by email', async (t) => {
  const { call, signIn, sent, cms } = await setup(t);
  const before = await signIn();
  const same = [
    await call('/password/forgot', { body: { email: 'a@x.test' } }),
    await call('/password/forgot', { body: { email: 'nobody@x.test' }, ip: '2.2.2.2' }),
  ];
  assert.deepEqual(
    same.map((r) => [r.status, r.data]),
    [
      [200, { ok: true }],
      [200, { ok: true }],
    ],
  );
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'a@x.test');
  const token = /#reset=([\w-]+)/.exec(sent[0].text)[1];
  assert.match(sent[0].text, /^.*https:\/\/site.test\/cms\/admin#reset=/ms);
  assert.equal((await call('/password/reset', { body: { token: 'wrong', password: 'a brand new password' } })).status, 400);
  assert.equal((await call('/password/reset', { body: { token, password: 'short' } })).status, 400);
  assert.equal((await call('/password/reset', { body: { token, password: 'a brand new password' } })).status, 200);
  assert.equal((await call('/password/reset', { body: { token, password: 'another new password' } })).status, 400);
  assert.equal((await signIn()).status, 401);
  assert.equal((await signIn('a@x.test', 'a brand new password')).status, 200);
  assert.equal((await call('/me', { method: 'GET', cookie: before.cookie })).data.user, null);
  for (let i = 0; i < 4; i++) await call('/password/forgot', { body: { email: 'a@x.test' } });
  assert.ok(sent.length <= 3);
  await cms.setPassword('a@x.test', 'set from the command line');
  assert.equal((await signIn('a@x.test', 'set from the command line')).status, 200);
});

test('no mail option, no reset endpoint; mail needs an origin', async (t) => {
  assert.throws(() => createCMS({ mail: { send() {} } }), /origin/);
  const { call } = await setup(t, { mail: undefined });
  assert.equal((await call('/password/forgot', { body: { email: 'a@x.test' } })).status, 404);
});

test('attempt limits are shared between servers', async (t) => {
  const { call, make } = await setup(t);
  const other = make();
  const results = [];
  for (let i = 0; i < 7; i++)
    results.push(
      (await call('/login', { body: { email: 'a@x.test', password: 'wrong' }, ip: '9.9.9.9', on: i % 2 ? other : undefined })).status,
    );
  assert.deepEqual(results, [401, 401, 401, 401, 401, 429, 429]);
});

test('home page: overview of what needs doing, and a layout kept per person', async (t) => {
  const { call, signIn } = await setup(t, { collections: { news: { fields: { title: { type: 'text', required: true } } } } });
  const a = await signIn();
  const over = await call('/overview', { method: 'GET', cookie: a.cookie });
  assert.equal(over.status, 200);
  assert.equal(over.data.mine.total, 0);
  assert.equal(over.data.reviews, 0);
  assert.deepEqual(over.data.counts[0], { name: 'news', label: 'News', live: 0, all: 0 });
  // The update check is off unless the site turns it on: nothing is asked of npm.
  assert.equal(over.data.updateCheck, false);
  assert.equal(over.data.latest, null);

  const made = await call('/collections/news/items', { cookie: a.cookie, csrf: a.csrf, body: { value: { title: 'Hello' } } });
  assert.equal(made.status, 201);
  const after = await call('/overview', { method: 'GET', cookie: a.cookie });
  assert.equal(after.data.mine.total, 1);
  assert.equal(after.data.mine.items[0].title, 'Hello');
  assert.equal(after.data.counts[0].all, 1);
  assert.equal(after.data.counts[0].live, 0);

  assert.equal(a.me.home, null);
  const layout = [
    { id: 'drafts', size: 'large', hidden: false },
    { id: 'todo', size: 'small', hidden: true },
  ];
  for (const bad of [
    [{ id: 'nope', size: 'small', hidden: false }],
    [{ id: 'todo', size: 'huge', hidden: false }],
    [layout[0], layout[0]],
    'todo',
  ])
    assert.equal((await call('/me/home', { method: 'PUT', cookie: a.cookie, csrf: a.csrf, body: { widgets: bad } })).status, 400);
  assert.equal((await call('/me/home', { method: 'PUT', cookie: a.cookie, csrf: a.csrf, body: { widgets: layout } })).status, 200);
  assert.deepEqual((await call('/me', { method: 'GET', cookie: a.cookie })).data.home, layout);
  assert.equal((await call('/me/home', { method: 'PUT', cookie: a.cookie, csrf: a.csrf, body: { widgets: null } })).status, 200);
  assert.equal((await call('/me', { method: 'GET', cookie: a.cookie })).data.home, null);
  assert.equal((await call('/overview', { method: 'GET' })).status, 401);
});

test('code snippets: admin sessions only (never tokens), and other admins are emailed', async (t) => {
  const { cms, call, signIn, sent } = await setup(t);
  await cms.createUser('b@x.test', PASS, 'admin');
  const a = await signIn();
  const snippets = [{ name: 'Analytics', place: 'bodyEnd', pages: [], code: '<script src="https://stats.test/s.js"></script>' }];
  const saved = await call('/code', { method: 'PUT', cookie: a.cookie, csrf: a.csrf, body: { snippets, rev: 0 } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const mail = sent.find((m) => m.to === 'b@x.test');
  assert.match(mail.subject, /Code snippets changed/);
  assert.match(mail.text, /a@x\.test changed/);
  assert.doesNotMatch(mail.text, /stats\.test/); // names only, never the code
  assert.ok(!sent.some((m) => m.to === 'a@x.test' && /Code/.test(m.subject)));

  const tok = await call('/tokens', { cookie: a.cookie, csrf: a.csrf, body: { name: 'full', cap: 'admin' } });
  assert.equal(tok.status, 201, JSON.stringify(tok.data));
  const bearer = async (path, method, body) => {
    const me = await (
      await cms.handle(new Request(ORIGIN + '/cms/api/me', { headers: { authorization: `Bearer ${tok.data.token}` } }))
    ).json();
    const res = await cms.handle(
      new Request(ORIGIN + '/cms/api' + path, {
        method,
        headers: { authorization: `Bearer ${tok.data.token}`, origin: ORIGIN, 'x-csrf-token': me.csrf, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      }),
    );
    return res.status;
  };
  assert.equal(await bearer('/code', 'GET'), 403);
  assert.equal(await bearer('/code', 'PUT', { snippets: [], rev: 1 }), 403);
  assert.equal(await bearer('/code/off', 'POST', { off: true }), 403);
  assert.equal(await bearer('/settings', 'PUT', { css: 'a{}' }), 403);
});
