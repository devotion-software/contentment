/*
 * OAuth 2.1 for the hosted MCP endpoint: public clients, authorization code with PKCE (S256 only),
 * rotating refresh tokens. Client registration is stateless: a client id is its own name and
 * redirect addresses signed with the site's secret, so anyone can register but nothing is stored.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const SCOPES = {
  'contentment:read': 'read',
  'contentment:edit': 'editor',
  'contentment:publish': 'publisher',
  'contentment:admin': 'admin',
};
export const CAP_LABEL = {
  read: 'Read only: look at content, change nothing',
  editor: 'Edit: save drafts, upload files',
  publisher: 'Edit and publish: can make changes live',
  admin: 'Everything, including managing people',
};
const MAX_REDIRECTS = 5;

const b64 = (x) => Buffer.from(x).toString('base64url');
const mac = (secret, text) => createHmac('sha256', secret).update(`oauth-client:${text}`).digest('base64url');

/** Only https addresses, or http on this computer (for desktop apps). No fragments, no credentials. */
export function validRedirect(text) {
  if (typeof text !== 'string' || text.length > 300) return false;
  let u;
  try {
    u = new URL(text);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password) return false;
  return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname));
}

export function makeClientId(secret, { name, redirects }) {
  const uris = Array.isArray(redirects) ? redirects : [];
  if (!uris.length || uris.length > MAX_REDIRECTS || !uris.every(validRedirect)) return null;
  const body = b64(
    JSON.stringify({
      n:
        String(name || 'AI app')
          .replace(/[^\p{L}\p{N} ._-]/gu, '')
          .slice(0, 60) || 'AI app',
      r: [...new Set(uris)],
    }),
  );
  return `cc.${body}.${mac(secret, body)}`;
}

export function readClientId(secret, id) {
  const m = /^cc\.([\w-]{1,2500})\.([\w-]{43})$/.exec(String(id));
  if (!m) return null;
  const want = Buffer.from(mac(secret, m[1]));
  const got = Buffer.from(m[2]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const { n, r } = JSON.parse(Buffer.from(m[1], 'base64url').toString());
    return typeof n === 'string' && Array.isArray(r) && r.every(validRedirect) ? { id, name: n, redirects: r } : null;
  } catch {
    return null;
  }
}

/** The code challenge must be the S256 of the verifier, compared without leaking where they differ. */
export function pkceOk(challenge, verifier) {
  if (!/^[\w-]{43}$/.test(String(challenge)) || !/^[\w.~-]{43,128}$/.test(String(verifier))) return false;
  const want = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const got = Buffer.from(challenge);
  return want.length === got.length && timingSafeEqual(want, got);
}

export const capFromScope = (scope) => {
  const asked = String(scope ?? '')
    .split(/\s+/)
    .map((x) => SCOPES[x])
    .filter(Boolean);
  const rank = { read: 0, editor: 1, publisher: 2, admin: 3 };
  return asked.sort((a, b) => rank[b] - rank[a])[0] ?? 'editor';
};

export function metadata({ issuer, mcp }) {
  return {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    registration_endpoint: `${issuer}/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: Object.keys(SCOPES),
    resource: mcp,
  };
}

const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const consentPage = (base, data) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect an AI app</title><link rel="stylesheet" href="${base}/admin.css"></head>
<body><main id="app" style="max-width:32rem;margin:3rem auto;padding:0 1rem"><noscript>This page needs JavaScript.</noscript></main>
<script src="${base}/oauth.js" data-base="${esc(base)}" data-client="${esc(data.client.name)}" data-client-id="${esc(data.client.id)}" data-redirect="${esc(data.redirect)}" data-challenge="${esc(data.challenge)}" data-state="${esc(data.state)}" data-cap="${esc(data.cap)}" data-checked="${data.checked ? '1' : ''}"></script></body></html>`;

export const errorPage = (message) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Cannot connect</title></head>
<body style="font-family:system-ui;max-width:32rem;margin:3rem auto;padding:0 1rem"><h1>Cannot connect this app</h1><p>${esc(message)}</p></body></html>`;
