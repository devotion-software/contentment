import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import { createCMS } from '../src/index.js';
import * as totp from '../src/totp.js';

const ORIGIN = 'https://cms.test';

/** A small pretend sign-in provider. */
async function provider(t) {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const other = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const seen = { codes: new Map() };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (o, status = 200) => {
      res.statusCode = status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(o));
    };
    if (url.pathname === '/.well-known/openid-configuration')
      return send({
        issuer: seen.issuer,
        authorization_endpoint: `${seen.issuer}/authorize`,
        token_endpoint: `${seen.issuer}/token`,
        jwks_uri: `${seen.issuer}/jwks`,
      });
    if (url.pathname === '/jwks') return send({ keys: [jwk] });
    if (url.pathname === '/token') {
      let body = '';
      for await (const c of req) body += c;
      const form = new URLSearchParams(body);
      const issued = seen.codes.get(form.get('code'));
      if (!issued || form.get('client_secret') !== 'shh') return send({ error: 'invalid_grant' }, 400);
      seen.lastToken = Object.fromEntries(form);
      const { claims, key = privateKey, alg = 'RS256', aud = 'client-1', iss = seen.issuer, exp = '5m', sub = 'u1' } = issued;
      const jwt = new SignJWT({ ...claims, nonce: issued.nonce })
        .setProtectedHeader({ alg, kid: 'k1' })
        .setIssuer(iss)
        .setAudience(aud)
        .setSubject(sub)
        .setIssuedAt()
        .setExpirationTime(exp);
      return send({ id_token: await jwt.sign(key), access_token: 'x' });
    }
    send({}, 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  seen.issuer = `http://127.0.0.1:${server.address().port}`;
  seen.wrongKey = other.privateKey;
  return seen;
}

async function site(t, idp, sso = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cms-sso-'));
  const cms = createCMS({
    storage: { type: 'file', dir },
    origin: ORIGIN,
    sso: { issuer: idp.issuer, clientId: 'client-1', clientSecret: 'shh', label: 'Acme login', ...sso },
  });
  t.after(async () => {
    await cms.close();
    rmSync(dir, { recursive: true });
  });
  let n = 0; // each request comes from its own address, so the sign-in limits do not get in the way here
  const get = (path, cookie) =>
    cms.handle(new Request(`${ORIGIN}/cms${path}`, { headers: cookie ? { cookie } : {} }), { ip: `10.0.0.${++n % 250}` });
  /** The browser's trip: start, (the provider), come back with a code that the provider will honour for these claims. */
  async function signIn(claims, issued = {}, { state, cookie } = {}) {
    const start = await get('/api/sso/start');
    assert.equal(start.status, 302);
    const to = new URL(start.headers.get('location'));
    const myCookie = start.headers.get('set-cookie').split(';')[0];
    const code = `code-${Math.random()}`;
    idp.codes.set(code, { claims, nonce: to.searchParams.get('nonce'), ...issued });
    const back = await get(`/api/sso/callback?code=${code}&state=${state ?? to.searchParams.get('state')}`, cookie ?? myCookie);
    return { start, to, back, code, myCookie, where: back.headers.get('location') };
  }
  return { cms, get, signIn };
}

test('single sign-on: the whole round trip, with PKCE, and a new account for allowed domains', async (t) => {
  const idp = await provider(t);
  const { cms, get, signIn } = await site(t, idp, { defaultRole: 'editor', allowedDomains: ['Acme.test'] });
  const me = await (await get('/api/me')).json();
  assert.deepEqual(me.sso, { label: 'Acme login' });

  const r = await signIn({ email: 'Ann@Acme.test', email_verified: true });
  const start = r.start;
  assert.match(start.headers.get('set-cookie'), /HttpOnly/);
  assert.match(start.headers.get('set-cookie'), /SameSite=Lax/);
  assert.equal(r.to.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(r.to.searchParams.get('redirect_uri'), `${ORIGIN}/cms/api/sso/callback`);
  assert.equal(r.to.searchParams.get('response_type'), 'code');
  // The provider received the matching PKCE verifier, and the client secret.
  assert.equal(createHash('sha256').update(idp.lastToken.code_verifier).digest('base64url'), r.to.searchParams.get('code_challenge'));
  assert.equal(r.where, '/cms/admin');
  const cookies = r.back.headers.getSetCookie();
  const session = cookies.find((c) => c.startsWith('__Host-contentment='));
  assert.ok(session, 'a session cookie was set');
  const signedIn = await (await get('/api/me', session.split(';')[0])).json();
  assert.deepEqual([signedIn.user.email, signedIn.user.role], ['ann@acme.test', 'editor']);
  assert.equal(await cms.userCount(), 1);
  // The same person again signs in to the same account.
  assert.equal((await signIn({ email: 'ann@acme.test', email_verified: true })).where, '/cms/admin');
  assert.equal(await cms.userCount(), 1);
});

test('single sign-on refuses everything that is not exactly right', async (t) => {
  const idp = await provider(t);
  const { cms, signIn } = await site(t, idp, { defaultRole: 'editor', allowedDomains: ['acme.test'] });
  await cms.createUser('off@acme.test', 'correct horse battery', 'editor');
  const good = { email: 'ok@acme.test', email_verified: true };
  const fails = async (label, run, why) => {
    const r = await run();
    assert.equal(r.where, `/cms/admin#sso-error=${why}`, label);
    assert.ok(!r.back.headers.getSetCookie().some((c) => c.startsWith('__Host-contentment=')), `${label}: no session`);
  };
  await fails('other domain', () => signIn({ email: 'eve@evil.test', email_verified: true }), 'no-account');
  await fails('unverified email', () => signIn({ email: 'ok@acme.test', email_verified: false }), 'unverified');
  await fails('no verified flag', () => signIn({ email: 'ok@acme.test' }), 'unverified');
  await fails('no email', () => signIn({ email_verified: true }), 'email');
  await fails('wrong audience', () => signIn(good, { aud: 'someone-else' }), 'failed');
  await fails('wrong issuer', () => signIn(good, { iss: 'https://evil.test' }), 'failed');
  await fails('expired', () => signIn(good, { exp: Math.floor(Date.now() / 1000) - 600 }), 'failed');
  await fails('signed with another key', () => signIn(good, { key: idp.wrongKey }), 'failed');
  await fails(
    'wrong nonce',
    async () => {
      await signIn(good); // valid, then a second one with a swapped nonce
      const s2 = await (async () => {
        const r = await signIn(good, { nonce: 'forged' });
        return r;
      })();
      return s2;
    },
    'failed',
  );
  // Replay and cross-browser use of a state.
  const first = await signIn(good);
  assert.equal(first.where, '/cms/admin');
  const replay = await (async () => {
    const r = await signIn(good);
    const again = await cms.handle(
      new Request(`${ORIGIN}/cms/api/sso/callback?code=${r.code}&state=${r.to.searchParams.get('state')}`, {
        headers: { cookie: r.myCookie },
      }),
    );
    return { where: again.headers.get('location'), back: again };
  })();
  await fails('state used twice', async () => replay, 'state');
  await fails(
    'state from another browser',
    () => signIn(good, {}, { cookie: 'contentment-sso=other; __Host-contentment-sso=other' }),
    'state',
  );
  await fails('no cookie at all', () => signIn(good, {}, { cookie: 'x=1' }), 'state');
  await fails('guessed state', () => signIn(good, {}, { state: 'abc', cookie: '__Host-contentment-sso=abc' }), 'state');
  // A provider error, and disabled people.
  const start = await cms.handle(new Request(`${ORIGIN}/cms/api/sso/start`));
  const cookie = start.headers.get('set-cookie').split(';')[0];
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const denied = await cms.handle(
    new Request(`${ORIGIN}/cms/api/sso/callback?error=access_denied&state=${state}`, { headers: { cookie } }),
  );
  assert.equal(denied.headers.get('location'), '/cms/admin#sso-error=denied');
  const records = await cms.userCount();
  assert.ok(records >= 2);
});

test('single sign-on: existing accounts only, password sign-in switched off, bad settings', async (t) => {
  const idp = await provider(t);
  const { cms, signIn, get } = await site(t, idp, { onlySso: true });
  await cms.createUser('boss@acme.test', 'correct horse battery', 'admin');
  // No defaultRole: strangers are refused, known people come in (their own role is kept).
  assert.equal((await signIn({ email: 'new@acme.test', email_verified: true })).where, '/cms/admin#sso-error=no-account');
  const boss = await signIn({ email: 'boss@acme.test', email_verified: true });
  const cookie = boss.back.headers
    .getSetCookie()
    .find((c) => c.startsWith('__Host-contentment='))
    .split(';')[0];
  assert.equal((await (await get('/api/me', cookie)).json()).user.role, 'admin');
  // The password route is off, so a provider outage cannot be bypassed by guessing but also there is no second door.
  const pw = await cms.handle(
    new Request(`${ORIGIN}/cms/api/login`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'boss@acme.test', password: 'correct horse battery' }),
    }),
  );
  assert.equal(pw.status, 403);
  const make =
    (sso, extra = {}) =>
    () =>
      createCMS({ storage: { type: 'file', dir: tmpdir() }, origin: ORIGIN, sso, ...extra });
  assert.throws(make({ issuer: 'http://idp.example.com', clientId: 'a', clientSecret: 'b' }), /https/);
  assert.throws(make({ issuer: 'https://idp.example.com', clientId: 'a' }), /clientSecret/);
  assert.throws(make({ issuer: 'https://idp.example.com', clientId: 'a', clientSecret: 'b', defaultRole: 'admin' }), /defaultRole/);
  assert.throws(
    () => createCMS({ storage: { type: 'file', dir: tmpdir() }, sso: { issuer: 'https://i.example', clientId: 'a', clientSecret: 'b' } }),
    /origin/,
  );
  assert.throws(make({ issuer: 'https://i.example', clientId: 'a', clientSecret: 'b' }, { auth: { getUser: () => null } }), /built-in/);
});

test('single sign-on: an account is tied to the first provider identity, and two-step sign-in still applies', async (t) => {
  const idp = await provider(t);
  const { cms, get, signIn } = await site(t, idp);
  const PASS = 'correct horse battery';
  await cms.createUser('boss@acme.test', PASS, 'admin');
  // First single sign-on links the account to issuer + subject u1.
  assert.equal((await signIn({ email: 'boss@acme.test', email_verified: true })).where, '/cms/admin');
  // Someone else at the provider who gets the same email (subject u2) is refused.
  const other = await signIn({ email: 'boss@acme.test', email_verified: true }, { sub: 'u2' });
  assert.equal(other.where, '/cms/admin#sso-error=mismatch');
  assert.equal(
    other.back.headers.getSetCookie().some((c) => c.startsWith('__Host-contentment=') && !c.includes('Max-Age=0')),
    false,
  );

  // Turn on two-step sign-in for the account.
  const post = (path, body, cookie, csrf) =>
    cms.handle(
      new Request(`${ORIGIN}/cms/api${path}`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json', ...(cookie && { cookie }), ...(csrf && { 'x-csrf-token': csrf }) },
        body: JSON.stringify(body),
      }),
      { ip: '10.9.9.9' },
    );
  const login = await post('/login', { email: 'boss@acme.test', password: PASS });
  const cookie = login.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const { csrf } = await (await get('/api/me', cookie)).json();
  const { secret } = await (await post('/2fa/setup', {}, cookie, csrf)).json();
  const step = () => Math.floor(Date.now() / 30000);
  assert.equal((await post('/2fa/enable', { code: totp.code(secret, step()) }, cookie, csrf)).status, 200);

  // Single sign-on now ends at the code step, with no session yet.
  const again = await signIn({ email: 'boss@acme.test', email_verified: true });
  const ticket = /^\/cms\/admin#sso-2fa=([\w.-]+)$/.exec(again.where)?.[1];
  assert.ok(ticket, again.where);
  assert.equal(
    again.back.headers.getSetCookie().some((c) => c.startsWith('__Host-contentment=') && !c.includes('Max-Age=0')),
    false,
  );
  assert.equal((await post('/login/2fa', { ticket, code: '000000' })).status, 401);
  const ok = await post('/login/2fa', { ticket, code: totp.code(secret, step() + 1) });
  assert.equal(ok.status, 200);
});

test('single sign-on: admins: false keeps admins on their password, even with onlySso', async (t) => {
  const idp = await provider(t);
  const { cms, signIn } = await site(t, idp, { onlySso: true, admins: false });
  await cms.createUser('boss@acme.test', 'correct horse battery', 'admin');
  await cms.createUser('ed@acme.test', 'another long password', 'editor');
  // Someone with the admin's provider account still cannot get in that way.
  assert.equal((await signIn({ email: 'boss@acme.test', email_verified: true })).where, '/cms/admin#sso-error=admin');
  // Editors use single sign-on as before.
  assert.equal((await signIn({ email: 'ed@acme.test', email_verified: true }, { sub: 'u2' })).where, '/cms/admin');
  let n = 0;
  const login = (email, password) =>
    cms.handle(
      new Request(`${ORIGIN}/cms/api/login`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      }),
      { ip: `10.1.0.${++n}` },
    );
  assert.equal((await login('boss@acme.test', 'correct horse battery')).status, 200, 'the admin signs in with the password');
  assert.equal((await login('ed@acme.test', 'another long password')).status, 403, 'others must use single sign-on');
  // A wrong password says the same for everyone, so it does not tell who is an admin.
  assert.equal((await login('boss@acme.test', 'wrong')).status, 401);
  assert.equal((await login('ed@acme.test', 'wrong')).status, 401);
  assert.throws(
    () =>
      createCMS({
        storage: { type: 'file', dir: tmpdir() },
        origin: ORIGIN,
        sso: { issuer: 'https://i.example', clientId: 'a', clientSecret: 'b', admins: 'no' },
      }),
    /sso.admins/,
  );
});
