// People, API tokens and the activity log: /users, /tokens and /audit, plus the account helpers the CLI uses.
import * as s from '../security.js';
import { cleanScope } from '../access.js';
import { HttpError, RANK, CAPS, userPath, tokenPath, publicUser, json, readJson, forTokens } from './shared.js';

export function setupUsers(ctx) {
  const { route, builtIn, records, storage, collections, limits, auth, auditOption } = ctx;

  const scopeOf = (x) => {
    try {
      return cleanScope(x, collections);
    } catch (e) {
      throw new HttpError(400, e.message);
    }
  };

  // ---- Activity log ------------------------------------------------------------------
  // One small record per change. Only who, what and where are kept: never passwords, tokens or content.
  const auditOn = auditOption !== false;
  const retainMs = (auditOption?.retainDays ?? 365) * 86400000;
  const AUDIT_ID = /^\d{13}-[\w-]{8}$/;
  async function audit(who, ip, action, params = [], extra) {
    if (!auditOn) return;
    try {
      const at = Date.now();
      const id = `${String(at).padStart(13, '0')}-${s.token().slice(0, 8)}`;
      await records.create(`audit/${id}.json`, {
        at,
        by: String(who?.email ?? who ?? 'system').slice(0, 200),
        role: who?.role,
        action: action.replace(/\(\[[^)]*\)\+?|\([^)]*\)/g, ':id'),
        target: params.map((p) => String(p).slice(0, 80)).join(' / ') || undefined,
        ip: auditOption?.ip === false ? undefined : ip,
        ...extra,
      });
      if (Math.random() < 0.02) await pruneAudit();
    } catch (e) {
      console.error('[contentment] could not write the activity log:', e.message);
    }
  }
  async function pruneAudit() {
    const cutoff = String(Date.now() - retainMs).padStart(13, '0');
    const old = (await storage.list('audit/'))
      .map((x) => x.key)
      .filter((k) => k.slice(6, 19) < cutoff)
      .slice(0, 200);
    for (const k of old) await records.remove(k);
  }

  route('GET', '/audit', forTokens('admin'), async ({ url }) => {
    const before = url.searchParams.get('before');
    if (before !== null && !AUDIT_ID.test(before)) throw new HttpError(400, 'Bad page marker');
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 50));
    const keys = (await storage.list('audit/'))
      .map((x) => x.key)
      .sort()
      .reverse()
      .filter((k) => !before || k.slice(6, -5) < before);
    const page = keys.slice(0, limit);
    const rows = (await Promise.all(page.map((k) => records.read(k)))).filter(Boolean);
    return json({ events: rows, next: keys.length > limit ? page.at(-1).slice(6, -5) : null });
  });

  // ---- Accounts ------------------------------------------------------------------
  /*
   * admins.json lists active admins, so two people cannot demote each other at once.
   * Names are removed before an account changes and added after it.
   */
  const addAdmin = (id) => records.update('admins.json', (list) => [...new Set([...(list ?? []), id])]);
  const removeAdmin = (id) =>
    records.update('admins.json', async (list) => {
      const others = (list ?? []).filter((x) => x !== id);
      const users = await Promise.all(others.map((x) => records.read(userPath(x))));
      if (!users.some((u) => u && u.role === 'admin' && !u.disabled)) throw new HttpError(400, 'You need at least one active admin');
      return others;
    });

  async function createUser(email, password, role = 'editor') {
    if (auth) throw new HttpError(400, 'Users are managed by the host site');
    email = s.checkEmail(email);
    s.checkPassword(password, ctx.passwordRules);
    if (!Object.hasOwn(RANK, role)) throw new HttpError(400, 'Unknown role');
    const id = s.sha256(email);
    const user = { id, email, role, disabled: false, epoch: 0, hash: await s.hashPassword(password) };
    if (!(await records.create(userPath(id), user))) throw new HttpError(409, 'That email is already in use');
    if (role === 'admin') await addAdmin(id);
    return id;
  }

  const allUsers = async () => (await records.list('users/')).map(publicUser).sort((a, b) => a.email.localeCompare(b.email));

  // ---- API tokens ------------------------------------------------------------------
  builtIn('GET', '/tokens', 'editor', async ({ user }) =>
    json(
      (await records.list('tokens/'))
        .filter((t) => t.userId === user.id && !t.parent && !t.kind)
        .map(({ id, name, cap, created, expires }) => ({ id, name, cap, created, expires }))
        .sort((a, b) => b.created - a.created),
    ),
  );
  builtIn('POST', '/tokens', 'editor', async ({ req, user }) => {
    const { name, cap, days = 90, scope } = await readJson(req);
    const tokenScope = scopeOf(scope);
    if (typeof name !== 'string' || !name.trim() || name.length > 60)
      throw new HttpError(400, 'Give the token a name (up to 60 characters)');
    if (!Object.hasOwn(CAPS, cap)) throw new HttpError(400, 'Access must be read, editor, publisher or admin');
    if (RANK[user.role] < RANK[CAPS[cap]]) throw new HttpError(403, `Your role (${user.role}) cannot make a ${cap} token`);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new HttpError(400, 'Expiry must be 1 to 365 days');
    const token = `cmt_${s.token()}`;
    const id = s.sha256(token);
    const u = await records.read(userPath(user.id));
    const created = Date.now();
    await records.create(tokenPath(id), {
      id,
      userId: user.id,
      epoch: u.epoch,
      name: name.trim(),
      cap,
      created,
      expires: created + days * 86400000,
      scope: tokenScope,
    });
    return json({ token, id, name: name.trim(), cap, scope: tokenScope, expires: created + days * 86400000 }, 201);
  });
  builtIn('DELETE', '/tokens/([a-f0-9]{64})', 'editor', async ({ user, params: [id] }) => {
    const rec = await records.read(tokenPath(id));
    if (!rec || (rec.userId !== user.id && user.role !== 'admin')) throw new HttpError(404, 'No such token');
    await ctx.removeToken(id);
    return json({ ok: true });
  });

  // ---- People ------------------------------------------------------------------
  builtIn('GET', '/users', forTokens('admin'), async () => json(await allUsers()));
  builtIn('POST', '/users', 'admin', async ({ req, user }) => {
    // Adding people means choosing their password (and maybe making an admin): dashboard only, never an API token.
    if (user.tokenId) throw new HttpError(403, 'An API token cannot add people. Use the dashboard');
    const { email, password, role, scope } = await readJson(req);
    const wanted = scope === undefined ? undefined : scopeOf(scope);
    // With password sign-in off, the account still gets one: long, random and never told to anyone.
    const id = await createUser(email, ctx.signIn.has('password') ? password : s.token() + s.token(), role);
    if (wanted && role !== 'admin') await records.update(userPath(id), (row) => ({ ...row, scope: wanted }));
    return json(await allUsers(), 201);
  });
  builtIn('PATCH', '/users/([a-f0-9]{64})', forTokens('admin'), async ({ req, user, params: [id] }) => {
    const { role, disabled, password, resetTotp, resetPasskeys, scope } = await readJson(req);
    // An admin-level API token may manage people, but never hand out admin rights, set passwords, touch two-step sign-in or edit itself.
    if (user.tokenId && (password !== undefined || resetTotp || resetPasskeys || role === 'admin' || id === user.id))
      throw new HttpError(403, 'An API token cannot do that. Use the dashboard');
    const newScope = scope === undefined ? undefined : scopeOf(scope);
    if (role !== undefined && !Object.hasOwn(RANK, role)) throw new HttpError(400, 'Unknown role');
    let hash;
    if (password !== undefined) {
      s.checkPassword(password, ctx.passwordRules);
      hash = await s.hashPassword(password);
    }
    const u = await records.read(userPath(id));
    if (!u) throw new HttpError(404, 'No such user');
    // Nor may a token demote, disable or re-enable an admin (a disabled admin is still an admin).
    if (user.tokenId && u.role === 'admin') throw new HttpError(403, 'An API token cannot change an admin. Use the dashboard');
    const willAdmin = (role ?? u.role) === 'admin' && !(disabled ?? u.disabled);
    if (!willAdmin && u.role === 'admin' && !u.disabled) await removeAdmin(id);
    await records.update(userPath(id), (row) => ({
      ...row,
      role: role ?? row.role,
      disabled: disabled === undefined ? row.disabled : !!disabled,
      hash: hash ?? row.hash,
      epoch: row.epoch + 1,
      ...(resetTotp && { totp: undefined }),
      ...(resetPasskeys && { passkeys: undefined, pendingPasskey: undefined }),
      ...(scope !== undefined && { scope: newScope }),
      // Admins are never limited.
      ...((role ?? row.role) === 'admin' && { scope: undefined }),
    }));
    if (willAdmin) await addAdmin(id);
    return json(await allUsers());
  });

  // ---- For the CLI ------------------------------------------------------------------
  const userCount = async () => (await records.list('users/')).length;
  async function setPassword(email, password) {
    s.checkPassword(password, ctx.passwordRules);
    const hash = await s.hashPassword(password);
    const u = await records.update(userPath(s.sha256(s.checkEmail(email))), (row) => {
      if (!row) throw new HttpError(404, 'No such user');
      return { ...row, hash, epoch: row.epoch + 1 };
    });
    await limits.clear(`email:${u.email}`);
    return u.id;
  }
  async function resetTotp(email) {
    await records.update(userPath(s.sha256(s.checkEmail(email))), (row) => {
      if (!row) throw new HttpError(404, 'No such user');
      const { totp: _, pending: __, ...rest } = row;
      return { ...rest, epoch: row.epoch + 1 };
    });
  }

  return { scopeOf, audit, createUser, userCount, setPassword, resetTotp };
}
