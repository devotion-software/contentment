import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS, mailFromEnv } from '../src/index.js';
import { defineMail } from '../src/mail.js';

const ORIGIN = 'https://site.test';
const PASS = 'correct horse battery';

function setup(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-signin-'));
  const sent = [];
  const cms = createCMS({ storage: { type: 'file', dir }, origin: ORIGIN, mail: { send: (m) => sent.push(m) }, ...options });
  t.after(async () => {
    await cms.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let ip = 0;
  const call = async (path, { method = 'GET', body, cookie, csrf, from } = {}) => {
    const headers = {};
    if (method !== 'GET') headers.origin = ORIGIN;
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (cookie) Object.assign(headers, { cookie, 'x-csrf-token': csrf });
    const res = await cms.handle(new Request(ORIGIN + '/cms/api' + path, { method, headers, body: body && JSON.stringify(body) }), {
      ip: from ?? `10.0.0.${++ip % 250}`,
    });
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : null, cookie: res.headers.getSetCookie()[0]?.split(';')[0] };
  };
  const asUser = async (cookie) => ({ cookie, csrf: (await call('/me', { cookie })).data.csrf });
  return { cms, call, sent, asUser };
}

test('the signIn and mail options are checked', () => {
  const dir = mkdtempSync(join(tmpdir(), 'contentment-signin-'));
  const make = (o) => createCMS({ storage: { type: 'file', dir }, origin: ORIGIN, ...o });
  try {
    assert.throws(() => make({ signIn: { methods: ['passkey'] } }), /password or email too/);
    assert.throws(() => make({ signIn: { methods: ['email'] } }), /need the mail option/);
    assert.throws(() => make({ signIn: { methods: ['sms'] } }), /must list some of/);
    assert.throws(
      () => createCMS({ storage: { type: 'file', dir }, signIn: { methods: ['password', 'passkey'] } }),
      /Passkeys need the origin/,
    );
    // Without origin, passkeys are simply not offered.
    assert.deepEqual(createCMS({ storage: { type: 'file', dir } }).signInMethods, ['password']);
    assert.deepEqual(make({}).signInMethods, ['password', 'passkey']);
    assert.throws(() => defineMail({ resend: { apiKey: 're_123456789' } }, ORIGIN), /mail.from/);
    assert.throws(() => defineMail({ from: 'cms@site.test', resend: { apiKey: 'sk_nope' } }, ORIGIN), /Resend API key/);
    assert.throws(() => defineMail({ from: 'cms@site.test', smtp: 'http://mail' }, ORIGIN), /smtp/);
    assert.throws(() => defineMail({ from: 'cms@site.test', smtp: { host: 'mail', port: 0 } }, ORIGIN), /port/);
    assert.throws(() => defineMail({ send() {} }), /origin/);
    assert.equal(defineMail({ from: 'Site <cms@site.test>', resend: { apiKey: 're_123456789' } }, ORIGIN).kind, 'resend');
    assert.equal(defineMail({ from: 'cms@site.test', smtp: { host: 'mail.site.test', user: 'u', pass: 'p' } }, ORIGIN).kind, 'smtp');
    assert.deepEqual(mailFromEnv({ CONTENTMENT_MAIL_FROM: 'a@b.c', CONTENTMENT_SMTP_URL: 'smtps://u:p@h' }), {
      from: 'a@b.c',
      smtp: 'smtps://u:p@h',
    });
    assert.equal(mailFromEnv({}), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Resend: the key goes in a header, and only the status is reported back', async (t) => {
  const seen = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.push({ url, init });
    return new Response('{"message":"echo of the email"}', { status: seen.length === 1 ? 200 : 422 });
  };
  t.after(() => (globalThis.fetch = real));
  const mail = defineMail({ from: 'Site <cms@site.test>', resend: { apiKey: 're_123456789' } }, ORIGIN);
  await mail.send({ to: 'a@site.test', subject: 'Hi', text: 'Body' });
  assert.equal(seen[0].url, 'https://api.resend.com/emails');
  assert.equal(seen[0].init.headers.authorization, 'Bearer re_123456789');
  assert.deepEqual(JSON.parse(seen[0].init.body), { from: 'Site <cms@site.test>', to: ['a@site.test'], subject: 'Hi', text: 'Body' });
  await assert.rejects(mail.send({ to: 'a@site.test', subject: 'Hi', text: 'Body' }), (e) => e.message === 'Resend answered 422');
});

test('email codes: sent only to accounts, work once, and few guesses are allowed', async (t) => {
  const { cms, call, sent } = setup(t, { signIn: { methods: ['email', 'passkey'] } });
  await cms.createUser('ed@site.test', PASS, 'editor');
  const me = (await call('/me')).data;
  assert.deepEqual(me.methods, ['email', 'passkey']);
  assert.equal(me.canReset, false);
  // Passwords are off: right or wrong, they are refused.
  assert.equal((await call('/login', { method: 'POST', body: { email: 'ed@site.test', password: PASS } })).status, 403);

  // An unknown address gets the same answer, and no email.
  assert.equal((await call('/login/code', { method: 'POST', body: { email: 'nobody@site.test' } })).status, 200);
  assert.equal(sent.length, 0);
  assert.equal((await call('/login/code', { method: 'POST', body: { email: 'Ed@Site.test ' } })).status, 200);
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'ed@site.test');
  const code = /code is (\d{6})/.exec(sent[0].text)[1];

  const check = (c) => call('/login/code/check', { method: 'POST', body: { email: 'ed@site.test', code: c } });
  const wrong = code === '000000' ? '111111' : '000000';
  assert.equal((await check(wrong)).status, 401);
  const ok = await check(code);
  assert.equal(ok.status, 200);
  assert.match(ok.cookie, /^__Host-contentment=/);
  assert.equal((await check(code)).status, 401, 'a code works once');

  // Five wrong guesses use the code up, even the right one after.
  await call('/login/code', { method: 'POST', body: { email: 'ed@site.test' } });
  await new Promise((r) => setImmediate(r));
  const next = /code is (\d{6})/.exec(sent.at(-1).text)[1];
  const bad = next === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await check(bad)).status, 401);
  assert.equal((await check(next)).status, 401);
});

test('email codes still ask for the two-step code when it is on', async (t) => {
  const { cms, call, sent, asUser } = setup(t, { signIn: { methods: ['password', 'email'] } });
  await cms.createUser('ed@site.test', PASS, 'editor');
  const login = await call('/login', { method: 'POST', body: { email: 'ed@site.test', password: PASS } });
  const user = await asUser(login.cookie);
  const { secret } = (await call('/2fa/setup', { method: 'POST', ...user })).data;
  const totp = await import('../src/totp.js');
  const totpCode = totp.code(secret, Math.floor(Date.now() / 30000));
  await call('/2fa/enable', { method: 'POST', body: { code: totpCode }, ...user });
  await call('/login/code', { method: 'POST', body: { email: 'ed@site.test' } });
  await new Promise((r) => setImmediate(r));
  const code = /code is (\d{6})/.exec(sent.at(-1).text)[1];
  const r = await call('/login/code/check', { method: 'POST', body: { email: 'ed@site.test', code } });
  assert.equal(r.data.needs2fa, true);
  assert.equal(r.cookie, undefined);
});

// ---- A software passkey: a P-256 key that answers WebAuthn the way a phone or laptop would ----
const cbor = (v) => {
  const head = (major, n) =>
    n < 24
      ? Buffer.from([(major << 5) | n])
      : n < 256
        ? Buffer.from([(major << 5) | 24, n])
        : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  const entries = v instanceof Map ? [...v] : Object.entries(v);
  return Buffer.concat([head(5, entries.length), ...entries.flatMap(([k, x]) => [cbor(k), cbor(x)])]);
};
const sha = (b) => createHash('sha256').update(b).digest();
function softPasskey(origin = ORIGIN) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const id = randomBytes(16);
  const rpHash = sha(new URL(origin).hostname);
  let counter = 0;
  let userHandle;
  const client = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  return {
    id: id.toString('base64url'),
    create(options) {
      userHandle = options.user.id;
      const cose = cbor(
        new Map([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, Buffer.from(jwk.x, 'base64url')],
          [-3, Buffer.from(jwk.y, 'base64url')],
        ]),
      );
      const count = Buffer.alloc(4);
      const authData = Buffer.concat([rpHash, Buffer.from([0x45]), count, Buffer.alloc(16), Buffer.from([0, id.length]), id, cose]);
      return {
        id: id.toString('base64url'),
        rawId: id.toString('base64url'),
        type: 'public-key',
        clientExtensionResults: {},
        response: {
          clientDataJSON: client('webauthn.create', options.challenge).toString('base64url'),
          attestationObject: cbor({ fmt: 'none', attStmt: {}, authData }).toString('base64url'),
          transports: ['internal'],
        },
      };
    },
    get(options, { flags = 0x05 } = {}) {
      const count = Buffer.alloc(4);
      count.writeUInt32BE(++counter);
      const authData = Buffer.concat([rpHash, Buffer.from([flags]), count]);
      const clientData = client('webauthn.get', options.challenge);
      const signature = sign('sha256', Buffer.concat([authData, sha(clientData)]), privateKey);
      return {
        id: id.toString('base64url'),
        rawId: id.toString('base64url'),
        type: 'public-key',
        clientExtensionResults: {},
        response: {
          clientDataJSON: clientData.toString('base64url'),
          authenticatorData: authData.toString('base64url'),
          signature: signature.toString('base64url'),
          userHandle,
        },
      };
    },
  };
}

test('passkeys: added by a signed-in person, then sign in without a password', async (t) => {
  const { cms, call, asUser } = setup(t);
  await cms.createUser('ed@site.test', PASS, 'editor');
  const login = await call('/login', { method: 'POST', body: { email: 'ed@site.test', password: PASS } });
  const user = await asUser(login.cookie);
  const key = softPasskey();

  // Adding one: options (tied to this site), then the device's answer.
  assert.equal((await call('/passkeys/options', { method: 'POST', body: {} })).status, 401);
  const options = (await call('/passkeys/options', { method: 'POST', body: {}, ...user })).data;
  assert.equal(options.rp.id, 'site.test');
  assert.equal(options.authenticatorSelection.userVerification, 'required');
  const made = await call('/passkeys', { method: 'POST', body: { response: key.create(options), name: 'Test key' }, ...user });
  assert.equal(made.status, 201);
  assert.deepEqual(
    made.data.map((k) => k.name),
    ['Test key'],
  );
  // The same answer cannot be used twice: the challenge is gone.
  assert.equal((await call('/passkeys', { method: 'POST', body: { response: key.create(options) }, ...user })).status, 400);

  // Signing in with it: no email, no password.
  const start = (await call('/login/passkey/options', { method: 'POST', body: {} })).data;
  const answer = key.get(start);
  const signedIn = await call('/login/passkey', { method: 'POST', body: { response: answer } });
  assert.equal(signedIn.status, 200);
  assert.match(signedIn.cookie, /^__Host-contentment=/);
  assert.equal((await call('/me', { cookie: signedIn.cookie })).data.user.email, 'ed@site.test');
  // Replaying the same answer fails: each challenge works once.
  assert.equal((await call('/login/passkey', { method: 'POST', body: { response: answer } })).status, 401);
  // Without user verification (fingerprint, face or PIN) it is refused.
  const start2 = (await call('/login/passkey/options', { method: 'POST', body: {} })).data;
  assert.equal((await call('/login/passkey', { method: 'POST', body: { response: key.get(start2, { flags: 0x01 }) } })).status, 401);
  // A passkey made for another site does not work here.
  const stranger = softPasskey('https://evil.test');
  const start3 = (await call('/login/passkey/options', { method: 'POST', body: {} })).data;
  const fake = { ...stranger.get(start3), id: key.id, rawId: key.id };
  fake.response.userHandle = answer.response.userHandle;
  assert.equal((await call('/login/passkey', { method: 'POST', body: { response: fake } })).status, 401);

  // A switched-off account cannot come in with its passkey.
  await cms.createUser('admin@site.test', PASS, 'admin');
  const admin = await asAdmin();
  const id = createHash('sha256').update('ed@site.test').digest('hex');
  await call(`/users/${id}`, { method: 'PATCH', body: { disabled: true }, ...admin });
  const start4 = (await call('/login/passkey/options', { method: 'POST', body: {} })).data;
  assert.equal((await call('/login/passkey', { method: 'POST', body: { response: key.get(start4) } })).status, 401);
  await call(`/users/${id}`, { method: 'PATCH', body: { disabled: false }, ...admin });
  // Admins see how many passkeys each person has.
  assert.equal((await call('/users', admin)).data.find((u) => u.email === 'ed@site.test').passkeys, 1);

  // Removing it, by the person or by an admin, stops it.
  assert.equal(await cms.resetPasskeys('ed@site.test'), 1);
  const start5 = (await call('/login/passkey/options', { method: 'POST', body: {} })).data;
  assert.equal((await call('/login/passkey', { method: 'POST', body: { response: key.get(start5) } })).status, 401);

  async function asAdmin() {
    const r = await call('/login', { method: 'POST', body: { email: 'admin@site.test', password: PASS } });
    return r.cookie ? asUser(r.cookie) : {};
  }
});

test('passkeys: adding one later needs the password again; tokens cannot add them', async (t) => {
  const { cms, call, asUser } = setup(t);
  await cms.createUser('ed@site.test', PASS, 'editor');
  const login = await call('/login', { method: 'POST', body: { email: 'ed@site.test', password: PASS } });
  const user = await asUser(login.cookie);
  const realNow = Date.now;
  t.after(() => (Date.now = realNow));
  Date.now = () => realNow() + 20 * 60 * 1000;
  const stale = await call('/passkeys/options', { method: 'POST', body: {}, ...user });
  assert.equal(stale.status, 403);
  assert.match(stale.data.error, /sign out and in/);
  assert.equal((await call('/passkeys/options', { method: 'POST', body: { password: 'wrong password!' }, ...user })).status, 403);
  assert.equal((await call('/passkeys/options', { method: 'POST', body: { password: PASS }, ...user })).status, 200);
  Date.now = realNow;
  const token = (await call('/tokens', { method: 'POST', body: { name: 'agent', cap: 'editor', days: 1 }, ...user })).data.token;
  const res = await cms.handle(
    new Request(ORIGIN + '/cms/api/passkeys/options', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: ORIGIN },
      body: '{}',
    }),
    { ip: '10.1.1.1' },
  );
  assert.ok([401, 403].includes(res.status));
});
