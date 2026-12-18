// Who is asking: sessions, API tokens, host-site sign-in, password and two-step sign-in, single sign-on and password reset.
import { createHmac, randomBytes } from 'node:crypto';
import qrcode from 'qrcode-generator';
import * as s from '../security.js';
import * as totp from '../totp.js';
import { Conflict } from '../storage.js';
import { cleanScope, narrow } from '../access.js';
import { HttpError, RANK, CAPS, SESSION_MS, BASE_HEADERS, userPath, sessionPath, tokenPath, json, readJson, readBody } from './shared.js';

export function setupSessions(ctx) {
  const {
    route,
    builtIn,
    storage,
    records,
    limits,
    collections,
    auth,
    mail,
    signIn,
    origin,
    base,
    adminUrl,
    secureCookies,
    sso,
    ssoConfig,
    richText,
  } = ctx;
  const COOKIE = secureCookies ? '__Host-contentment' : 'contentment';
  const dummyHash = auth ? null : s.hashPassword(s.token());

  let secret;
  async function csrfSecret() {
    if (secret) return secret;
    let found = await storage.get('csrf.key');
    if (!found) {
      await storage.verify();
      await storage.put('csrf.key', s.token(), { onlyIfNew: true }).catch((e) => {
        if (!(e instanceof Conflict)) throw e;
      });
      found = await storage.get('csrf.key');
    }
    return (secret = found.body.toString());
  }

  async function externalSession(req, context) {
    // Headers only, so getUser can never consume an upload or JSON body.
    const u = await auth.getUser(new Request(req.url, { method: req.method, headers: req.headers }), context);
    // Anything unexpected means "not signed in".
    if (!u || !Object.hasOwn(RANK, u.role) || !['string', 'number'].includes(typeof u.id) || u.id === '') return null;
    const id = String(u.id);
    // The session check value changes every day; the previous day's still works, so an open page keeps working.
    const day = Math.floor(Date.now() / 86400000);
    const mac = async (d) =>
      createHmac('sha256', await csrfSecret())
        .update(`${id}:${d}`)
        .digest('base64url');
    const [csrf, csrfPrevious] = [await mac(day), await mac(day - 1)];
    let scope;
    try {
      scope = cleanScope(u.scope, collections);
    } catch {
      scope = { pages: false, collections: [] };
    } // unreadable limits mean no access
    return { id, email: String(u.email || id).slice(0, 200), role: u.role, csrf, csrfPrevious, scope };
  }

  /** Agent tokens: act as their owner, never above the cap, and stop when the owner changes password or is disabled. */
  async function bearer(token, ip) {
    const hash = s.sha256(token);
    const rec = token.length <= 100 ? await records.read(tokenPath(hash)) : null;
    // A token made for an AI app stops working as soon as its connection is removed.
    const alive = rec && rec.expires > Date.now() && !rec.kind && (!rec.parent || (await records.read(tokenPath(rec.parent))));
    const u = alive ? await records.read(userPath(rec.userId)) : null;
    if (!u || u.disabled || u.epoch !== rec.epoch) {
      await limits.hit(`tokfail:${ip}`, 30);
      return null;
    }
    const role = RANK[u.role] <= RANK[CAPS[rec.cap]] ? u.role : CAPS[rec.cap];
    const csrf = createHmac('sha256', await csrfSecret())
      .update(`token:${hash}`)
      .digest('base64url');
    return {
      id: u.id,
      email: `${u.email} via ${rec.name}`.slice(0, 200),
      account: u.email, // the person behind the token: their drafts are the token's
      role,
      csrf,
      cap: rec.cap,
      tokenId: hash,
      scope: narrow(u.scope, rec.scope),
    };
  }

  async function session(req, ip) {
    const header = req.headers.get('authorization') ?? '';
    if (/^Bearer cmt_/.test(header)) return bearer(header.slice(7), ip);
    const m = (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='));
    if (!m) return null;
    const tokenHash = s.sha256(m.slice(COOKIE.length + 1));
    const found = await records.read(sessionPath(tokenHash));
    if (!found || !(found.expires > Date.now()) || !found.userId) return null; // a half-written session is no session
    const u = await records.read(userPath(found.userId));
    // Raising a user's epoch ends all of their sessions at once.
    return u && !u.disabled && u.epoch === found.epoch
      ? {
          id: u.id,
          email: u.email,
          role: u.role,
          csrf: found.csrf,
          tokenHash,
          totp: !!u.totp,
          scope: u.scope,
          accent: u.accent,
          signedInAt: found.expires - SESSION_MS, // adding a passkey needs a recent sign-in
        }
      : null;
  }

  const cookies = (value, age) => {
    const tail = `Path=/; SameSite=Strict; Max-Age=${age}${secureCookies ? '; Secure' : ''}`;
    // The second cookie is only a hint, so visitors never make an auth request.
    return [`${COOKIE}=${value}; HttpOnly; ${tail}`, `contentment_editor=${age ? 1 : ''}; ${tail}`];
  };

  const startSession = async (u, ip) => {
    await ctx.audit(u, ip, 'LOGIN');
    const t = s.token();
    await records.create(sessionPath(s.sha256(t)), { userId: u.id, epoch: u.epoch, csrf: s.token(), expires: Date.now() + SESSION_MS });
    startSweep();
    return json({ ok: true }, 200, cookies(t, SESSION_MS / 1000));
  };
  /** Whether this person may sign in other than through single sign-on (onlySso keeps everyone but, maybe, admins to it). */
  const directAllowed = (u) => !ssoConfig?.onlySso || (!ssoConfig.admins && u.role === 'admin');
  const sign = async (text) =>
    createHmac('sha256', await csrfSecret())
      .update(text)
      .digest('base64url');

  /** Proof that the first sign-in step passed, for the two-step code to follow (5 minutes). */
  async function twoStepTicket(u) {
    const expires = Date.now() + 5 * 60 * 1000;
    return `${u.id}.${u.epoch}.${expires}.${await sign(`2fa:${u.id}:${u.epoch}:${expires}`)}`;
  }

  // ---- Single sign-on ------------------------------------------------------------------
  const SSO_COOKIE = secureCookies ? '__Host-contentment-sso' : 'contentment-sso';
  const ssoCookie = (value, age) =>
    `${SSO_COOKIE}=${value}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${age}${secureCookies ? '; Secure' : ''}`; // Lax: the return trip is a cross-site link
  const ssoRedirect = (location, cookies = []) => {
    const headers = new Headers({ ...BASE_HEADERS, location, 'cache-control': 'no-store' });
    for (const c of cookies) headers.append('set-cookie', c);
    return new Response(null, { status: 302, headers });
  };
  const ssoFail = (why) => ssoRedirect(`${adminUrl}#sso-error=${why}`, [ssoCookie('', 0)]);
  const ssoState = (req) =>
    (req.headers.get('cookie') ?? '')
      .split(/;\s*/)
      .find((c) => c.startsWith(SSO_COOKIE + '='))
      ?.slice(SSO_COOKIE.length + 1);

  /** The provider vouched for this email and identity: find or make the account, then sign in (or ask for the code). */
  async function ssoFinish({ email: claimed, identity }, ip) {
    let email;
    try {
      email = s.checkEmail(String(claimed ?? ''));
    } catch {
      return ssoFail('email');
    }
    const id = s.sha256(email);
    let u = await records.read(userPath(id));
    if (u?.disabled) return ssoFail('disabled');
    if (u?.role === 'admin' && !ssoConfig.admins) {
      await ctx.audit(email, ip, 'SSO refused: admins sign in with a password', []);
      return ssoFail('admin');
    }
    if (!u) {
      const domain = email.split('@')[1];
      const allowed = ssoConfig.allowedEmails?.includes(email) || ssoConfig.allowedDomains?.includes(domain);
      // Without a list, only people who already have an account can come in.
      if (!ssoConfig.defaultRole || !allowed) return ssoFail('no-account');
      u = {
        id,
        email,
        role: ssoConfig.defaultRole,
        disabled: false,
        epoch: 0,
        hash: await s.hashPassword(s.token()),
        sso: true,
        ssoIdentity: identity,
      };
      if (!(await records.create(userPath(id), u))) u = await records.read(userPath(id));
      await ctx.audit(email, ip, 'SSO account created', [ssoConfig.defaultRole]);
    }
    // The first single sign-on ties the account to that provider identity; after that, only it can come in this way.
    if (!u.ssoIdentity) u = await records.update(userPath(id), (row) => ({ ...row, ssoIdentity: row.ssoIdentity ?? identity }));
    if (u.ssoIdentity !== identity) {
      await ctx.audit(email, ip, 'SSO refused: a different provider identity', []);
      return ssoFail('mismatch');
    }
    // Someone who turned on two-step sign-in still has to give a code.
    if (u.totp) return ssoRedirect(`${adminUrl}#sso-2fa=${await twoStepTicket(u)}`, [ssoCookie('', 0)]);
    const started = await startSession(u, ip);
    return ssoRedirect(adminUrl, [...started.headers.getSetCookie(), ssoCookie('', 0)]);
  }

  if (ssoConfig && !ssoConfig.saml) {
    const redirectUri = `${origin.replace(/\/+$/, '')}${base}/api/sso/callback`;
    route('GET', '/sso/start', null, async ({ ip }) => {
      await limits.hit(`sso:${ip}`, 30);
      const state = s.token(),
        nonce = s.token(),
        verifier = s.token() + s.token();
      await records.create(`sso/${s.sha256(state)}.json`, { nonce, verifier, expires: Date.now() + 10 * 60000 });
      const url = await sso.authorizeUrl({ redirectUri, state, nonce, challenge: sso.pkce(verifier) });
      return ssoRedirect(url, [ssoCookie(state, 600)]);
    });
    route('GET', '/sso/callback', null, async ({ req, url, ip }) => {
      await limits.hit(`sso:${ip}`, 30);
      const state = url.searchParams.get('state') ?? '';
      // The state must be the one this browser was given, and works once.
      if (!state || state.length > 100 || ssoState(req) !== state) return ssoFail('state');
      const path = `sso/${s.sha256(state)}.json`;
      const record = await records.read(path);
      if (!record) return ssoFail('state');
      await records.remove(path);
      if (record.expires < Date.now()) return ssoFail('expired');
      const code = url.searchParams.get('code');
      if (url.searchParams.get('error') || !code || code.length > 2000) return ssoFail('denied');
      let claims;
      try {
        claims = await sso.claims({ code, redirectUri, verifier: record.verifier, nonce: record.nonce });
      } catch (e) {
        console.error('[contentment] single sign-on failed:', e.message);
        return ssoFail('failed');
      }
      if (claims.email_verified !== true && !ssoConfig.trustEmail) return ssoFail('unverified');
      // The provider's own id for this person. Emails can be reused or claimed; issuer + subject cannot.
      if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) return ssoFail('failed');
      return ssoFinish({ email: claims.email, identity: `${claims.iss} ${claims.sub}` }, ip);
    });
  }

  if (ssoConfig?.saml) {
    // SAML: start here, the provider posts its signed answer to /sso/callback (from its own site, so no cookie
    // comes with it), and the browser is then sent on to /sso/finish, where its cookie shows it is the one that started.
    route('GET', '/sso/start', null, async ({ ip }) => {
      await limits.hit(`sso:${ip}`, 30);
      const state = s.token();
      let url;
      try {
        url = await sso.authorizeUrl(s.sha256(state));
      } catch (e) {
        console.error('[contentment] single sign-on failed:', e.message);
        return ssoFail('failed');
      }
      return ssoRedirect(url, [ssoCookie(state, 600)]);
    });
    route('GET', '/sso/metadata', null, async () => {
      const headers = { ...BASE_HEADERS, 'content-type': 'application/samlmetadata+xml; charset=utf-8', 'cache-control': 'no-cache' };
      return new Response(await sso.metadata(), { headers });
    });
    route('POST', '/sso/callback', { crossSite: true }, async ({ req, ip }) => {
      await limits.hit(`sso:${ip}`, 30);
      if (!(req.headers.get('content-type') ?? '').startsWith('application/x-www-form-urlencoded')) return ssoFail('failed');
      const form = new URLSearchParams((await readBody(req, 512 * 1024)).toString());
      const answer = form.get('SAMLResponse');
      if (!answer) return ssoFail('denied');
      let result;
      try {
        result = await sso.check(answer);
      } catch (e) {
        console.error('[contentment] single sign-on failed:', e.message);
        return ssoFail(e?.name === 'SamlStatusError' || 'xmlStatus' in (e ?? {}) ? 'denied' : 'failed'); // the provider said no
      }
      const ticket = s.token();
      await records.create(`sso/t-${s.sha256(ticket)}.json`, { ...result, expires: Date.now() + 2 * 60000 });
      const headers = new Headers({ ...BASE_HEADERS, location: `${base}/api/sso/finish?ticket=${ticket}`, 'cache-control': 'no-store' });
      return new Response(null, { status: 303, headers });
    });
    route('GET', '/sso/finish', null, async ({ req, url, ip }) => {
      await limits.hit(`sso:${ip}`, 30);
      const ticket = url.searchParams.get('ticket') ?? '';
      const state = ssoState(req);
      if (!ticket || ticket.length > 100 || !state || state.length > 100) return ssoFail('state');
      // The ticket works once, and only for the browser whose sign-in the provider answered.
      const record = await records.update(`sso/t-${s.sha256(ticket)}.json`, (r) => (r && !r.used ? { ...r, used: true } : null));
      if (!record || record.stateHash !== s.sha256(state)) return ssoFail('state');
      if (record.expires < Date.now()) return ssoFail('expired');
      return ssoFinish(record, ip);
    });
  }

  route('GET', '/me', null, async ({ user }) =>
    json({
      user: user && { id: user.id, email: user.email, role: user.role, scope: user.role === 'admin' ? undefined : user.scope },
      csrf: user?.csrf,
      cap: user?.cap,
      totp: user?.totp,
      accent: user?.accent, // the person's own dashboard colour, over the site's
      home: await ctx.homeLayout(user), // their own home page layout (null: the default)
      sso: ssoConfig && { label: ssoConfig.label },
      admin: adminUrl,
      brand: await ctx.brand(), // name, logo, colour and message for the sign-in screen and dashboard (Settings over code)
      embeds: !!richText?.embeds,
      bin: ctx.binDays, // days deleted things stay in the bin; null: deleting erases at once
      comments: !!ctx.commentsOption, // visitor comments are on
      closed: user ? (await ctx.siteSettings()).maintenance : undefined, // off, maintenance or soon (Settings)
      languages: ctx.languages && { default: ctx.languages.default, all: ctx.languages.all },
      direct: !!storage.presign,
      canReset: !!mail && signIn.has('password'),
      methods: [...signIn], // the ways in: password, email (codes), passkey
      password: ctx.passwordRules && { minLength: ctx.passwordRules.minLength, hint: ctx.passwordRules.hint },
      external: !!auth,
      loginUrl: auth?.loginUrl,
      logoutUrl: auth?.logoutUrl,
    }),
  );

  // ---- Password and two-step sign-in ------------------------------------------------------------------
  builtIn('POST', '/login', null, async ({ req, ip }) => {
    const body = await readJson(req);
    const email = String(body.email ?? '')
      .trim()
      .toLowerCase()
      .slice(0, 200);
    const password = String(body.password ?? '').slice(0, 200);
    if (!signIn.has('password')) throw new HttpError(403, 'Password sign-in is off on this site');
    // Counted before the slow hash so parallel guesses cannot slip past.
    await limits.hit(`ip:${ip}`, 50);
    await limits.hit(`pair:${ip}:${email}`, 5);
    await limits.hit(`email:${email}`, 30);
    // With admins kept off single sign-on, they are the ones who still use a password.
    const adminsOnly = ssoConfig?.onlySso && !ssoConfig.admins;
    if (ssoConfig?.onlySso && !adminsOnly) throw new HttpError(403, 'Sign in with single sign-on');
    const u = await records.read(userPath(s.sha256(email)));
    const ok = await s.verifyPassword(password, u?.hash ?? (await dummyHash));
    if (!ok || !u || u.disabled) throw new HttpError(401, 'Wrong email or password');
    if (!directAllowed(u)) throw new HttpError(403, 'Sign in with single sign-on');
    await limits.clear(`pair:${ip}:${email}`);
    // The password was right; a short-lived ticket lets the code step follow without it.
    if (u.totp) return json({ needs2fa: true, ticket: await twoStepTicket(u) });
    return startSession(u, ip);
  });

  builtIn('POST', '/login/2fa', null, async ({ req, ip }) => {
    const { ticket, code } = await readJson(req);
    const [id, epoch, expires, mac] = String(ticket).split('.');
    if (!mac || !(Number(expires) >= Date.now()) || !s.sameSecret(await sign(`2fa:${id}:${epoch}:${expires}`), mac))
      throw new HttpError(401, 'Sign in again');
    await limits.hit(`2fa:${id}`, 5);
    await limits.hit(`2fa-ip:${ip}`, 30);
    const given = String(code ?? '')
      .replace(/[\s-]/g, '')
      .toLowerCase()
      .slice(0, 40);
    const u = await records.update(userPath(id), (row) => {
      if (!row?.totp || row.disabled || String(row.epoch) !== epoch) throw new HttpError(401, 'Sign in again');
      const step = totp.verify(row.totp.secret, given);
      // A step can be used once, so a code seen by someone else cannot be replayed.
      if (step !== null && step > row.totp.last) return { ...row, totp: { ...row.totp, last: step } };
      const hash = s.sha256(given);
      if (row.totp.recovery.includes(hash)) return { ...row, totp: { ...row.totp, recovery: row.totp.recovery.filter((h) => h !== hash) } };
      throw new HttpError(401, 'That code is not right');
    });
    await limits.clear(`2fa:${id}`);
    return startSession(u, ip);
  });

  // Two-factor setup: a pending secret is confirmed with one working code.
  builtIn('POST', '/2fa/setup', 'editor', async ({ user }) => {
    const secret = totp.newSecret();
    await records.update(userPath(user.id), (row) => {
      if (row.totp) throw new HttpError(400, 'Two-factor login is already on');
      return { ...row, pending: { secret, expires: Date.now() + 15 * 60 * 1000 } };
    });
    const uri = totp.otpauth(secret, user.email, 'Contentment');
    const qr = qrcode(0, 'M');
    qr.addData(uri);
    qr.make();
    return json({ secret, uri, qr: qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) });
  });
  builtIn('POST', '/2fa/enable', 'editor', async ({ req, user }) => {
    const { code } = await readJson(req);
    await limits.hit(`2fa-setup:${user.id}`, 10);
    const recovery = Array.from({ length: 10 }, () => randomBytes(5).toString('hex'));
    await records.update(userPath(user.id), (row) => {
      const step = row.pending && row.pending.expires > Date.now() ? totp.verify(row.pending.secret, code) : null;
      if (step === null) throw new HttpError(400, 'That code is not right, or setup timed out. Start again.');
      const { pending, ...rest } = row;
      return { ...rest, totp: { secret: pending.secret, last: step, recovery: recovery.map(s.sha256) } };
    });
    return json({ recovery: recovery.map((r) => `${r.slice(0, 5)}-${r.slice(5)}`) });
  });
  builtIn('POST', '/2fa/disable', 'editor', async ({ req, user }) => {
    const { password, code } = await readJson(req);
    await limits.hit(`2fa-off:${user.id}`, 5);
    const row = await records.read(userPath(user.id));
    // Without password sign-in, the current code alone is enough (it proves the app is in hand).
    if (signIn.has('password') && !(await s.verifyPassword(String(password), row.hash))) throw new HttpError(403, 'Password is wrong');
    const given = String(code ?? '')
      .replace(/[\s-]/g, '')
      .toLowerCase();
    if (!row.totp || (totp.verify(row.totp.secret, given) === null && !row.totp.recovery.includes(s.sha256(given))))
      throw new HttpError(403, 'That code is not right');
    await records.update(userPath(user.id), ({ totp: _, ...rest }) => rest);
    return json({ ok: true });
  });

  // Password reset by email. The answer is identical whether or not the address has an account.
  const RESET_MS = 60 * 60 * 1000;
  if (mail && signIn.has('password')) {
    builtIn('POST', '/password/forgot', null, async ({ req, ip }) => {
      const email = String((await readJson(req)).email ?? '')
        .trim()
        .toLowerCase()
        .slice(0, 200);
      await limits.hit(`forgot-ip:${ip}`, 10);
      await limits.hit(`forgot:${email}`, 3);
      const u = await records.read(userPath(s.sha256(email)));
      if (u && !u.disabled) {
        const token = s.token();
        await records.create(`resets/${s.sha256(token)}.json`, { userId: u.id, epoch: u.epoch, expires: Date.now() + RESET_MS });
        const link = `${origin}${adminUrl}#reset=${token}`;
        Promise.resolve(
          mail.send({
            to: u.email,
            subject: 'Reset your password',
            text: `Someone asked to reset the password for ${u.email}.\n\nOpen this link within an hour to choose a new one:\n${link}\n\nIf this was not you, ignore this email.`,
          }),
        ).catch((e) => console.error('[contentment] could not send mail:', e.message));
      }
      return json({ ok: true });
    });
  }
  builtIn('POST', '/password/reset', null, async ({ req, ip }) => {
    const { token, password } = await readJson(req);
    if (!signIn.has('password')) throw new HttpError(403, 'Password sign-in is off on this site');
    await limits.hit(`reset-ip:${ip}`, 20);
    s.checkPassword(password, ctx.passwordRules);
    const path = `resets/${s.sha256(String(token))}.json`;
    const rec = await records.read(path);
    if (!rec || rec.expires < Date.now()) throw new HttpError(400, 'This link has expired. Ask for a new one.');
    const hash = await s.hashPassword(password);
    // Delete first, so a link works once even if two requests race.
    await records.remove(path);
    await records.update(userPath(rec.userId), (row) => {
      if (row.epoch !== rec.epoch) throw new HttpError(400, 'This link has expired. Ask for a new one.');
      return { ...row, hash, epoch: row.epoch + 1 };
    });
    // Proving control of the mailbox ends a lockout that someone else's guessing caused.
    await limits.clear(`email:${(await records.read(userPath(rec.userId)))?.email}`);
    return json({ ok: true });
  });

  // Once an hour, a sign-in starts clearing expired records. It runs beside the request, never inside it, and a few
  // removals at a time; close() waits for it.
  let swept = 0;
  let sweeping = null;
  function startSweep() {
    if (sweeping || Date.now() - swept < 60 * 60 * 1000) return;
    swept = Date.now();
    sweeping = sweepSessions()
      .catch((e) => console.error('[contentment] could not clear expired sign-in records:', e.message))
      .finally(() => (sweeping = null));
  }
  /** Runs fn over the list, a few at a time. */
  async function pool(list, fn, size = 8) {
    for (let i = 0; i < list.length; i += size) await Promise.all(list.slice(i, i + size).map(fn));
  }
  async function sweepSessions() {
    const now = Date.now();
    const old = (await storage.list('sessions/')).filter((x) => x.modified < now - SESSION_MS);
    await pool(old, ({ key }) => records.remove(key));
    for (const prefix of ['limits/', 'resets/', 'logincodes/', 'challenges/']) {
      const stale = (await storage.list(prefix)).filter(({ modified }) => modified < Date.now() - 2 * RESET_MS);
      await pool(stale, ({ key }) => records.remove(key));
    }
    // Expired tokens (OAuth refreshes make a new access token every hour), tokens whose connection was removed,
    // and sign-in attempts through single sign-on that were never finished.
    const tokens = await records.list('tokens/');
    const alive = new Set(tokens.filter((t) => t.expires > Date.now()).map((t) => t.id));
    await pool(
      tokens.filter((t) => !alive.has(t.id) || (t.parent && !alive.has(t.parent))),
      (t) => records.remove(tokenPath(t.id)),
    );
    // Preview links last up to a week: remove them by their own expiry, not by age (as for sign-in attempts).
    for (const prefix of ['sso/', 'previews/'])
      await pool(await storage.list(prefix), async ({ key }) => {
        const r = await records.read(key);
        if (!(r?.expires > Date.now())) await records.remove(key);
      });
  }
  /** Waits for a sweep under way (for close()). */
  const settleSweep = () => sweeping ?? Promise.resolve();

  builtIn('POST', '/logout', 'editor', async ({ user }) => {
    await records.remove(sessionPath(user.tokenHash));
    return json({ ok: true }, 200, cookies('', 0));
  });

  // A person's own accent colour for the dashboard (null: the site's colour).
  builtIn('PUT', '/me/accent', 'editor', async ({ req, user }) => {
    const { color } = await readJson(req);
    if (color != null && !/^#[0-9a-f]{6}$/i.test(String(color))) throw new HttpError(400, 'Colour must look like #2456d6');
    await records.update(userPath(user.id), (row) => {
      const { accent: _, ...rest } = row;
      return color ? { ...rest, accent: String(color).toLowerCase() } : rest;
    });
    return json({ ok: true });
  });

  builtIn('POST', '/password', 'editor', async ({ req, user }) => {
    const { current, next } = await readJson(req);
    if (!signIn.has('password')) throw new HttpError(403, 'Password sign-in is off on this site');
    await limits.hit(`pw:${user.id}`, 5);
    if (!(await s.verifyPassword(String(current), (await records.read(userPath(user.id))).hash)))
      throw new HttpError(403, 'Current password is wrong');
    s.checkPassword(next, ctx.passwordRules);
    const hash = await s.hashPassword(next);
    const u = await records.update(userPath(user.id), (row) => ({ ...row, hash, epoch: row.epoch + 1 }));
    await records.update(sessionPath(user.tokenHash), (row) => row && { ...row, epoch: u.epoch }); // signed out meanwhile: leave it gone
    return json({ ok: true });
  });

  return { csrfSecret, bearer, session, externalSession, startSession, twoStepTicket, directAllowed, settleSweep };
}
