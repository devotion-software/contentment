/*
 * Visitor comments on collection items (the comments option). Visitors send a name, an email address (never shown)
 * and some text; the same spam checks as forms stop bots (a hidden box, a signed start time, and attempt limits shared
 * through storage); each comment waits for a publisher to approve it unless moderation is off. Comments hold personal
 * details, so they are read and moderated in the dashboard only: never through API tokens or the MCP server. Every
 * value is escaped wherever it is shown.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { parseDocument } from 'htmlparser2';
import { findAll, appendChild } from 'domutils';
import render from 'dom-serializer';
import * as s from '../security.js';
import { sharedLimiter } from '../limits.js';
import { HONEYPOT, STARTED } from '../forms.js';
import { escapeHtml, itemUrl, matchItem, parseUrl } from '../seo.js';
import { HttpError, RANK, BASE_HEADERS, json, liveOf, readBody, readJson } from './shared.js';
import { MIN_FILL_MS } from './forms.js';
import { fillInner } from '../render.js';

const PER_IP = 5; // comments from one address in an hour
const PER_ITEM = 60; // comments on one item in an hour, from everyone
const STATUSES = ['pending', 'approved', 'spam'];
const CID = /^[0-9a-z]{10}-[0-9a-f]{8}$/;
const ITEM_ID = /^[\w-]{1,64}$/;
const DAY = 86400000;

/** comments: true (every collection with seo.url) or { collections, moderation, notify, maxLength }. */
export function defineComments(option, collections) {
  if (!option) return null;
  const o = option === true ? {} : option;
  if (typeof o !== 'object') throw new TypeError('comments must be true or { collections, moderation, notify, maxLength }');
  const names = o.collections ?? [...collections.values()].filter((c) => c.seo && c.name !== 'site-pages').map((c) => c.name);
  if (!Array.isArray(names) || !names.length) throw new TypeError('comments.collections must name at least one collection');
  for (const n of names) if (!collections.has(n)) throw new TypeError(`comments.collections: there is no collection "${n}"`);
  const maxLength = o.maxLength ?? 3000;
  if (!Number.isInteger(maxLength) || maxLength < 100 || maxLength > 20000)
    throw new TypeError('comments.maxLength must be from 100 to 20000');
  for (const k of ['moderation', 'notify'])
    if (o[k] !== undefined && typeof o[k] !== 'boolean') throw new TypeError(`comments.${k} must be true or false`);
  return { collections: new Set(names), moderation: o.moderation !== false, notify: o.notify === true, maxLength };
}

/** A comment record from an export, checked like one sent by a visitor. */
export function cleanCommentRecord(row, collection) {
  const item = row?.item;
  const ok =
    row &&
    CID.test(row.id ?? '') &&
    row.collection === collection &&
    typeof item === 'string' &&
    ITEM_ID.test(item) &&
    STATUSES.includes(row.status) &&
    Number.isFinite(row.at) &&
    typeof row.name === 'string' &&
    row.name.length <= 80 &&
    typeof row.email === 'string' &&
    row.email.length <= 254 &&
    typeof row.text === 'string' &&
    row.text.length <= 20000;
  if (!ok) throw new Error('bad comment');
  const out = { id: row.id, collection, item, at: row.at, name: row.name, email: row.email, text: row.text, status: row.status };
  if (typeof row.page === 'string') out.page = row.page.slice(0, 500);
  if (Number.isFinite(row.decidedAt)) out.decidedAt = row.decidedAt;
  if (typeof row.decidedBy === 'string') out.decidedBy = row.decidedBy.slice(0, 254);
  return out;
}

export function setupComments(ctx) {
  const { route, records, collections, mail, origin, base, adminUrl } = ctx;
  const option = ctx.commentsOption;
  const limits = sharedLimiter(records, s.rateLimiter(60 * 60 * 1000), 60 * 60 * 1000, ctx.limitStore);
  // One folder per collection (storage lists a single level): each comment names its item.
  const prefix = (c) => `comments/${c}/`;
  const pathOf = (c, id) => `${prefix(c)}${id}.json`;
  const action = (c, slug) => `${base}/api/comments/${c}/${slug}`;

  const noTokens = (user) => {
    if (user.tokenId) throw new HttpError(403, 'Comments hold personal details: read them in the dashboard, not with an API token');
  };
  const moderator = (user) => {
    noTokens(user);
    if (RANK[user.role] < RANK.publisher) throw new HttpError(403, 'Only publishers and admins moderate comments');
  };

  // The time a comment form was shown, signed: a person takes a few seconds to write.
  const sign = async (key, at) =>
    createHmac('sha256', await ctx.csrfSecret())
      .update(`comment:${key}:${at}`)
      .digest('base64url')
      .slice(0, 22);
  const startedToken = async (key) => {
    const at = Date.now().toString(36);
    return `${at}.${await sign(key, at)}`;
  };
  async function startedOk(key, token) {
    const [at, mac] = String(token ?? '').split('.');
    if (!at || !mac || !s.sameSecret(mac, await sign(key, at))) return false;
    const age = Date.now() - parseInt(at, 36);
    return age >= MIN_FILL_MS && age < 30 * DAY;
  }

  /** The published item comments are for, or a 404. */
  async function itemFor(name, slug) {
    if (!option?.collections.has(name)) throw new HttpError(404, 'Comments are not open here');
    const item = /^[a-z0-9-]{1,200}$/.test(slug ?? '') && (await ctx.findBySlug(name, slug));
    if (!item) throw new HttpError(404, 'There is no such page');
    return item;
  }
  const shown = (r) => ({ id: r.id, name: r.name, text: r.text, at: r.at });
  // Each collection's approved comments by item, oldest first, so a page view looks its own up instead of going
  // through every comment (spam included). Built again after a write here, a change another server announces, and
  // at least every 2 seconds.
  const approvedByItem = new Map(); // collection -> { at, built: Promise<Map(item id -> comments)> }
  records.watch(/^comments\//, (key) => approvedByItem.delete(key.split('/')[1]));
  records.onForget(/^comments\//, () => approvedByItem.clear());
  const approvedOf = async (name, item) => {
    let kept = approvedByItem.get(name);
    if (!kept || Date.now() - kept.at >= 2000) {
      const built = records.list(prefix(name)).then((rows) => {
        const byItem = new Map();
        for (const r of rows.filter((x) => x.status === 'approved').sort((a, b) => a.at - b.at)) {
          if (!byItem.has(r.item)) byItem.set(r.item, []);
          byItem.get(r.item).push(r);
        }
        return byItem;
      });
      approvedByItem.set(name, (kept = { at: Date.now(), built }));
      built.catch(() => approvedByItem.get(name)?.built === built && approvedByItem.delete(name));
    }
    return [...((await kept.built).get(item.id) ?? [])];
  };

  // ---- Visitors ---------------------------------------------------------------------------------------

  route('GET', '/comments/([a-z][a-z0-9_-]*)/([a-z0-9-]+)', null, async ({ params: [name, slug] }) => {
    const item = await itemFor(name, slug);
    const res = json({
      comments: (await approvedOf(name, item)).map(shown),
      started: await startedToken(`${name}/${item.id}`),
      action: action(name, slug),
      moderation: option.moderation,
    });
    res.headers.set('cache-control', 'no-store');
    return res;
  });

  const escape = escapeHtml;
  const page = (title, message, back, status = 200) =>
    new Response(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escape(title)}</title><style>body{font:17px/1.5 system-ui,sans-serif;max-width:36rem;margin:12vh auto;padding:0 20px;color:#1c2430}a{color:#2456d6}</style></head><body><h1>${escape(title)}</h1><p>${escape(message)}</p>${back ? `<p><a href="${escape(back)}">Back to the page</a></p>` : ''}</body></html>`,
      { status, headers: { ...BASE_HEADERS, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
    );
  const backOf = (req, raw) => {
    const from = typeof raw.cms_page === 'string' ? raw.cms_page : req.headers.get('referer');
    try {
      const u = new URL(from ?? '', origin ?? req.url);
      if (u.origin !== new URL(origin ?? req.url).origin) return null;
      return (u.pathname + u.search).slice(0, 500);
    } catch {
      return null;
    }
  };

  route('POST', '/comments/([a-z][a-z0-9_-]*)/([a-z0-9-]+)', null, async ({ req, ip, params: [name, slug] }) => {
    const type = req.headers.get('content-type') ?? '';
    const body = (await readBody(req, 64 * 1024)).toString('utf8');
    let raw;
    let js = false;
    if (type.startsWith('application/json')) {
      try {
        raw = JSON.parse(body);
      } catch {
        throw new HttpError(400, 'Invalid JSON');
      }
      js = true;
    } else if (type.startsWith('application/x-www-form-urlencoded')) raw = Object.fromEntries(new URLSearchParams(body));
    else throw new HttpError(415, 'Send the comment as a web form or JSON');
    if (!raw || typeof raw !== 'object') throw new HttpError(400, 'Invalid comment');
    const item = await itemFor(name, slug);
    const back = backOf(req, raw);
    const done = (message, status = 200, extra = {}) =>
      js
        ? json({ ...(status < 400 ? { ok: true, message } : { error: message }), ...extra }, status)
        : page(status < 400 ? 'Thank you' : 'Please check your comment', message, back, status);
    const thanks = () =>
      done(
        option.moderation ? 'Thank you. Your comment will appear once it has been approved.' : 'Thank you. Your comment is on the page.',
        200,
        {
          pending: option.moderation,
        },
      );
    // Bots: the hidden box filled in, or sent too quickly. They are told it worked and nothing is kept.
    if (raw[HONEYPOT] || !(await startedOk(`${name}/${item.id}`, raw[STARTED]))) return thanks();
    try {
      if (ip && ip !== 'unknown') await limits.hit(`comment-ip:${ip}`, PER_IP);
      await limits.hit(`comment:${name}/${item.id}`, PER_ITEM);
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      return done('Too many comments have been sent from here. Please try again in an hour.', 429);
    }
    const one = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
    const who = one(raw.name);
    const text = typeof raw.text === 'string' ? raw.text.replace(/\r\n?/g, '\n').trim() : '';
    let email;
    try {
      email = s.checkEmail(one(raw.email));
    } catch {
      email = null;
    }
    const errors = {};
    if (!who || who.length > 80) errors.name = 'Give your name (at most 80 characters)';
    if (!email) errors.email = 'Give a valid email address (it is not shown)';
    // eslint-disable-next-line no-control-regex -- line breaks and tabs only
    if (!text || text.length > option.maxLength || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(text))
      errors.text = `Write a comment of at most ${option.maxLength} characters`;
    if (Object.keys(errors).length) return done(Object.values(errors).join('. '), 400, { errors });
    const at = Date.now();
    const id = `${at.toString(36).padStart(10, '0')}-${randomBytes(4).toString('hex')}`;
    const row = {
      id,
      collection: name,
      item: item.id,
      at,
      name: who,
      email,
      text,
      status: option.moderation ? 'pending' : 'approved',
      page: back,
    };
    await records.create(pathOf(name, id), row);
    notify(name, item);
    return thanks();
  });

  /** Tells publishers a comment arrived. Never what it says or who sent it: email is less private than the dashboard. */
  async function notify(name, item) {
    if (!mail || !option.notify || ctx.auth) return;
    const c = collections.get(name);
    const title = String(item[c.titleField] ?? item.slug).replace(/[\r\n]+/g, ' ');
    const people = (await records.list('users/')).filter((u) => RANK[u.role] >= RANK.publisher && !u.disabled);
    for (const u of people)
      Promise.resolve()
        .then(() =>
          mail.send({
            to: u.email,
            subject: `New comment on "${title}"`,
            text: `A visitor commented on "${title}".${option.moderation ? ' It waits for approval.' : ''}\n\nModerate comments in the dashboard:\n${origin ?? ''}${adminUrl}/comments\n`,
          }),
        )
        .catch((e) => console.error('[contentment] could not email about a comment:', e.message));
  }

  // ---- The dashboard: publishers and admins, signed in (never tokens) ----------------------------------

  /** Every comment, newest first, with the item it is on. */
  async function allComments() {
    const out = [];
    for (const name of option?.collections ?? []) {
      const c = collections.get(name);
      for (const r of await records.list(prefix(name))) out.push({ r, c });
    }
    return out.sort((a, b) => b.r.at - a.r.at);
  }

  route('GET', '/comments', 'editor', async ({ url, user }) => {
    moderator(user);
    if (!option) return json({ enabled: false, comments: [], counts: {} });
    const status = STATUSES.includes(url.searchParams.get('status')) ? url.searchParams.get('status') : 'pending';
    const all = await allComments();
    const counts = Object.fromEntries(STATUSES.map((st) => [st, all.filter((x) => x.r.status === st).length]));
    const titles = new Map();
    const titleOf = async (c, id) => {
      const k = `${c.name}/${id}`;
      if (!titles.has(k)) {
        const row = await records.read(`items/${c.name}/${id}.json`);
        const v = (row && liveOf(row)?.value) ?? Object.values(row?.drafts ?? {})[0]?.value;
        titles.set(k, { title: String(v?.[c.titleField] ?? row?.slug ?? id), url: c.seo && row?.slug ? itemUrl(c, row.slug) : null });
      }
      return titles.get(k);
    };
    const list = [];
    for (const { r, c } of all.filter((x) => x.r.status === status).slice(0, 200)) {
      const on = await titleOf(c, r.item);
      list.push({ ...r, collectionLabel: c.label, itemTitle: on.title, itemUrl: on.url });
    }
    return json({ enabled: true, moderation: option.moderation, counts, comments: list });
  });

  const one = '/comments/([a-z][a-z0-9_-]*)/([0-9a-z]{10}-[0-9a-f]{8})';
  const checkParams = (name) => {
    if (!option?.collections.has(name)) throw new HttpError(404, 'There is no such comment');
  };
  route('PATCH', one, 'editor', async ({ req, user, params: [name, id] }) => {
    moderator(user);
    checkParams(name);
    const { status } = await readJson(req);
    if (!STATUSES.includes(status)) throw new HttpError(400, 'status is pending, approved or spam');
    const row = await records.update(pathOf(name, id), (old) => {
      if (!old) throw new HttpError(404, 'There is no such comment');
      return { ...old, status, decidedAt: Date.now(), decidedBy: user.email };
    });
    return json(row);
  });
  route('DELETE', one, 'editor', async ({ user, params: [name, id] }) => {
    moderator(user);
    checkParams(name);
    if (!(await records.read(pathOf(name, id)))) throw new HttpError(404, 'There is no such comment');
    await records.remove(pathOf(name, id));
    return json({ removed: true });
  });

  // ---- Pages ----------------------------------------------------------------------------------------

  /** The approved comments and the form for one item, as HTML (every value escaped). */
  async function commentsHtml(name, slug, { back } = {}) {
    const item = await itemFor(name, slug).catch(() => null);
    if (!item) return '';
    const list = await approvedOf(name, item);
    const when = (t) => new Date(t).toISOString();
    const items = list
      .map(
        (r) =>
          `<li class="cms-comment" id="comment-${r.id}"><p class="cms-comment-meta"><strong class="cms-comment-name">${escape(r.name)}</strong> <time datetime="${when(r.at)}">${when(r.at).slice(0, 10)}</time></p><p class="cms-comment-text">${escape(r.text).replace(/\n/g, '<br>')}</p></li>`,
      )
      .join('');
    const started = await startedToken(`${name}/${item.id}`);
    const field = (label, input) => `<p class="cms-field"><label>${label}${input}</label></p>`;
    return (
      `<p class="cms-comments-count">${list.length === 1 ? '1 comment' : `${list.length} comments`}</p>` +
      (items ? `<ol class="cms-comments">${items}</ol>` : '') +
      `<form class="cms-comment-form" method="post" action="${escape(action(name, slug))}">` +
      field('Name ', '<input name="name" required maxlength="80" autocomplete="name">') +
      field('Email (not shown) ', '<input name="email" type="email" required maxlength="200" autocomplete="email">') +
      field('Comment ', `<textarea name="text" required rows="5" maxlength="${option.maxLength}"></textarea>`) +
      `<div class="cms-hp" aria-hidden="true" style="position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden"><label>Leave this empty <input type="text" name="${HONEYPOT}" tabindex="-1" autocomplete="off"></label></div>` +
      `<input type="hidden" name="${STARTED}" value="${escape(started)}">` +
      (back ? `<input type="hidden" name="cms_page" value="${escape(back)}">` : '') +
      `<p><button type="submit" class="cms-form-submit">Post comment</button></p>` +
      `<p class="cms-form-status" role="status"></p>` +
      (option.moderation ? '<p class="cms-help">Comments appear once they have been approved.</p>' : '') +
      `</form>`
    );
  }

  /** Fills data-cms-comments="<collection>" elements: slug from data-cms-slug, the page's address, or ?slug=. */
  async function fillComments(html, url) {
    if (!option || !html.includes('data-cms-comments')) return html;
    const doc = parseDocument(html, { withStartIndices: true, withEndIndices: true });
    const spots = findAll((n) => n.attribs && Object.hasOwn(n.attribs, 'data-cms-comments'), doc.children);
    if (!spots.length) return html;
    const at = parseUrl(url);
    const edits = [];
    for (const n of spots) {
      const name = n.attribs['data-cms-comments'];
      const match = matchItem(collections, at);
      const slug = n.attribs['data-cms-slug'] || (match?.collection.name === name ? match.slug : at.query.get('slug'));
      if (!slug) continue;
      // The page to come back to, without a preview link's secret.
      const query = new URLSearchParams(at.query);
      query.delete('cms-preview');
      const out = await commentsHtml(name, slug, { back: at.path + (query.size ? `?${query}` : '') });
      if (out) edits.push({ node: n, inner: out, attr: Object.hasOwn(n.attribs, 'data-cms-rendered') ? '' : 'data-cms-rendered=""' });
    }
    // Spliced into the page as written; an element without its own end tag means filling the parsed page.
    const spliced = fillInner(html, edits);
    if (spliced !== null) return spliced;
    for (const { node, inner } of edits) {
      node.children = [];
      for (const c of [...parseDocument(inner).children]) appendChild(node, c);
      node.attribs['data-cms-rendered'] = '';
    }
    return render(doc, { encodeEntities: 'utf8' });
  }

  return { fillComments, commentsHtml, cleanCommentRecord };
}
