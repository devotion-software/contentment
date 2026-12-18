// People, API tokens and the activity log: /users, /tokens and /audit, plus the account helpers the CLI uses.
import { createHmac } from 'node:crypto';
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
  /*
   * Entries form a chain: each holds its number (seq), the previous entry's hash (prev) and its own hash, over every
   * other field. audit/chain.json holds the newest entry's number and hash, and the last one pruned. With audit.key
   * (a secret kept out of storage) the hashes are HMACs, so someone who can write to storage but does not know the key
   * cannot change, add or remove an entry without verifyAudit() noticing; without it, a plain hash still catches
   * edits by anyone who does not rebuild the whole chain. Removing the newest entries and winding chain.json back is
   * caught only against a copy of the head kept elsewhere (verifyAudit returns it).
   */
  const auditOn = auditOption !== false;
  const retainMs = (auditOption?.retainDays ?? 365) * 86400000;
  const auditKey = auditOption?.key;
  if (auditKey !== undefined && (typeof auditKey !== 'string' || auditKey.length < 32))
    throw new TypeError('audit.key must be a secret of at least 32 characters (keep it in an environment variable)');
  const AUDIT_ID = /^\d{13}-[\w-]{8}$/;
  const CHAIN = 'audit/chain.json';
  const isEntryKey = (k) => AUDIT_ID.test(k.slice(6, -5));
  /** The same text for the same fields, whatever order they were stored in. */
  const canonical = (o) =>
    JSON.stringify(
      Object.keys(o)
        .filter((k) => k !== 'hash' && o[k] !== undefined)
        .sort()
        .map((k) => [k, o[k]]),
    );
  const hashOf = (entry) =>
    auditKey ? createHmac('sha256', auditKey).update(canonical(entry)).digest('hex') : s.sha256(`contentment-audit:${canonical(entry)}`);
  const prunedHash = (p) => hashOf({ pruned: p.seq, at: p.at, last: p.hash });

  async function audit(who, ip, action, params = [], extra) {
    if (!auditOn) return;
    try {
      const at = Date.now();
      const id = `${String(at).padStart(13, '0')}-${s.token().slice(0, 8)}`;
      const fields = {
        ...extra,
        at,
        by: String(who?.email ?? who ?? 'system').slice(0, 200),
        role: who?.role,
        action: action.replace(/\(\[[^)]*\)\+?|\([^)]*\)/g, ':id'),
        target: params.map((p) => String(p).slice(0, 80)).join(' / ') || undefined,
        ip: auditOption?.ip === false ? undefined : ip,
      };
      // The head moves first, so two servers never give out the same number; the entry is written straight after.
      let entry;
      await records.update(CHAIN, (head) => {
        const seq = (head?.seq ?? 0) + 1;
        entry = { ...fields, id, seq, prev: head?.hash ?? null };
        entry.hash = hashOf(entry);
        return { ...head, seq, hash: entry.hash };
      });
      await records.create(`audit/${id}.json`, entry);
      if (Math.random() < 0.02) await pruneAudit();
    } catch (e) {
      console.error('[contentment] could not write the activity log:', e.message);
    }
  }
  /** Every entry, with the key it is stored under. */
  async function readEntries(only = () => true) {
    const keys = (await storage.list('audit/')).map((x) => x.key).filter((k) => isEntryKey(k) && only(k));
    const out = [];
    for (let i = 0; i < keys.length; i += 64)
      out.push(...(await Promise.all(keys.slice(i, i + 64).map(async (key) => ({ key, e: await records.read(key) })))));
    return out.filter((x) => x.e);
  }
  async function pruneAudit() {
    const cutoff = Date.now() - retainMs;
    // An entry's name starts with its time (the same as its at), so only the old ones are read.
    const batch = (await readEntries((k) => Number(k.slice(6, 19)) < cutoff))
      .filter(({ e }) => e.at < cutoff)
      .sort((x, y) => (x.e.seq ?? 0) - (y.e.seq ?? 0) || x.e.at - y.e.at)
      .slice(0, 200);
    // The head remembers the newest entry pruned (signed), so the oldest remaining one still links to something.
    const last = batch.filter(({ e }) => e.seq).at(-1)?.e;
    if (last)
      await records.update(CHAIN, (head) => {
        if (head?.pruned && head.pruned.seq >= last.seq) return null;
        const pruned = { seq: last.seq, at: last.at, hash: last.hash };
        return { ...head, pruned: { ...pruned, mac: prunedHash(pruned) } };
      });
    for (const { key } of batch) await records.remove(key);
  }

  /**
   * Checks every entry's hash and that each links to the one before, from the last pruned entry to the head.
   * Entries from before the chain existed are counted, not checked.
   */
  async function verifyAudit() {
    const head = await records.read(CHAIN);
    const all = (await readEntries()).map((x) => x.e);
    const chained = all.filter((e) => Number.isInteger(e.seq)).sort((a, b) => a.seq - b.seq);
    const problems = [];
    const say = (m) => problems.length < 50 && problems.push(m);
    const gap = (from, to) => say(from === to ? `Entry #${from} is missing` : `Entries #${from} to #${to} are missing`);
    const UNKNOWN = Symbol('unknown');
    let prev = null;
    let expect = 1;
    if (head?.pruned) {
      const { mac, ...p } = head.pruned;
      if (!s.sameSecret(String(mac ?? ''), prunedHash(p))) say('The record of pruned entries has been changed');
      else {
        prev = p.hash;
        expect = p.seq + 1;
        // A day's grace for clocks and the retention setting changing.
        if (p.at > Date.now() - retainMs + 86400000) say(`Entries up to #${p.seq} were removed before the end of the retention period`);
      }
    }
    const last = head?.seq ?? 0;
    for (const e of chained) {
      if (e.seq < expect) say(`Entry #${e.seq} should have been pruned, or is out of place`);
      else if (e.seq > last) say(`Entry #${e.seq} comes after the newest entry`);
      else {
        if (e.seq > expect) gap(expect, e.seq - 1);
        const intact = s.sameSecret(String(e.hash ?? ''), hashOf(e));
        if (!intact) say(`Entry #${e.seq} has been changed`);
        // After a gap or a changed entry there is nothing trustworthy to link to, so the next link is not judged.
        else if (e.seq === expect && prev !== UNKNOWN && e.prev !== prev) say(`Entry #${e.seq} does not follow the one before it`);
        prev = intact ? e.hash : UNKNOWN;
        expect = e.seq + 1;
      }
    }
    if (expect <= last) gap(expect, last);
    else if (last && prev !== UNKNOWN && prev !== head.hash) say('The newest entry does not match the chain head');
    if (!head && chained.length) say('The chain head is missing');
    return {
      ok: !problems.length,
      signed: !!auditKey,
      entries: chained.length,
      unchained: all.length - chained.length,
      head: head ? { seq: head.seq, hash: head.hash } : null,
      problems,
    };
  }

  route('GET', '/audit', forTokens('admin'), async ({ url }) => {
    const before = url.searchParams.get('before');
    if (before !== null && !AUDIT_ID.test(before)) throw new HttpError(400, 'Bad page marker');
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 50));
    const keys = (await storage.list('audit/'))
      .map((x) => x.key)
      .filter(isEntryKey)
      .sort()
      .reverse()
      .filter((k) => !before || k.slice(6, -5) < before);
    const page = keys.slice(0, limit);
    const rows = (await Promise.all(page.map((k) => records.read(k)))).filter(Boolean);
    return json({ events: rows, next: keys.length > limit ? page.at(-1).slice(6, -5) : null });
  });
  route('GET', '/audit/verify', forTokens('admin'), async () => json(await verifyAudit()));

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

  return { scopeOf, audit, verifyAudit, createUser, userCount, setPassword, resetTotp };
}
