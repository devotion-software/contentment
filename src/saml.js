/*
 * Single sign-on with SAML 2.0 (Okta, Microsoft Entra ID, Google Workspace, OneLogin, ADFS, Keycloak and others).
 * Checking signed XML is easy to get wrong, so it is left to @node-saml/node-saml (an optional package). On top of it:
 * the assertion must be signed by the provider's certificate and name this site as its audience, it must answer a
 * request this site made (each request works once, shared through storage so several servers agree), the same
 * assertion is never accepted twice, and the browser that started the sign-in has to be the one that finishes it.
 */
import { randomBytes } from 'node:crypto';
import { sha256 } from './security.js';

let lib;
const load = () =>
  (lib ??= import('@node-saml/node-saml').catch(() => {
    lib = undefined;
    throw new Error('sso.saml needs the "@node-saml/node-saml" package: npm install @node-saml/node-saml');
  }));

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
const EMAIL_FORMAT = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';
const TRANSIENT = 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient';
// Where providers usually put the email address, when it is not the NameID itself.
const EMAIL_ATTRIBUTES = [
  'email',
  'mail',
  'urn:oid:0.9.2342.19200300.100.1.3',
  'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress',
  'http://schemas.microsoft.com/identity/claims/emailaddress',
  'emailAddress',
  'Email',
];
const REQUEST_MS = 10 * 60000;

const isPem = (x) => typeof x === 'string' && /-----BEGIN (CERTIFICATE|PUBLIC KEY)-----/.test(x);
const bareCert = (x) => typeof x === 'string' && /^[A-Za-z0-9+/=\s]{200,}$/.test(x);

/** Checks the sso.saml settings. Returns null without them. */
export function defineSaml(saml, { origin, base }) {
  if (saml === undefined || saml === null) return null;
  if (typeof saml !== 'object') throw new TypeError('sso.saml must be an object');
  const { entryPoint, idpIssuer, idpCert } = saml;
  let entry;
  try {
    entry = new URL(entryPoint);
  } catch {
    throw new TypeError('sso.saml.entryPoint must be the provider’s sign-in address (SSO URL)');
  }
  if (entry.protocol !== 'https:' && !(entry.protocol === 'http:' && LOCAL.includes(entry.hostname)))
    throw new TypeError('sso.saml.entryPoint must be https');
  if (typeof idpIssuer !== 'string' || !idpIssuer || idpIssuer.length > 1024)
    throw new TypeError('sso.saml.idpIssuer must be the provider’s entity ID (issuer)');
  const certs = Array.isArray(idpCert) ? idpCert : [idpCert];
  // Several certificates are allowed while the provider rotates its signing certificate.
  if (!certs.length || certs.length > 5 || certs.some((c) => !isPem(c) && !bareCert(c)))
    throw new TypeError('sso.saml.idpCert must be the provider’s signing certificate (PEM text), or a list of them');
  const root = `${origin.replace(/\/+$/, '')}${base}`;
  const entityId = saml.entityId ?? `${root}/api/sso/metadata`;
  if (typeof entityId !== 'string' || !entityId || entityId.length > 1024) throw new TypeError('sso.saml.entityId must be text');
  if (saml.emailAttribute !== undefined && (typeof saml.emailAttribute !== 'string' || !saml.emailAttribute))
    throw new TypeError('sso.saml.emailAttribute must be the name of an attribute');
  const nameIdFormat = saml.nameIdFormat === undefined ? EMAIL_FORMAT : saml.nameIdFormat;
  if (nameIdFormat !== null && typeof nameIdFormat !== 'string') throw new TypeError('sso.saml.nameIdFormat must be text, or null');
  if (nameIdFormat === TRANSIENT) throw new TypeError('sso.saml.nameIdFormat cannot be transient: it changes every sign-in');
  return {
    entryPoint: entry.href,
    idpIssuer,
    idpCert: certs,
    entityId,
    callbackUrl: `${root}/api/sso/callback`,
    emailAttribute: saml.emailAttribute ?? null,
    nameIdFormat,
  };
}

/**
 * storage-backed request ids and assertion ids: records is the CMS's record store (sso/ keys, swept by expiry).
 */
export function createSamlClient(cfg, { records }) {
  const requestPath = (id) => `sso/r-${sha256(id)}.json`;
  const assertionPath = (id) => `sso/a-${sha256(id)}.json`;
  const consumeRow = (key) =>
    records.update(requestPath(key), (r) => (r && !r.used && r.expires > Date.now() ? { ...r, used: true } : null));
  const cache = {
    // value is the time the request was made (the library checks its age); stateHash ties it to one browser.
    async saveAsync(key, value, stateHash = null) {
      const createdAt = Date.now();
      await records.create(requestPath(key), { value, stateHash, createdAt, expires: createdAt + REQUEST_MS });
      return { value, createdAt };
    },
    async getAsync(key) {
      const row = await records.read(requestPath(key));
      return row && !row.used && row.expires > Date.now() ? row.value : null;
    },
    async removeAsync(key) {
      if (key === null) return null;
      const value = await cache.getAsync(key);
      await records.remove(requestPath(key));
      return value;
    },
    // A request works once, even if two copies of the answer arrive together: only one update can mark it used.
    async consumeAsync(key) {
      return (await consumeRow(key))?.value ?? null;
    },
    async saveIfAbsentAsync(key, value, expiresAtMs) {
      return records.create(assertionPath(key), { value, expires: Math.max(expiresAtMs, Date.now() + 60000) });
    },
  };

  const instance = async (extra = {}) => {
    const { SAML } = await load();
    return new SAML({
      entryPoint: cfg.entryPoint,
      issuer: cfg.entityId,
      callbackUrl: cfg.callbackUrl,
      idpCert: cfg.idpCert,
      idpIssuer: cfg.idpIssuer,
      audience: cfg.entityId,
      identifierFormat: cfg.nameIdFormat,
      // The assertion itself must be signed (some providers sign only that, some the response too).
      wantAssertionsSigned: true,
      wantAuthnResponseSigned: false,
      validateInResponseTo: 'always',
      rejectReplayedAssertions: true,
      requestIdExpirationPeriodMs: REQUEST_MS,
      acceptedClockSkewMs: 30000,
      maxAssertionAgeMs: REQUEST_MS,
      disableRequestedAuthnContext: true,
      signatureAlgorithm: 'sha256',
      digestAlgorithm: 'sha256',
      cacheProvider: cache,
      ...extra,
    });
  };

  return {
    /** The address to send the browser to. state ties the answer to this sign-in (stored with the request id). */
    async authorizeUrl(stateHash) {
      const id = `_${randomBytes(20).toString('hex')}`;
      // The library saves the request id as it builds the request; what is saved with it is this sign-in's state.
      const saml = await instance({
        generateUniqueId: () => id,
        cacheProvider: { ...cache, saveAsync: (key, value) => cache.saveAsync(key, value, stateHash) },
      });
      return saml.getAuthorizeUrlAsync('', undefined, {});
    },
    /**
     * Checks a posted SAMLResponse and returns { email, identity, stateHash }. Throws on anything not right.
     * stateHash is what authorizeUrl stored with the request this answers.
     */
    async check(samlResponse) {
      let stateHash = null;
      const saml = await instance({
        cacheProvider: {
          ...cache,
          async consumeAsync(key) {
            const row = await consumeRow(key);
            stateHash = row?.stateHash ?? null;
            return row?.value ?? null;
          },
        },
      });
      const { profile, loggedOut } = await saml.validatePostResponseAsync({ SAMLResponse: samlResponse });
      if (loggedOut || !profile) throw new Error('not a sign-in answer');
      if (!stateHash) throw new Error('the answer is not to a request this site made');
      if (profile.issuer !== cfg.idpIssuer) throw new Error('the answer names a different provider');
      const nameID = profile.nameID;
      if (typeof nameID !== 'string' || !nameID || nameID.length > 512) throw new Error('no NameID');
      if (profile.nameIDFormat === TRANSIENT) throw new Error('the provider sent a transient NameID; ask for a persistent or email one');
      const first = (v) => (Array.isArray(v) ? v[0] : v);
      const names = cfg.emailAttribute ? [cfg.emailAttribute] : EMAIL_ATTRIBUTES;
      let email = names.map((n) => first(profile[n])).find((v) => typeof v === 'string' && v);
      if (!email && !cfg.emailAttribute && profile.nameIDFormat === EMAIL_FORMAT) email = nameID;
      return { email: email ?? '', identity: `${profile.issuer} ${nameID}`, stateHash };
    },
    /** This site's SAML metadata, for the provider's set-up screen. */
    async metadata() {
      const saml = await instance();
      return saml.generateServiceProviderMetadata(null, null);
    },
  };
}
