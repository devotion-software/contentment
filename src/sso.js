/*
 * Single sign-on with OpenID Connect, or SAML 2.0 (sso.saml, see saml.js), (works with Google, Microsoft Entra ID, Okta, Auth0, Keycloak and others).
 * Authorization code flow with PKCE, a one-time state tied to the browser, a nonce, and full checking of the ID token
 * (signature, issuer, audience, expiry, nonce). Nothing here stores or logs tokens.
 */
import { createHash } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { defineSaml } from './saml.js';

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
const okUrl = (value, allowHttp) => {
  const u = new URL(value);
  if (u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:' && LOCAL.includes(u.hostname)))
    throw new Error(`${value} must be https`);
  return u;
};

export function defineSso(config, { auth, origin, base = '/cms', roles }) {
  if (!config) return null;
  if (auth) throw new TypeError('sso is for built-in logins; with auth.getUser, sign people in on your own site');
  if (!origin) throw new TypeError('sso needs the origin option (your public address), used for the return address');
  const { issuer, clientId, clientSecret } = config;
  const saml = defineSaml(config.saml, { origin, base });
  if (saml && (issuer !== undefined || clientId !== undefined || clientSecret !== undefined))
    throw new TypeError('sso: use either saml or issuer, clientId and clientSecret (OpenID Connect), not both');
  if (
    !saml &&
    (typeof issuer !== 'string' || typeof clientId !== 'string' || !clientId || typeof clientSecret !== 'string' || !clientSecret)
  ) {
    throw new TypeError('sso needs issuer, clientId and clientSecret (or saml)');
  }
  const issuerUrl = saml ? null : okUrl(issuer, true);
  if (
    config.defaultRole !== undefined &&
    config.defaultRole !== null &&
    (!roles.includes(config.defaultRole) || config.defaultRole === 'admin')
  ) {
    throw new TypeError('sso.defaultRole must be editor or publisher (admins are made by hand), or null to only allow existing accounts');
  }
  if (config.admins !== undefined && typeof config.admins !== 'boolean') throw new TypeError('sso.admins must be true or false');
  const lowerList = (list, what) => {
    if (list === undefined) return undefined;
    if (!Array.isArray(list) || list.some((x) => typeof x !== 'string' || !x)) throw new TypeError(`sso.${what} must be a list of text`);
    return list.map((x) => x.toLowerCase());
  };
  return {
    saml,
    issuer,
    issuerUrl,
    clientId,
    clientSecret,
    label: String(config.label ?? 'Single sign-on').slice(0, 40),
    scopes: config.scopes ?? 'openid email profile',
    defaultRole: config.defaultRole ?? null,
    allowedDomains: lowerList(config.allowedDomains, 'allowedDomains'),
    allowedEmails: lowerList(config.allowedEmails, 'allowedEmails'),
    trustEmail: !!config.trustEmail,
    onlySso: !!config.onlySso,
    // false: admins sign in with their password (and two-step code) only, never through the provider.
    admins: config.admins !== false,
    allowHttp: !!issuerUrl && LOCAL.includes(issuerUrl.hostname),
  };
}

export function createSsoClient(sso) {
  let discovered;
  let keys;
  const discover = async () => {
    if (discovered && discovered.at > Date.now() - 3600000) return discovered.doc;
    const res = await fetch(`${sso.issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error('could not read the sign-in provider settings');
    const doc = await res.json();
    if (doc.issuer !== sso.issuer) throw new Error('the provider names a different issuer');
    for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) okUrl(doc[k], sso.allowHttp);
    discovered = { at: Date.now(), doc };
    keys = createRemoteJWKSet(new URL(doc.jwks_uri), { timeout: 10000 });
    return doc;
  };
  const b64 = (buf) => buf.toString('base64url');
  return {
    pkce: (verifier) => b64(createHash('sha256').update(verifier).digest()),
    async authorizeUrl({ redirectUri, state, nonce, challenge }) {
      const doc = await discover();
      const u = new URL(doc.authorization_endpoint);
      for (const [k, v] of Object.entries({
        response_type: 'code',
        client_id: sso.clientId,
        redirect_uri: redirectUri,
        scope: sso.scopes,
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      }))
        u.searchParams.set(k, v);
      return u.href;
    },
    /** Exchanges the code and returns the verified ID token claims. Throws on anything not right. */
    async claims({ code, redirectUri, verifier, nonce }) {
      const doc = await discover();
      const res = await fetch(doc.token_endpoint, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          client_id: sso.clientId,
          client_secret: sso.clientSecret,
          code_verifier: verifier,
        }),
      });
      if (!res.ok) throw new Error('the provider refused the code');
      const { id_token: idToken } = await res.json();
      if (typeof idToken !== 'string' || idToken.length > 10000) throw new Error('no ID token');
      // Only asymmetric signatures: "none" and shared-secret algorithms are never accepted.
      const { payload } = await jwtVerify(idToken, keys, {
        issuer: sso.issuer,
        audience: sso.clientId,
        algorithms: ['RS256', 'RS384', 'RS512', 'ES256', 'ES384', 'PS256'],
        clockTolerance: 30,
      });
      if (payload.nonce !== nonce) throw new Error('nonce does not match');
      return payload;
    },
  };
}
