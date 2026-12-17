// The hosted MCP endpoint (<base>/mcp) and the OAuth sign-in that connects AI apps to it.
import * as s from '../security.js';
import * as oauth from '../oauth.js';
import * as totp from '../totp.js';
import { SiteClient, createServer as createMcpServer } from '../mcp.js';
import { HttpError, RANK, CAPS, BASE_HEADERS, userPath, tokenPath, readBody, json, readJson } from './shared.js';

export function setupHosted(ctx) {
  const { route, storage, records, limits, auth, origin, base, mcpOption } = ctx;

  const mcpOn = !!mcpOption;
  // How often a streamed answer shows signs of life while a tool runs (mcp: { heartbeatMs }, 10 ms to 60 s).
  const beat = mcpOption?.heartbeatMs;
  const mcpHeartbeatMs = Number.isInteger(beat) && beat >= 10 && beat <= 60_000 ? beat : 10_000;
  if (mcpOn && auth)
    throw new TypeError(
      'The hosted MCP endpoint needs the built-in accounts (it signs AI apps in as one of them), so it cannot be used together with the auth option',
    );
  if (mcpOn && !origin)
    throw new TypeError('The hosted MCP endpoint needs the origin option (the public address of the site, such as https://example.com)');
  const issuer = `${origin}${base}/oauth`;
  const mcpUrl = `${origin}${base}/mcp`;
  const mcpOrigins = new Set([origin, ...(mcpOption?.allowedOrigins ?? [])]);
  // Anyone can register an AI app under any name. The site owner can list the only places apps may send people back to.
  const redirectHosts = mcpOption?.redirectHosts;
  if (
    redirectHosts !== undefined &&
    (!Array.isArray(redirectHosts) || !redirectHosts.every((h) => typeof h === 'string' && /^[a-z0-9.-]+(:\d+)?$/i.test(h)))
  ) {
    throw new TypeError('mcp.redirectHosts must be a list of host names, such as ["claude.ai"]');
  }
  const hostAllowed = (uri) => {
    if (!redirectHosts) return true;
    const u = new URL(uri);
    return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || redirectHosts.some((h) => h.toLowerCase() === u.host.toLowerCase());
  };
  const OAUTH_HEADERS = {
    ...BASE_HEADERS,
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
  };
  const oauthJson = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { ...OAUTH_HEADERS, 'content-type': 'application/json' } });
  const oauthError = (error, description, status = 400) => oauthJson({ error, error_description: description }, status);
  const codePath = (code) => `oauth/code_${s.sha256(code)}.json`;
  const refreshPath = (rt) => `oauth/rt_${s.sha256(rt)}.json`;
  const ACCESS_MS = 60 * 60 * 1000;
  const REFRESH_MS = 30 * 86400000;
  const resourceMetadata = () => ({
    resource: mcpUrl,
    authorization_servers: [issuer],
    scopes_supported: Object.keys(oauth.SCOPES),
    bearer_methods_supported: ['header'],
  });

  async function readForm(req) {
    const text = (await readBody(req, 16 * 1024)).toString();
    return Object.fromEntries(new URLSearchParams(text));
  }

  /** Removes a token and, for an AI app connection, every access token issued under it. */
  async function removeToken(id) {
    await records.remove(tokenPath(id));
    for (const t of await records.list('tokens/')) if (t.parent === id) await records.remove(tokenPath(t.id));
  }

  async function mintTokens(family, { clientName }) {
    const u = await records.read(userPath(family.userId));
    if (!u || u.disabled || u.epoch !== family.epoch) throw new HttpError(400, 'invalid_grant');
    const now = Date.now();
    const access = `cmt_${s.token()}`;
    const refresh = `cmr_${s.token()}`;
    await records.create(tokenPath(s.sha256(access)), {
      id: s.sha256(access),
      parent: family.id,
      userId: family.userId,
      epoch: family.epoch,
      name: clientName,
      cap: family.cap,
      created: now,
      expires: now + ACCESS_MS,
      scope: family.scope,
    });
    await records.create(refreshPath(refresh), { family: family.id, created: now, expires: now + REFRESH_MS });
    await records.update(tokenPath(family.id), (row) => row && { ...row, expires: now + REFRESH_MS });
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: ACCESS_MS / 1000,
      refresh_token: refresh,
      scope: Object.entries(oauth.SCOPES).find(([, v]) => v === family.cap)[0],
    };
  }

  async function pruneOauth() {
    const now = Date.now();
    for (const r of await storage.list('oauth/')) {
      if (r.modified < now - REFRESH_MS - 86400000) await storage.delete(r.key).catch(() => {});
    }
  }

  async function confirmPerson(user, b) {
    await limits.hit(`oauth-confirm:${user.id}`, 5);
    const row = await records.read(userPath(user.id));
    if (!row || row.disabled) throw new HttpError(401, 'Sign in again');
    if (row.totp) {
      const given = String(b.code ?? '')
        .replace(/\s/g, '')
        .slice(0, 10);
      // The same one-use rule as signing in: a code seen once cannot be used again.
      await records.update(userPath(user.id), (r) => {
        const step = r?.totp && totp.verify(r.totp.secret, given);
        if (step === null || step === undefined || !(step > r.totp.last))
          throw new HttpError(403, 'Enter the current code from your authenticator app');
        return { ...r, totp: { ...r.totp, last: step } };
      });
    } else if (!(await s.verifyPassword(String(b.password ?? '').slice(0, 200), row.hash))) {
      // An account made through single sign-on has no password of its own unless one was set later.
      throw new HttpError(
        403,
        row.sso
          ? 'Enter your password to give admin access. Signed in with single sign-on and have none? Turn on two-step sign-in under Account first'
          : 'Enter your password to give admin access',
      );
    }
    await limits.clear(`oauth-confirm:${user.id}`);
  }

  route('POST', '/oauth/approve', 'editor', async ({ req, user }) => {
    if (!mcpOn || auth) throw new HttpError(404, 'Not found');
    const b = await readJson(req);
    const client = oauth.readClientId(await ctx.csrfSecret(), b.client_id);
    if (!client || !client.redirects.includes(b.redirect_uri) || !hostAllowed(b.redirect_uri))
      throw new HttpError(400, 'This app is not registered correctly');
    if (!/^[\w-]{43}$/.test(String(b.code_challenge))) throw new HttpError(400, 'The app did not send a valid code challenge');
    if (!Object.hasOwn(CAPS, b.cap)) throw new HttpError(400, 'Choose what the app may do');
    if (RANK[user.role] < RANK[CAPS[b.cap]]) throw new HttpError(403, `Your role (${user.role}) cannot give ${b.cap} access`);
    // Admin access for an app the owner has not vetted needs the person themselves, not just their open session: a
    // phishing page can send someone here, but it cannot type their password or two-step code for them.
    if (b.cap === 'admin' && !redirectHosts) await confirmPerson(user, b);
    const code = s.token();
    await records.create(codePath(code), {
      client: client.id,
      redirect: b.redirect_uri,
      challenge: b.code_challenge,
      userId: user.id,
      cap: b.cap,
      expires: Date.now() + 60000,
    });
    await pruneOauth().catch(() => {});
    const target = new URL(b.redirect_uri);
    target.searchParams.set('code', code);
    if (b.state) target.searchParams.set('state', String(b.state).slice(0, 500));
    return json({ redirect: target.href });
  });

  async function oauthRoutes(req, url, ip, path) {
    if (req.method === 'OPTIONS')
      return new Response(null, { status: 204, headers: { ...OAUTH_HEADERS, 'access-control-max-age': '600' } });
    if (req.method === 'GET' && ['/oauth/.well-known/openid-configuration', '/oauth/.well-known/oauth-authorization-server'].includes(path))
      return oauthJson(oauth.metadata({ issuer, mcp: mcpUrl }));
    if (req.method === 'GET' && path === '/oauth/resource-metadata') return oauthJson(resourceMetadata());
    if (req.method === 'POST' && path === '/oauth/register') {
      await limits.hit(`oauth-register:${ip}`, 30);
      let b;
      try {
        b = JSON.parse((await readBody(req, 8 * 1024)).toString());
      } catch {
        return oauthError('invalid_client_metadata', 'Send JSON');
      }
      const id = oauth.makeClientId(await ctx.csrfSecret(), { name: b?.client_name, redirects: b?.redirect_uris });
      if (!id) return oauthError('invalid_redirect_uri', 'Give 1 to 5 redirect addresses, each https (or http on localhost)');
      const c = oauth.readClientId(await ctx.csrfSecret(), id);
      if (!c.redirects.every(hostAllowed))
        return oauthError('invalid_redirect_uri', 'This site only connects AI apps that return to the addresses its owner allowed');
      return oauthJson(
        {
          client_id: id,
          client_name: c.name,
          redirect_uris: c.redirects,
          token_endpoint_auth_method: 'none',
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
        },
        201,
      );
    }
    if (req.method === 'GET' && path === '/oauth/authorize') {
      const q = url.searchParams;
      const page = (status, body, extra = {}) =>
        new Response(body, {
          status,
          headers: {
            ...BASE_HEADERS,
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'x-frame-options': 'DENY',
            'content-security-policy':
              "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            ...extra,
          },
        });
      const client = oauth.readClientId(await ctx.csrfSecret(), q.get('client_id'));
      // Until the client and its return address are known, nothing is redirected: the person sees an error instead.
      if (!client || !client.redirects.includes(q.get('redirect_uri')))
        return page(400, oauth.errorPage('The app is not registered here, or its return address does not match.'));
      if (!hostAllowed(q.get('redirect_uri')))
        return page(400, oauth.errorPage('This site only connects AI apps that return to the addresses its owner allowed.'));
      if (
        q.get('response_type') !== 'code' ||
        q.get('code_challenge_method') !== 'S256' ||
        !/^[\w-]{43}$/.test(q.get('code_challenge') ?? '')
      )
        return page(400, oauth.errorPage('The app did not use a secure sign-in request (authorization code with PKCE S256).'));
      return page(
        200,
        oauth.consentPage(base, {
          client,
          checked: !!redirectHosts,
          redirect: q.get('redirect_uri'),
          challenge: q.get('code_challenge'),
          state: (q.get('state') ?? '').slice(0, 500),
          cap: oauth.capFromScope(q.get('scope')),
        }),
      );
    }
    if (req.method === 'POST' && path === '/oauth/token') {
      await limits.hit(`oauth-token:${ip}`, 120);
      let f;
      try {
        f = await readForm(req);
      } catch {
        return oauthError('invalid_request', 'Send a form');
      }
      const secretKey = await ctx.csrfSecret();
      const client = oauth.readClientId(secretKey, f.client_id);
      if (!client) return oauthError('invalid_client', 'Unknown client', 401);
      try {
        if (f.grant_type === 'authorization_code') {
          // A code works once: marking it used is a single compare-and-swap, so two requests cannot both win.
          let replayed;
          const row = await records
            .update(codePath(String(f.code)), (r) => {
              if (!r) throw new HttpError(400, 'invalid_grant');
              if (r.used) {
                replayed = r;
                throw new HttpError(400, 'invalid_grant');
              }
              return { ...r, used: true };
            })
            .catch(async (e) => {
              // A code used twice may have been stolen: the connection it made is ended too.
              if (replayed?.family) {
                await removeToken(replayed.family);
                await ctx.audit('system', ip, 'OAuth code reused: connection ended', [replayed.family.slice(0, 12)]);
              }
              throw e;
            });
          const bad =
            !(row.expires >= Date.now()) ||
            row.client !== client.id ||
            row.redirect !== f.redirect_uri ||
            !oauth.pkceOk(row.challenge, f.code_verifier);
          if (bad) {
            await records.remove(codePath(String(f.code))).catch(() => {});
            return oauthError('invalid_grant', 'The code is expired or does not match');
          }
          const u = await records.read(userPath(row.userId));
          if (!u || u.disabled) return oauthError('invalid_grant', 'The account is not available');
          const now = Date.now();
          const family = {
            id: s.sha256(`cmc_${s.token()}`),
            userId: u.id,
            epoch: u.epoch,
            name: `AI app: ${client.name}`.slice(0, 60),
            cap: row.cap,
            created: now,
            expires: now + REFRESH_MS,
            scope: ctx.scopeOf(undefined),
            clientId: client.id,
          };
          await records.create(tokenPath(family.id), family);
          // The used code is kept (until old OAuth records are pruned) so a replay can find and end this connection.
          await records.update(codePath(String(f.code)), (r) => r && { ...r, family: family.id }).catch(() => {});
          return oauthJson(await mintTokens(family, { clientName: family.name }));
        }
        if (f.grant_type === 'refresh_token') {
          const rt = String(f.refresh_token ?? '');
          if (!/^cmr_[\w-]+$/.test(rt) || rt.length > 100) return oauthError('invalid_grant', 'Unknown refresh token');
          let reused;
          const old = await records
            .update(refreshPath(rt), (r) => {
              if (!r) throw new HttpError(400, 'invalid_grant');
              if (r.used) {
                reused = r;
                throw new HttpError(400, 'invalid_grant');
              }
              return { ...r, used: true };
            })
            .catch(async (e) => {
              // Each refresh token works once. Seeing one again means two parties hold it, so the whole connection ends.
              if (reused) {
                const fam = await records.read(tokenPath(reused.family));
                await removeToken(reused.family);
                if (fam) await ctx.audit('system', ip, 'OAuth refresh token reused: connection ended', [fam.name]);
              }
              throw e;
            });
          // Used refresh tokens stay (marked used) until old OAuth records are pruned, so reuse is recognised.
          const family = await records.read(tokenPath(old.family));
          if (!family || old.expires < Date.now() || family.clientId !== client.id)
            return oauthError('invalid_grant', 'The connection was removed or has expired');
          return oauthJson(await mintTokens(family, { clientName: family.name }));
        }
      } catch (e) {
        if (e instanceof HttpError && e.message === 'invalid_grant') return oauthError('invalid_grant', 'The code or token is not valid');
        throw e;
      }
      return oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token');
    }
    return null;
  }

  /** MCP over HTTP: one JSON-RPC message (or batch) per POST, answered as JSON. Runs as the token's owner through the normal API. */
  async function mcpEndpoint(req, ip) {
    const challenge = { 'www-authenticate': `Bearer resource_metadata="${origin}${base}/oauth/resource-metadata"` };
    const fail = (status, message, headers = {}) =>
      new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message } }), {
        status,
        headers: { ...BASE_HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
      });
    // Browsers from other sites must not be able to drive this (DNS rebinding and similar).
    const from = req.headers.get('origin');
    if (from && !mcpOrigins.has(from)) return fail(403, 'Origin not allowed');
    if (req.method !== 'POST') return fail(405, 'Use POST', { allow: 'POST' });
    const header = req.headers.get('authorization') ?? '';
    if (!/^Bearer cmt_[\w-]{1,90}$/.test(header)) return fail(401, 'Authorization needed', challenge);
    const user = await ctx.bearer(header.slice(7), ip);
    if (!user) return fail(401, 'The token is not valid', challenge);
    if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return fail(415, 'Send application/json');
    let msg;
    try {
      msg = JSON.parse((await readBody(req, 1024 * 1024)).toString());
    } catch (e) {
      return fail(e.status === 413 ? 413 : 400, 'Not valid JSON');
    }
    await limits.hit(`mcp:${user.tokenId}`, 600);
    const site = new SiteClient({
      url: `${origin}${base}`,
      token: header.slice(7),
      fetch: async (target, init) => (await ctx.handle(new Request(target, init), { ip })) ?? new Response('{}', { status: 404 }),
    });
    const run = createMcpServer(site, { uploadDir: undefined, heartbeatMs: mcpHeartbeatMs });
    const messages = Array.isArray(msg) ? msg.slice(0, 20) : [msg];
    const answer = async (m, notify) => {
      if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string')
        return { jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32600, message: 'Invalid request' } };
      return run(m, { notify });
    };
    const headers = { ...BASE_HEADERS, 'cache-control': 'no-store' };
    const asks = messages.some((m) => m && typeof m === 'object' && 'id' in m);
    // A client that takes a stream (Streamable HTTP) gets one: progress while tools run, then the answers, as events.
    // Plain JSON otherwise, as before.
    if (asks && /\btext\/event-stream\b/i.test(req.headers.get('accept') ?? '')) {
      const encoder = new TextEncoder();
      let closed = false;
      const stream = new ReadableStream({
        async start(controller) {
          const send = (m) => !closed && controller.enqueue(encoder.encode(`event: message\ndata: ${JSON.stringify(m)}\n\n`));
          // A comment now and then keeps proxies from closing a quiet connection while a tool works.
          const keep = setInterval(() => !closed && controller.enqueue(encoder.encode(': still working\n\n')), mcpHeartbeatMs);
          keep.unref?.();
          try {
            for (const m of messages) {
              const r = await answer(m, send);
              if (r) send(r);
            }
          } finally {
            clearInterval(keep);
            if (!closed) {
              closed = true;
              controller.close();
            }
          }
        },
        cancel() {
          closed = true; // the client left; whatever is running finishes, and nothing more is sent
        },
      });
      return new Response(stream, { headers: { ...headers, 'content-type': 'text/event-stream', 'x-accel-buffering': 'no' } });
    }
    const out = [];
    for (const m of messages) {
      const r = await answer(m);
      if (r) out.push(r);
    }
    if (!out.length) return new Response(null, { status: 202, headers });
    return new Response(JSON.stringify(Array.isArray(msg) ? out : out[0]), { headers: { ...headers, 'content-type': 'application/json' } });
  }

  /** <base>/mcp and <base>/oauth/...: the response, or null for other addresses (and when the endpoint is off). */
  async function serveHosted(req, url, ip, path) {
    if (!mcpOn) return null;
    if (path === '/mcp') return mcpEndpoint(req, ip);
    if (path.startsWith('/oauth/') && path !== '/oauth/approve') return oauthRoutes(req, url, ip, path);
    return null;
  }

  /** The discovery documents AI apps look for at the site root (/.well-known/oauth-...), or null. */
  function wellKnown(req, url) {
    if (mcpOn && req.method === 'GET' && /^\/\.well-known\/oauth-(protected-resource|authorization-server)(\/|$)/.test(url.pathname)) {
      const resource = url.pathname.includes('protected-resource');
      if (url.pathname.endsWith(`${base}/mcp`) || url.pathname.endsWith(`${base}/oauth`) || /well-known\/oauth-[a-z-]+$/.test(url.pathname))
        return resource ? oauthJson(resourceMetadata()) : oauthJson(oauth.metadata({ issuer, mcp: mcpUrl }));
    }
    return null;
  }

  return { removeToken, serveHosted, wellKnown };
}
