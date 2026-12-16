// Other ways in for built-in logins: a code sent by email, and passkeys (WebAuthn). The signIn option turns them on.
import { createHmac, randomInt } from 'node:crypto';
import * as s from '../security.js';
import { HttpError, userPath, json, readJson } from './shared.js';

const CODE_MS = 10 * 60 * 1000;
const CODE_TRIES = 5;
const CHALLENGE_MS = 5 * 60 * 1000;
// Adding a passkey gives lasting access, so it needs a recent sign-in (or the password again).
const FRESH_MS = 15 * 60 * 1000;
const MAX_PASSKEYS = 20;

const webauthn = () => import('@simplewebauthn/server');
const cleanEmail = (v) =>
  String(v ?? '')
    .trim()
    .toLowerCase()
    .slice(0, 200);
const b64url = (buf) => Buffer.from(buf).toString('base64url');

export function setupSignIn(ctx) {
  const { builtIn, records, limits, signIn, mail, origin, csrfSecret, startSession, twoStepTicket, directAllowed } = ctx;
  const out = { resetPasskeys: async () => 0 };

  /** After the first step: the two-step code if the person turned it on, otherwise a session. */
  const finish = async (u, ip) => (u.totp ? json({ needs2fa: true, ticket: await twoStepTicket(u) }) : startSession(u, ip));

  // ---- Codes by email ------------------------------------------------------------------
  if (signIn.has('email')) {
    // Kept as a keyed hash: someone who could read storage still cannot use a waiting code.
    const codeHash = async (email, code) =>
      createHmac('sha256', await csrfSecret())
        .update(`code:${email}:${code}`)
        .digest('base64url');
    const codePath = (email) => `logincodes/${s.sha256(email)}.json`;

    // The answer is the same whether or not the address has an account.
    builtIn('POST', '/login/code', null, async ({ req, ip }) => {
      const email = cleanEmail((await readJson(req)).email);
      await limits.hit(`code-ip:${ip}`, 10);
      await limits.hit(`code:${email}`, 5);
      const u = await records.read(userPath(s.sha256(email)));
      if (u && !u.disabled && directAllowed(u)) {
        const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
        const hash = await codeHash(email, code);
        // A new code replaces any earlier one.
        await records.update(codePath(email), () => ({ userId: u.id, epoch: u.epoch, hash, tries: 0, expires: Date.now() + CODE_MS }));
        const site = (await ctx.brand()).name || new URL(origin).host;
        Promise.resolve(
          mail.send({
            to: u.email,
            subject: `Your sign-in code for ${site}`,
            text: `Your sign-in code is ${code}\n\nIt works once, for 10 minutes. Nobody from ${site} will ask you for it.\n\nIf you did not ask to sign in, ignore this email.`,
          }),
        ).catch((e) => console.error('[contentment] could not send mail:', e.message));
      }
      return json({ ok: true });
    });

    builtIn('POST', '/login/code/check', null, async ({ req, ip }) => {
      const body = await readJson(req);
      const email = cleanEmail(body.email);
      const given = String(body.code ?? '')
        .replace(/\s/g, '')
        .slice(0, 12);
      await limits.hit(`code-check-ip:${ip}`, 30);
      const hash = await codeHash(email, given);
      const wrong = () => new HttpError(401, 'That code is not right, or it has expired. Ask for a new one.');
      let ok = false;
      // One read-and-write, so a code works once and every guess counts, even when requests race.
      const rec = await records.update(codePath(email), (row) => {
        if (!row || row.used || !(row.expires > Date.now()) || row.tries >= CODE_TRIES) return null;
        ok = s.sameSecret(hash, row.hash);
        return { ...row, tries: row.tries + 1, used: ok };
      });
      if (!rec) throw wrong();
      if (!ok) {
        if (rec.tries >= CODE_TRIES) await records.remove(codePath(email));
        throw wrong();
      }
      await records.remove(codePath(email));
      const u = await records.read(userPath(rec.userId));
      if (!u || u.disabled || u.epoch !== rec.epoch) throw wrong();
      if (!directAllowed(u)) throw new HttpError(403, 'Sign in with single sign-on');
      // Proving control of the mailbox ends a lockout that someone else's password guessing caused.
      await limits.clear(`email:${email}`);
      return finish(u, ip);
    });
  }

  // ---- Passkeys ------------------------------------------------------------------
  if (signIn.has('passkey')) {
    const site = new URL(origin);
    const rpID = site.hostname;
    const expectedOrigin = site.origin;
    const listed = (row) =>
      (row.passkeys ?? []).map(({ id, name, createdAt, lastUsed }) => ({ id, name, createdAt, lastUsed: lastUsed ?? null }));

    builtIn('GET', '/passkeys', 'editor', async ({ user }) => json(listed(await records.read(userPath(user.id)))));

    builtIn('POST', '/passkeys/options', 'editor', async ({ req, user }) => {
      const { password } = await readJson(req);
      await limits.hit(`passkey-add:${user.id}`, 10);
      const row = await records.read(userPath(user.id));
      const fresh = user.signedInAt > Date.now() - FRESH_MS;
      if (!fresh) {
        if (!signIn.has('password') || password === undefined)
          throw new HttpError(403, 'For safety, sign out and in again to add a passkey');
        if (!(await s.verifyPassword(String(password).slice(0, 200), row.hash))) throw new HttpError(403, 'Password is wrong');
      }
      if ((row.passkeys ?? []).length >= MAX_PASSKEYS) throw new HttpError(400, `You can have up to ${MAX_PASSKEYS} passkeys`);
      const { generateRegistrationOptions } = await webauthn();
      const options = await generateRegistrationOptions({
        rpName: (await ctx.brand()).name || rpID,
        rpID,
        userName: user.email,
        userID: Buffer.from(user.id, 'hex'),
        attestationType: 'none',
        excludeCredentials: (row.passkeys ?? []).map(({ id, transports }) => ({ id, transports })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      await records.update(userPath(user.id), (r) => ({
        ...r,
        pendingPasskey: { challenge: options.challenge, expires: Date.now() + CHALLENGE_MS },
      }));
      return json(options);
    });

    builtIn('POST', '/passkeys', 'editor', async ({ req, user, ip }) => {
      const { response, name } = await readJson(req);
      const label =
        String(name ?? '')
          .trim()
          .slice(0, 60) || 'Passkey';
      const row = await records.read(userPath(user.id));
      const pending = row.pendingPasskey;
      if (!pending || !(pending.expires > Date.now())) throw new HttpError(400, 'That took too long. Try again.');
      const { verifyRegistrationResponse } = await webauthn();
      let result;
      try {
        result = await verifyRegistrationResponse({
          response,
          expectedChallenge: pending.challenge,
          expectedOrigin,
          expectedRPID: rpID,
          requireUserVerification: true,
        });
      } catch {
        result = null;
      }
      // The challenge works once, whatever the outcome.
      await records.update(userPath(user.id), ({ pendingPasskey: _, ...r }) => r);
      if (!result?.verified) throw new HttpError(400, 'That passkey could not be checked. Try again.');
      const { credential } = result.registrationInfo;
      const added = {
        id: credential.id,
        publicKey: b64url(credential.publicKey),
        counter: credential.counter,
        transports: Array.isArray(credential.transports) ? credential.transports.slice(0, 8) : [],
        name: label,
        createdAt: Date.now(),
      };
      await records.update(userPath(user.id), (r) => {
        const keys = r.passkeys ?? [];
        if (keys.some((k) => k.id === added.id)) throw new HttpError(409, 'That passkey is already added');
        if (keys.length >= MAX_PASSKEYS) throw new HttpError(400, `You can have up to ${MAX_PASSKEYS} passkeys`);
        return { ...r, passkeys: [...keys, added] };
      });
      await ctx.audit(user, ip, 'Passkey added', [label]);
      return json(listed(await records.read(userPath(user.id))), 201);
    });

    builtIn('DELETE', '/passkeys/([\\w-]{1,1400})', 'editor', async ({ user, ip, params: [id] }) => {
      let gone;
      await records.update(userPath(user.id), (r) => {
        gone = (r.passkeys ?? []).find((k) => k.id === id);
        if (!gone) throw new HttpError(404, 'No such passkey');
        return { ...r, passkeys: r.passkeys.filter((k) => k.id !== id) };
      });
      await ctx.audit(user, ip, 'Passkey removed', [gone.name]);
      return json(listed(await records.read(userPath(user.id))));
    });

    // Signing in: any passkey for this site (the browser offers the ones it has), so no email is asked for.
    builtIn('POST', '/login/passkey/options', null, async ({ ip }) => {
      await limits.hit(`passkey-ip:${ip}`, 30);
      const { generateAuthenticationOptions } = await webauthn();
      const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
      await records.update(`challenges/${s.sha256(options.challenge)}.json`, () => ({ expires: Date.now() + CHALLENGE_MS }));
      return json(options);
    });

    builtIn('POST', '/login/passkey', null, async ({ req, ip }) => {
      await limits.hit(`passkey-ip:${ip}`, 30);
      const { response } = await readJson(req);
      const fail = () => new HttpError(401, 'That passkey did not work. Try again, or sign in another way.');
      let challenge, userId;
      try {
        challenge = JSON.parse(Buffer.from(String(response.response.clientDataJSON), 'base64url').toString('utf8')).challenge;
        userId = Buffer.from(String(response.response.userHandle), 'base64url').toString('hex');
      } catch {
        throw fail();
      }
      if (typeof challenge !== 'string' || challenge.length > 200 || !/^[a-f0-9]{64}$/.test(userId)) throw fail();
      // A challenge works once: it is gone before the answer is checked.
      const path = `challenges/${s.sha256(challenge)}.json`;
      const issued = await records.read(path);
      if (!issued) throw fail();
      await records.remove(path);
      if (!(issued.expires > Date.now())) throw fail();
      const u = await records.read(userPath(userId));
      const key = u?.passkeys?.find((k) => k.id === response.id);
      if (!u || !key) throw fail();
      const { verifyAuthenticationResponse } = await webauthn();
      let result;
      try {
        result = await verifyAuthenticationResponse({
          response,
          expectedChallenge: challenge,
          expectedOrigin,
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: { id: key.id, publicKey: Buffer.from(key.publicKey, 'base64url'), counter: key.counter, transports: key.transports },
        });
      } catch {
        result = null;
      }
      if (!result?.verified) throw fail();
      if (u.disabled) throw fail();
      if (!directAllowed(u)) throw new HttpError(403, 'Sign in with single sign-on');
      const now = Date.now();
      const after = await records.update(userPath(u.id), (r) => ({
        ...r,
        passkeys: (r.passkeys ?? []).map((k) =>
          k.id === key.id ? { ...k, counter: result.authenticationInfo.newCounter, lastUsed: now } : k,
        ),
      }));
      // A passkey checked the person (fingerprint, face or device PIN) as well as the device: no two-step code needed.
      return startSession(after, ip);
    });

    /** For the CLI and admins: removes every passkey of an account. Returns how many there were. */
    out.resetPasskeys = async (email) => {
      let count = 0;
      const id = s.sha256(s.checkEmail(email));
      await records.update(userPath(id), (r) => {
        if (!r) throw new HttpError(404, 'No such user');
        count = (r.passkeys ?? []).length;
        const { passkeys: _, pendingPasskey: __, ...rest } = r;
        return rest;
      });
      return count;
    };
  }
  return out;
}
