import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { createCMS } from '../src/index.js';
import { samlKeys, samlAnswer, iso } from './saml-idp.js';

const ORIGIN = 'https://cms.test';
const IDP = 'https://idp.test/entity';
const ENTITY = `${ORIGIN}/cms/api/sso/metadata`;
const ACS = `${ORIGIN}/cms/api/sso/callback`;

const idpKeys = samlKeys();
const otherKeys = samlKeys();
const answer = (o = {}) => samlAnswer({ acs: ACS, issuer: IDP, audience: ENTITY, key: idpKeys.privateKey, ...o });

async function site(t, saml = {}, sso = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cms-saml-'));
  const cms = createCMS({
    storage: { type: 'file', dir },
    origin: ORIGIN,
    sso: {
      saml: { entryPoint: 'https://idp.test/sso', idpIssuer: IDP, idpCert: idpKeys.publicKey, ...saml },
      label: 'Acme',
      defaultRole: 'editor',
      allowedDomains: ['acme.test'],
      ...sso,
    },
  });
  t.after(async () => {
    await cms.close();
    rmSync(dir, { recursive: true });
  });
  let n = 0;
  const ip = () => ({ ip: `10.0.1.${++n % 250}` });
  const get = (path, cookie) => cms.handle(new Request(`${ORIGIN}/cms${path}`, { headers: cookie ? { cookie } : {} }), ip());
  const post = (body, origin = 'https://idp.test') =>
    cms.handle(
      new Request(ACS, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
        body: new URLSearchParams(body),
      }),
      ip(),
    );
  /** Starts a sign-in: the browser's cookie and the id of the request sent to the provider. */
  async function start() {
    const res = await get('/api/sso/start');
    assert.equal(res.status, 302);
    const to = new URL(res.headers.get('location'));
    assert.equal(to.origin + to.pathname, 'https://idp.test/sso');
    const request = inflateRawSync(Buffer.from(to.searchParams.get('SAMLRequest'), 'base64')).toString();
    return { cookie: res.headers.get('set-cookie').split(';')[0], requestId: /\bID="([^"]+)"/.exec(request)[1], request };
  }
  /** The whole trip; returns the last response (the finish step's, or the callback's if it failed there). */
  async function signIn(opts = {}, { cookie: otherCookie } = {}) {
    const { cookie, requestId } = await start();
    const back = await post({ SAMLResponse: answer({ inResponseTo: requestId, ...opts }), RelayState: '' });
    if (back.status !== 303) return back;
    const to = new URL(back.headers.get('location'), ORIGIN);
    return get(to.pathname.replace(/^\/cms/, '') + to.search, otherCookie ?? cookie);
  }
  return { cms, dir, get, post, start, signIn };
}

/** The accounts, read from the test store's files (the CMS has no call that lists them with their SSO identity). */
const listUsers = (dir) => readdirSync(join(dir, 'users')).map((f) => JSON.parse(readFileSync(join(dir, 'users', f), 'utf8')));

const problem = (res) => /#sso-error=([\w-]+)/.exec(res.headers.get('location') ?? '')?.[1] ?? null;
const session = (res) => res.headers.getSetCookie().find((c) => c.startsWith('__Host-contentment=') && !c.includes('Max-Age=0'));

test('SAML: a signed answer to our own request signs the person in', async (t) => {
  const { dir, start, signIn } = await site(t);
  const { request } = await start();
  assert.match(request, new RegExp(`AssertionConsumerServiceURL="${ACS}"`));
  assert.match(request, new RegExp(`<saml:Issuer[^>]*>${ENTITY}</saml:Issuer>`));
  const res = await signIn();
  assert.equal(res.status, 302);
  assert.equal(problem(res), null);
  assert.ok(session(res), 'a session cookie is set');
  const users = listUsers(dir);
  const ana = users.find((u) => u.email === 'ana@acme.test');
  assert.equal(ana.role, 'editor');
  assert.equal(ana.sso, true);
  assert.equal(ana.ssoIdentity, `${IDP} ana@acme.test`);
  // A second sign-in with the same identity works; it is now tied to that provider identity.
  assert.ok(session(await signIn()));
});

test('SAML: the email can come from an attribute when the NameID is a persistent id', async (t) => {
  const { dir, signIn } = await site(t);
  const res = await signIn({
    nameID: 'abc-123',
    format: 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
    attributes: { 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress': 'Bo@Acme.test' },
  });
  assert.ok(session(res), problem(res));
  assert.ok(listUsers(dir).some((u) => u.email === 'bo@acme.test'));
  // Without an email anywhere, nobody is signed in.
  const none = await signIn({ nameID: 'xyz', format: 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent' });
  assert.equal(problem(none), 'email');
  // A transient NameID changes every time, so it cannot identify anyone.
  const transient = await signIn({ format: 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient', attributes: { email: 'cy@acme.test' } });
  assert.equal(problem(transient), 'failed');
});

test('SAML: forged, altered, misdirected and unsolicited answers are refused', async (t) => {
  const { start, post, signIn } = await site(t);
  t.mock.method(console, 'error', () => {});
  assert.equal(problem(await signIn({ key: otherKeys.privateKey })), 'failed', 'signed with another key');
  assert.equal(problem(await signIn({ sign: false })), 'failed', 'not signed');
  assert.equal(problem(await signIn({ audience: 'https://elsewhere.test' })), 'failed', 'for another site');
  assert.equal(problem(await signIn({ issuer: 'https://evil.test' })), 'failed', 'from another provider');
  assert.equal(problem(await signIn({ notOnOrAfter: iso(-60000) })), 'failed', 'expired');
  assert.equal(
    problem(await signIn({ after: (xml) => xml.replace('ana@acme.test</saml:NameID>', 'boss@acme.test</saml:NameID>') })),
    'failed',
    'changed after signing',
  );
  // Signature wrapping: the signed assertion stays, and an unsigned one naming someone else is put in front of it.
  const wrapped = await signIn({
    after: (xml) => {
      const signed = /<saml:Assertion[\s\S]*<\/saml:Assertion>/.exec(xml)[0];
      const evil = signed
        .replace(/<ds:Signature[\s\S]*<\/ds:Signature>|<Signature[\s\S]*<\/Signature>/, '')
        .replace(/ID="[^"]+"/, 'ID="_evil"')
        .replace('ana@acme.test', 'boss@acme.test');
      return xml.replace('<saml:Assertion', `${evil}<saml:Assertion`);
    },
  });
  assert.equal(problem(wrapped), 'failed', 'wrapped');
  assert.equal(problem(await signIn({ status: 'urn:oasis:names:tc:SAML:2.0:status:Responder' })), 'denied', 'provider said no');
  // Answers to requests this site never made.
  assert.equal(problem(await post({ SAMLResponse: answer() })), 'failed', 'unsolicited');
  assert.equal(problem(await post({ SAMLResponse: answer({ inResponseTo: '_made-up' }) })), 'failed', 'unknown request');
  // The same answer twice: the request has been used.
  const { requestId } = await start();
  const once = answer({ inResponseTo: requestId });
  assert.equal((await post({ SAMLResponse: once })).status, 303);
  assert.equal(problem(await post({ SAMLResponse: once })), 'failed', 'replayed');
});

test('SAML: only the browser that started the sign-in can finish it, once', async (t) => {
  const { start, post, get } = await site(t);
  const mine = await start();
  const theirs = await start();
  const back = await post({ SAMLResponse: answer({ inResponseTo: mine.requestId }) });
  assert.equal(back.status, 303);
  const finish = new URL(back.headers.get('location'), ORIGIN);
  const path = finish.pathname.replace('/cms', '') + finish.search;
  assert.equal(problem(await get(path, theirs.cookie)), 'state', 'someone else’s browser');
  assert.equal(problem(await get(path)), 'state', 'no cookie');
  // The ticket was used up by the first try, even though it failed.
  assert.equal(problem(await get(path, mine.cookie)), 'state');
  const again = await start();
  const back2 = await post({ SAMLResponse: answer({ inResponseTo: again.requestId }) });
  const finish2 = new URL(back2.headers.get('location'), ORIGIN);
  const ok = await get(finish2.pathname.replace('/cms', '') + finish2.search, again.cookie);
  assert.ok(session(ok));
  assert.equal(problem(await get(finish2.pathname.replace('/cms', '') + finish2.search, again.cookie)), 'state', 'used twice');
});

test('SAML: the account rules of single sign-on still apply', async (t) => {
  const { cms, signIn } = await site(t, {}, { admins: false });
  assert.equal(problem(await signIn({ nameID: 'eve@other.test' })), 'no-account', 'outside the allowed domains');
  await cms.createUser('root@acme.test', 'a-long-password-12345', 'admin');
  assert.equal(problem(await signIn({ nameID: 'root@acme.test' })), 'admin', 'admins use their password');
  assert.ok(session(await signIn()));
  // The account is tied to the first identity: the same email under another NameID is refused.
  const other = await signIn({
    nameID: 'someone-else',
    format: 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
    attributes: { email: 'ana@acme.test' },
  });
  assert.equal(problem(other), 'mismatch');
});

test('SAML: the metadata, and other routes still refuse other sites', async (t) => {
  const { get, cms } = await site(t);
  const res = await get('/api/sso/metadata');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /samlmetadata\+xml/);
  const xml = await res.text();
  assert.match(xml, new RegExp(`entityID="${ENTITY}"`));
  assert.match(xml, new RegExp(`Location="${ACS}"`));
  assert.match(xml, /WantAssertionsSigned="true"/);
  // Only the SAML answer may come from another site.
  const login = await cms.handle(
    new Request(`${ORIGIN}/cms/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://idp.test' },
      body: '{}',
    }),
    { ip: '10.0.2.1' },
  );
  assert.equal(login.status, 403);
  const me = await (await get('/api/me')).json();
  assert.deepEqual(me.sso, { label: 'Acme' });
});

test('SAML: settings are checked', () => {
  const base = { storage: { type: 'file', dir: tmpdir() }, origin: ORIGIN };
  const saml = { entryPoint: 'https://idp.test/sso', idpIssuer: IDP, idpCert: idpKeys.publicKey };
  assert.throws(() => createCMS({ ...base, sso: { saml, issuer: 'https://x.test', clientId: 'a', clientSecret: 'b' } }), /either saml/);
  assert.throws(() => createCMS({ ...base, sso: { saml: { ...saml, entryPoint: 'http://idp.test/sso' } } }), /https/);
  assert.throws(() => createCMS({ ...base, sso: { saml: { ...saml, idpIssuer: '' } } }), /idpIssuer/);
  assert.throws(() => createCMS({ ...base, sso: { saml: { ...saml, idpCert: 'not a certificate' } } }), /idpCert/);
  assert.throws(
    () => createCMS({ ...base, sso: { saml: { ...saml, nameIdFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient' } } }),
    /transient/,
  );
  assert.throws(() => createCMS({ storage: base.storage, sso: { saml } }), /origin/);
});
