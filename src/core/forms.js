// Forms: built in the dashboard (/forms), shown on pages, sent by visitors (/form/<short name>), and their
// responses read by publishers, admins and the people a form names.
import { createHmac, randomBytes } from 'node:crypto';
import * as s from '../security.js';
import { sharedLimiter } from '../limits.js';
import { cleanForm, publicForm, checkAnswers, formHtml, fillForms, responsesCsv, answerText, HONEYPOT, STARTED } from '../forms.js';
import { HttpError, RANK, BASE_HEADERS, json, readJson, readBody, versionId } from './shared.js';

const formPath = (id) => `forms/${id}.json`;
const responsePrefix = (id) => `submissions/${id}/`;
const responsePath = (id, rid) => `submissions/${id}/${rid}.json`;
// Files visitors send: private (never in the media library, never served to visitors), kept beside their response.
const filePath = (id, rid, field, ext) => `formfiles/${id}/${rid}-${field}.${ext}`;
const ID = /^[0-9a-z]{10}-[0-9a-f]{8}$/;
const PAGE = 50;
// A person needs a few seconds to fill in a form; anything quicker is a bot.
export const MIN_FILL_MS = 3000;
const PER_IP = 10; // responses from one address in an hour
const PER_FORM = 300; // responses to one form in an hour, from everyone
const DAY = 86400000;

export function setupForms(ctx) {
  const { route, records, storage, mail, origin, base, adminUrl, uploadTypes, maxUploadBytes, imagesReady } = ctx;
  const limits = sharedLimiter(records, s.rateLimiter(60 * 60 * 1000), 60 * 60 * 1000, ctx.limitStore);

  const newId = () => versionId(Date.now());
  const allForms = async () => (await records.list('forms/')).filter((f) => f && !f.deleted);
  async function formById(id) {
    if (!ID.test(id ?? '')) throw new HttpError(404, 'There is no such form');
    const f = await records.read(formPath(id));
    if (!f) throw new HttpError(404, 'There is no such form');
    return f;
  }
  const formBySlug = async (slug) => (await allForms()).find((f) => f.slug === String(slug).toLowerCase()) ?? null;

  // Who reads a form's responses: publishers and admins, and the people the form names.
  const canRead = (user, form) => RANK[user.role] >= RANK.publisher || form.viewers.includes(String(user.email).toLowerCase());
  const mustRead = (user, form) => {
    if (!canRead(user, form)) throw new HttpError(403, 'Only publishers, admins and the people this form names can read its responses');
  };
  const manage = (user) => RANK[user.role] >= RANK.publisher;
  const noTokens = (user) => {
    // Responses are personal details: they are read in the dashboard, never through API tokens.
    if (user.tokenId) throw new HttpError(403, 'An API token cannot do that. Use the dashboard');
  };
  const viewerOf = (user) => String(user.id);

  /** When a response's id says it was sent. */
  const sentAt = (rid) => parseInt(rid.split('-')[0], 36);

  /** Removes responses older than the form keeps them. At most once a minute per form. */
  const purged = new Map();
  async function purge(form) {
    if (!form.retentionDays || Date.now() - (purged.get(form.id) ?? 0) < 60000) return;
    purged.set(form.id, Date.now());
    const before = Date.now() - form.retentionDays * DAY;
    for (const { key } of await records.keys(responsePrefix(form.id))) {
      const rid = key
        .split('/')
        .pop()
        .replace(/\.json$/, '');
      if (sentAt(rid) < before) await removeResponse(form, rid);
    }
  }
  /** Deletes a response and the files sent with it. */
  async function removeResponse(form, rid) {
    const r = await records.read(responsePath(form.id, rid));
    for (const [field, v] of Object.entries(r?.data ?? {}))
      if (v?.file) await storage.delete(filePath(form.id, rid, field, v.ext)).catch(() => {});
    await records.remove(responsePath(form.id, rid));
  }
  const ridOf = (key) =>
    key
      .split('/')
      .pop()
      .replace(/\.json$/, '');
  async function responsesOf(form) {
    await purge(form);
    return (await records.list(responsePrefix(form.id))).sort((a, b) => b.at - a.at || (b.id < a.id ? -1 : 1));
  }

  // The time a form was shown, signed so it cannot be made up: the spam check that a person took a few seconds.
  const sign = async (slug, at) =>
    createHmac('sha256', await ctx.csrfSecret())
      .update(`form:${slug}:${at}`)
      .digest('base64url')
      .slice(0, 22);
  const startedToken = async (slug) => {
    const at = Date.now().toString(36);
    return `${at}.${await sign(slug, at)}`;
  };
  async function startedOk(slug, token) {
    const [at, mac] = String(token ?? '').split('.');
    if (!at || !mac || !s.sameSecret(mac, await sign(slug, at))) return false;
    const age = Date.now() - parseInt(at, 36);
    return age >= MIN_FILL_MS && age < 400 * DAY;
  }
  const action = (slug) => `${base}/api/form/${slug}`;

  /** A form's HTML for visitors, or '' when there is no such form. attrs: the page's own <form> attributes to keep. */
  async function formMarkup(slug, attrs = {}) {
    const form = await formBySlug(slug);
    if (!form) return '';
    return formHtml(form, { action: action(form.slug), started: await startedToken(form.slug), attrs });
  }

  // ---- The dashboard ----------------------------------------------------------------------------------

  route('GET', '/forms', 'editor', async ({ user }) => {
    noTokens(user);
    const out = [];
    for (const f of (await allForms()).sort((a, b) => a.name.localeCompare(b.name))) {
      const readable = canRead(user, f);
      let total = null;
      let unseen = null;
      if (readable) {
        const list = await responsesOf(f);
        total = list.length;
        unseen = list.filter((r) => !r.seenBy?.includes(viewerOf(user))).length;
      }
      out.push({
        id: f.id,
        name: f.name,
        slug: f.slug,
        closed: f.closed,
        fields: f.fields.length,
        readable,
        total,
        unseen,
        updatedAt: f.updatedAt,
      });
    }
    return json(out);
  });

  route('POST', '/forms', 'editor', async ({ req, user }) => {
    noTokens(user);
    const form = cleanForm(await readJson(req), { manage: manage(user) });
    if (await formBySlug(form.slug)) throw new HttpError(409, `Another form already has the short name "${form.slug}"`);
    const id = newId();
    const row = { id, ...form, rev: 1, createdAt: Date.now(), createdBy: user.email, updatedAt: Date.now(), updatedBy: user.email };
    await records.create(formPath(id), row);
    return json(withAccess(row, user), 201);
  });

  const withAccess = (form, user) => ({ ...form, readable: canRead(user, form), manage: manage(user), mail: !!mail });

  route('GET', '/forms/([^/]+)', 'editor', async ({ user, params }) => {
    noTokens(user);
    const form = await formById(params[0]);
    // Editors see the form itself; who is told and who reads responses is for publishers and admins.
    if (!manage(user)) return json(withAccess({ ...form, notify: [], viewers: [], notifyFull: false }, user));
    return json(withAccess(form, user));
  });

  route('PUT', '/forms/([^/]+)', 'editor', async ({ req, user, params }) => {
    noTokens(user);
    const body = await readJson(req);
    const old = await formById(params[0]);
    if (body.rev !== old.rev) throw new HttpError(409, 'Someone else changed this form. Reload it to see their changes.');
    const form = cleanForm(body, { manage: manage(user), old });
    const clash = await formBySlug(form.slug);
    if (clash && clash.id !== old.id) throw new HttpError(409, `Another form already has the short name "${form.slug}"`);
    const saved = await records.update(formPath(old.id), (row) => {
      if (!row || row.rev !== body.rev) throw new HttpError(409, 'Someone else changed this form. Reload it to see their changes.');
      return { ...row, ...form, rev: row.rev + 1, updatedAt: Date.now(), updatedBy: user.email };
    });
    purged.delete(old.id); // a shorter keeping time applies at once
    return json(withAccess(saved, user));
  });

  // Deleting a form deletes its responses too, so it is for publishers and admins.
  route('DELETE', '/forms/([^/]+)', 'publisher', async ({ user, params }) => {
    noTokens(user);
    const form = await formById(params[0]);
    for (const { key } of await records.keys(responsePrefix(form.id))) await removeResponse(form, ridOf(key));
    await records.remove(formPath(form.id));
    return json({ ok: true });
  });

  route('GET', '/forms/([^/]+)/responses', 'editor', async ({ url, user, params }) => {
    noTokens(user);
    const form = await formById(params[0]);
    mustRead(user, form);
    const list = await responsesOf(form);
    const offset = Math.max(0, Number.parseInt(url.searchParams.get('offset') ?? '0', 10) || 0);
    const me = viewerOf(user);
    return json({
      total: list.length,
      unseen: list.filter((r) => !r.seenBy?.includes(me)).length,
      items: list.slice(offset, offset + PAGE).map(({ seenBy, ...r }) => ({ ...r, seen: !!seenBy?.includes(me) })),
    });
  });

  // Marking responses as seen is about the person reading, not a change to the site: it is not in the activity log.
  route('POST', '/forms/([^/]+)/responses/seen', { role: 'editor', quiet: true }, async ({ req, user, params }) => {
    noTokens(user);
    const form = await formById(params[0]);
    mustRead(user, form);
    const { ids, all } = await readJson(req);
    const me = viewerOf(user);
    const wanted = all === true ? null : Array.isArray(ids) ? new Set(ids.filter((i) => ID.test(i ?? '')).slice(0, 500)) : new Set();
    for (const { key } of await records.keys(responsePrefix(form.id))) {
      const rid = key
        .split('/')
        .pop()
        .replace(/\.json$/, '');
      if (wanted && !wanted.has(rid)) continue;
      const r = await records.read(key);
      if (!r || r.seenBy?.includes(me)) continue;
      await records.update(key, (row) => (row && !row.seenBy?.includes(me) ? { ...row, seenBy: [...(row.seenBy ?? []), me] } : null));
    }
    return json({ ok: true });
  });

  route('DELETE', '/forms/([^/]+)/responses/([^/]+)', 'publisher', async ({ user, params }) => {
    noTokens(user);
    const form = await formById(params[0]);
    if (!ID.test(params[1]) || !(await records.read(responsePath(form.id, params[1]))))
      throw new HttpError(404, 'There is no such response');
    await removeResponse(form, params[1]);
    return json({ ok: true });
  });

  route('DELETE', '/forms/([^/]+)/responses', 'publisher', async ({ user, params }) => {
    noTokens(user);
    const form = await formById(params[0]);
    const keys = await records.keys(responsePrefix(form.id));
    for (const { key } of keys) await removeResponse(form, ridOf(key));
    return json({ ok: true, removed: keys.length });
  });

  // A file sent with a response: for the people who read the responses, always downloaded, never shown in the page.
  route('GET', '/forms/([^/]+)/responses/([^/]+)/files/([a-z][a-z0-9_]{0,39})', 'editor', async ({ user, params }) => {
    noTokens(user);
    const form = await formById(params[0]);
    mustRead(user, form);
    const r = ID.test(params[1]) ? await records.read(responsePath(form.id, params[1])) : null;
    const v = r?.data?.[params[2]];
    if (!v?.file) throw new HttpError(404, 'There is no such file');
    const object = await storage.get(filePath(form.id, r.id, params[2], v.ext));
    if (!object?.body) throw new HttpError(404, 'The file is gone');
    const safe =
      String(v.name)
        .replace(/[^\w. -]/g, '_')
        .slice(0, 120) || `file.${v.ext}`;
    return new Response(object.body, {
      headers: {
        ...BASE_HEADERS,
        'content-type': v.mime,
        'content-disposition': `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(v.name)}`,
        'content-security-policy': "default-src 'none'; sandbox",
        'cache-control': 'no-store',
      },
    });
  });

  route('GET', '/forms/([^/]+)/responses\\.csv', 'editor', async ({ user, params }) => {
    noTokens(user);
    const form = await formById(params[0]);
    mustRead(user, form);
    const name = form.slug.replace(/[^a-z0-9-]/g, '') || 'form';
    return new Response(responsesCsv(form, await responsesOf(form)), {
      headers: {
        ...BASE_HEADERS,
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${name}-responses.csv"`,
        'cache-control': 'no-store',
      },
    });
  });

  // ---- Visitors ---------------------------------------------------------------------------------------

  // A form as the page script draws it, with a fresh start time.
  route('GET', '/form/([^/]+)', null, async ({ params }) => {
    const form = await formBySlug(params[0]);
    if (!form) throw new HttpError(404, 'There is no such form');
    const started = await startedToken(form.slug);
    return new Response(
      JSON.stringify({
        form: publicForm(form),
        started,
        action: action(form.slug),
        html: formHtml(form, { action: action(form.slug), started }),
      }),
      { headers: { ...BASE_HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' } },
    );
  });

  /**
   * What a visitor sent, as { name: value or [values] }: JSON from the page script, or an ordinary form post. A form
   * with file fields is sent as multipart: files come as { name, bytes }, at most one per file field.
   */
  async function answersOf(req, form) {
    const type = req.headers.get('content-type') ?? '';
    const files = form.fields.filter((f) => f.type === 'file');
    const most = 100 * 1024 + files.reduce((n, f) => n + Math.min(f.maxMb * 1024 * 1024, maxUploadBytes) + 1024, 0);
    const body = await readBody(req, type.startsWith('multipart/form-data') && files.length ? most : 100 * 1024).catch(() => {
      throw new HttpError(413, 'That is too much to send');
    });
    if (type.startsWith('multipart/form-data') && files.length) {
      let got;
      try {
        got = await new Response(body, { headers: { 'content-type': type } }).formData();
      } catch {
        throw new HttpError(400, 'The form could not be read');
      }
      const raw = {};
      const names = new Set(files.map((f) => f.name));
      for (const [k, v] of got) {
        if (typeof v === 'string') raw[k] = k in raw ? [].concat(raw[k], v) : v;
        else if (names.has(k) && !(k in raw) && v.size) raw[k] = { name: v.name, bytes: Buffer.from(await v.arrayBuffer()) };
      }
      // The page script asks for JSON; a browser without it gets a page.
      return { raw, js: (req.headers.get('accept') ?? '').includes('application/json') };
    }
    if (type.startsWith('application/json')) {
      try {
        const o = JSON.parse(body.toString('utf8'));
        if (o && typeof o === 'object' && !Array.isArray(o)) return { raw: o, js: true };
      } catch {
        // falls through
      }
      throw new HttpError(400, 'Invalid JSON');
    }
    if (type.startsWith('application/x-www-form-urlencoded')) {
      const raw = {};
      for (const [k, v] of new URLSearchParams(body.toString('utf8'))) raw[k] = k in raw ? [].concat(raw[k], v) : v;
      return { raw, js: false };
    }
    throw new HttpError(415, 'Send the form as a web form or JSON');
  }

  // Without JavaScript the browser shows what the server answers: a plain page with the outcome and a way back.
  const page = (title, message, back, status = 200) =>
    new Response(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escape(title)}</title><style>body{font:17px/1.5 system-ui,sans-serif;max-width:36rem;margin:12vh auto;padding:0 20px;color:#1c2430}h1{font-size:1.5rem}li{margin:.2em 0}a{color:#2456d6}</style></head><body><h1>${escape(title)}</h1>${message}${back ? `<p><a href="${escape(back)}">Back to the page</a></p>` : ''}</body></html>`,
      { status, headers: { ...BASE_HEADERS, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
    );
  const escape = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // The page the form was on, as a path of this site (never somewhere else).
  const pageOf = (req, raw) => {
    const from = typeof raw.cms_page === 'string' ? raw.cms_page : req.headers.get('referer');
    try {
      const u = new URL(from ?? '', origin ?? req.url);
      if (u.origin !== new URL(origin ?? req.url).origin) return null;
      return (u.pathname + u.search).slice(0, 500);
    } catch {
      return null;
    }
  };

  route('POST', '/form/([^/]+)', null, async ({ req, ip, params }) => {
    const form = await formBySlug(params[0]);
    if (!form) throw new HttpError(404, 'There is no such form');
    const { raw, js } = await answersOf(req, form);
    const back = pageOf(req, raw);
    const thanks = () =>
      js
        ? json({ ok: true, message: form.successMessage })
        : page('Thank you', `<p>${escape(form.successMessage).replace(/\n/g, '<br>')}</p>`, back);
    if (form.closed) {
      const m = form.closedMessage || 'This form is closed.';
      return js ? json({ error: m }, 403) : page('This form is closed', `<p>${escape(m)}</p>`, back, 403);
    }
    // Bots: the hidden box filled in, or sent too quickly. They are told it worked, so they learn nothing; nothing is kept.
    if (raw[HONEYPOT] || !(await startedOk(form.slug, raw[STARTED]))) return thanks();
    try {
      if (ip && ip !== 'unknown') await limits.hit(`form-ip:${ip}`, PER_IP);
      await limits.hit(`form:${form.id}`, PER_FORM);
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      const m = 'Too many forms have been sent from here. Please try again in an hour.';
      return js ? json({ error: m }, 429) : page('Please try again later', `<p>${m}</p>`, back, 429);
    }
    const { data, errors } = checkAnswers(form, raw, { uploadTypes, maxUploadBytes });
    if (Object.keys(errors).length) {
      if (js) return json({ error: 'Please check the form', errors }, 400);
      const label = (n) => form.fields.find((f) => f.name === n)?.label ?? n;
      return page(
        'Please check the form',
        `<ul>${Object.entries(errors)
          .map(([n, m]) => `<li><strong>${escape(label(n))}</strong>: ${escape(m)}</li>`)
          .join('')}</ul><p>Go back, correct these and send it again.</p>`,
        back,
        400,
      );
    }
    await purge(form);
    const at = Date.now();
    const rid = `${at.toString(36).padStart(10, '0')}-${randomBytes(4).toString('hex')}`;
    // Pictures are re-encoded, as in the media library, which drops what they carry besides the picture (such as where
    // a photo was taken). All are checked before any is stored, then each is stored under the response's id.
    const images = await imagesReady;
    const files = Object.entries(data).filter(([, v]) => v?.file);
    for (const [field, v] of files)
      if (images && v.mime.startsWith('image/'))
        try {
          v.bytes = (await images.inspect(v.bytes, v.ext)).buffer;
        } catch {
          return js
            ? json({ error: 'Please check the form', errors: { [field]: 'This picture could not be read' } }, 400)
            : page('Please check the form', '<p>A picture could not be read.</p>', back, 400);
        }
    for (const [field, v] of files) {
      await storage.put(filePath(form.id, rid, field, v.ext), v.bytes, { type: v.mime, onlyIfNew: true });
      data[field] = { file: true, name: v.name, mime: v.mime, ext: v.ext, size: v.bytes.length };
    }
    const row = { id: rid, form: form.id, at, page: back, data, seenBy: [] };
    await records.create(responsePath(form.id, rid), row);
    notify(form, row);
    return thanks();
  });

  /** Emails the people a form names. Answers go in only when the form says so: email is less private than the dashboard. */
  function notify(form, r) {
    if (!mail || !form.notify.length) return;
    const link = `${origin}${adminUrl}/forms/${form.id}`;
    const answers = form.notifyFull
      ? `\n\n${form.fields
          .filter((f) => f.type !== 'heading' && r.data[f.name] !== undefined)
          .map((f) => `${f.label}: ${answerText(f, r.data[f.name])}`)
          .join('\n')}`
      : '';
    const subject = `New response to "${form.name}"`.replace(/[\r\n]+/g, ' ');
    const text = `Someone filled in "${form.name}"${r.page ? ` on ${r.page}` : ''} at ${new Date(r.at).toUTCString()}.${answers}\n\nRead it in the dashboard:\n${link}\n`;
    for (const to of form.notify)
      Promise.resolve()
        .then(() => mail.send({ to, subject, text }))
        .catch((e) => console.error('[contentment] could not email about a form response:', e.message));
  }

  /** Unseen responses for the dashboard's home page: [{ id, name, unseen }] of the forms this person reads. */
  async function unseenResponses(user) {
    const out = [];
    for (const f of await allForms()) {
      if (!canRead(user, f)) continue;
      const n = (await responsesOf(f)).filter((r) => !r.seenBy?.includes(viewerOf(user))).length;
      if (n) out.push({ id: f.id, name: f.name, unseen: n });
    }
    return out;
  }

  /** A file answer from an export, checked: only the kinds and fields a form file can have. */
  const fileOf = (v) => {
    if (!v || typeof v !== 'object' || v.file !== true) return null;
    const kinds = {
      png: 'image/png',
      jpg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
      pdf: 'application/pdf',
      txt: 'text/plain',
      csv: 'text/csv',
      md: 'text/markdown',
    };
    if (!Object.hasOwn(kinds, v.ext) || kinds[v.ext] !== v.mime) return null;
    return { file: true, name: String(v.name ?? 'file').slice(0, 200), mime: v.mime, ext: v.ext, size: Number(v.size) || 0 };
  };

  return {
    formMarkup,
    fillForms: (html) => fillForms(html, (slug, attrs) => formMarkup(slug, attrs)),
    unseenResponses,
    cleanFormRecord: (row) => ({
      ...cleanForm(row, { manage: true }),
      id: row.id,
      rev: Number.isInteger(row.rev) ? row.rev : 1,
      createdAt: Number(row.createdAt) || Date.now(),
      updatedAt: Number(row.updatedAt) || Date.now(),
    }),
    cleanResponseRecord: (formId, row) => ({
      id: row.id,
      form: formId,
      at: Number(row.at) || sentAt(row.id),
      page: typeof row.page === 'string' ? row.page.slice(0, 500) : null,
      // Answers are text, numbers, yes/no, lists of text or a file's description; anything else is dropped.
      data: Object.fromEntries(
        Object.entries(row.data && typeof row.data === 'object' && !Array.isArray(row.data) ? row.data : {})
          .filter(([k]) => /^[a-z][a-z0-9_]{0,39}$/.test(k))
          .map(([k, v]) => [k, Array.isArray(v) ? v.filter((x) => typeof x === 'string').map((x) => x.slice(0, 200)) : (fileOf(v) ?? v)])
          .filter(([, v]) => Array.isArray(v) || v?.file === true || typeof v === 'boolean' || Number.isFinite(v) || typeof v === 'string')
          .map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 10000) : v]),
      ),
      seenBy: Array.isArray(row.seenBy) ? row.seenBy.filter((x) => typeof x === 'string').slice(0, 1000) : [],
    }),
  };
}
