/*
 * Code snippets: HTML that admins add to every page (or chosen ones) of the site, scripts included, for analytics,
 * chat widgets and the like. This is the one place where someone signed in to the dashboard can make code run in
 * visitors' browsers, so it is guarded:
 * - admins only, signed in to the dashboard: never API tokens or AI connections (the routes are closed to tokens);
 * - saving needs a recent sign-in (or the password again);
 * - every other admin is emailed when the code changes, and each version is kept;
 * - the option customCode: { approval: true } makes a change wait until another admin approves it;
 * - customCode: false in code, or the off switch (dashboard, or `contentment disable-code`), stops them at once;
 * - a restored backup brings snippets back switched off.
 * Custom CSS (Settings) and the HTML section block are cleaned and cannot run code: they are not part of this.
 */
import * as s from '../security.js';
import { escapeHtml } from '../seo.js';
import { sizesCss } from '../sizes.js';
import { HttpError, json, readJson, userPath } from './shared.js';

const KEY = 'settings/code.json';
const FRESH_MS = 15 * 60 * 1000;
const READ_MS = 2000;
const MAX_SNIPPETS = 30;
const MAX_CODE = 50000;
const HISTORY = 20;
export const PLACES = ['head', 'bodyStart', 'bodyEnd'];
/** What a snippet is for. Necessary ones always run; the others wait for the visitor's consent when the banner is on. */
export const CATEGORIES = ['necessary', 'analytics', 'marketing'];
export const DEFAULT_CONSENT = {
  on: false,
  text: 'We use cookies for analytics and marketing only if you agree. Necessary cookies keep the site working.',
  accept: 'Accept all',
  reject: 'Reject all',
  choose: 'Choose',
  policy: '',
};
const PAGE = /^\/[\w.~/-]{0,300}\*?$/;
const NONCE = /^[\w+/=-]{8,200}$/;

/** customCode: true (default) | false | { approval } */
export function defineCustomCode(option) {
  if (option === undefined || option === true) return { approval: false };
  if (option === false) return null;
  if (option && typeof option === 'object') {
    if (option.approval !== undefined && typeof option.approval !== 'boolean')
      throw new TypeError('customCode.approval must be true or false');
    return { approval: !!option.approval };
  }
  throw new TypeError('customCode must be true, false or { approval: true }');
}

/** Checks a list of snippets: names, places, pages and size. Throws a 400 that says what is wrong. */
export function cleanSnippets(list) {
  if (!Array.isArray(list) || list.length > MAX_SNIPPETS) throw new HttpError(400, `Send at most ${MAX_SNIPPETS} snippets`);
  const ids = new Set();
  return list.map((x, i) => {
    const n = `Snippet ${i + 1}`;
    if (!x || typeof x !== 'object') throw new HttpError(400, `${n} is not valid`);
    const id = typeof x.id === 'string' && /^[\w-]{1,40}$/.test(x.id) ? x.id : s.token().slice(0, 12);
    if (ids.has(id)) throw new HttpError(400, `${n} has the same id as another`);
    ids.add(id);
    const name = typeof x.name === 'string' ? x.name.trim() : '';
    // eslint-disable-next-line no-control-regex -- a name is one line
    if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name))
      throw new HttpError(400, `${n} needs a name of at most 80 characters`);
    if (!PLACES.includes(x.place)) throw new HttpError(400, `${name}: choose where it goes (head, bodyStart or bodyEnd)`);
    if (typeof x.code !== 'string' || x.code.length > MAX_CODE)
      throw new HttpError(400, `${name}: the code must be text of at most ${MAX_CODE} characters`);
    // eslint-disable-next-line no-control-regex -- only ordinary line breaks and tabs
    if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(x.code.replace(/\r\n?/g, '\n')))
      throw new HttpError(400, `${name}: the code has characters that are not text`);
    const pages = x.pages ?? [];
    if (!Array.isArray(pages) || pages.length > 50 || !pages.every((p) => typeof p === 'string' && PAGE.test(p)))
      throw new HttpError(400, `${name}: pages are addresses like /contact or /blog/* (at most 50); leave empty for every page`);
    const category = x.category ?? 'necessary';
    if (!CATEGORIES.includes(category)) throw new HttpError(400, `${name}: the category is necessary, analytics or marketing`);
    return { id, name, place: x.place, pages: [...new Set(pages)], code: x.code.replace(/\r\n?/g, '\n'), on: x.on !== false, category };
  });
}

/** The consent banner's settings: whether it is on, its words and the privacy page's address. */
export function cleanConsent(c) {
  if (c === undefined || c === null) return { ...DEFAULT_CONSENT };
  if (typeof c !== 'object') throw new HttpError(400, 'consent must be an object');
  const words = (k, max) => {
    const v = c[k] === undefined ? DEFAULT_CONSENT[k] : c[k];
    if (typeof v !== 'string' || !v.trim() || v.length > max)
      throw new HttpError(400, `The banner's ${k} must be text of at most ${max} characters`);
    return v.trim().replace(/\s+/g, ' ');
  };
  const policy = typeof c.policy === 'string' && c.policy.trim() ? s.safeUrl(c.policy.trim(), { links: true }) : '';
  return {
    on: c.on === true,
    text: words('text', 600),
    accept: words('accept', 40),
    reject: words('reject', 40),
    choose: words('choose', 40),
    policy,
  };
}

const CATEGORY_NAMES = {
  analytics: 'Analytics: counting visits and how the site is used',
  marketing: 'Marketing: adverts and following visits across sites',
};

/**
 * The banner and the script that keeps snippets waiting until the visitor agrees. The visitor's choice is a cookie
 * (cms_consent=analytics,marketing or none) for six months; any element with data-cms-cookie-settings, or a link to
 * #cookie-settings, opens the banner again. Every word is escaped; the script and style carry the page's nonce.
 */
export function consentHtml(consent, categories, nonce) {
  const n = nonce ? ` nonce="${escapeHtml(nonce)}"` : '';
  const boxes = categories.map((c) => `<label><input type="checkbox" value="${c}"> ${escapeHtml(CATEGORY_NAMES[c])}</label>`).join('');
  const policy = consent.policy ? ` <a href="${escapeHtml(consent.policy)}">Privacy and cookies</a>` : '';
  return `<div id="cms-consent" role="dialog" aria-label="Cookies" aria-live="polite" hidden><p>${escapeHtml(consent.text)}${policy}</p><div class="cms-consent-choose" hidden><label><input type="checkbox" checked disabled> Necessary: keeps the site working</label>${boxes}</div><div class="cms-consent-buttons"><button type="button" data-do="reject">${escapeHtml(consent.reject)}</button><button type="button" data-do="choose">${escapeHtml(consent.choose)}</button><button type="button" data-do="accept">${escapeHtml(consent.accept)}</button></div></div>
<style${n}>#cms-consent{position:fixed;z-index:2147483000;left:16px;right:16px;bottom:16px;max-width:640px;margin:0 auto;padding:16px 18px;background:#fff;color:#1d232b;border-radius:12px;box-shadow:0 8px 30px rgba(16,24,40,.25);font:15px/1.5 system-ui,sans-serif}#cms-consent[hidden],#cms-consent [hidden]{display:none}#cms-consent p{margin:0 0 12px}#cms-consent a{color:inherit}#cms-consent label{display:block;margin:4px 0}.cms-consent-choose{margin:0 0 12px}.cms-consent-buttons{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}#cms-consent button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid #c5cbd3;background:#fff;color:#1d232b;cursor:pointer}#cms-consent button[data-do=accept]{background:#1d232b;color:#fff;border-color:#1d232b}</style>
<script${n}>${CONSENT_SCRIPT}</script>`;
}

const CONSENT_SCRIPT = `(()=>{const box=document.getElementById('cms-consent');if(!box)return;const nonce=document.currentScript&&document.currentScript.nonce;const ran=new Set();
const read=()=>{const m=document.cookie.match(/(?:^|; )cms_consent=([^;]*)/);return m?decodeURIComponent(m[1]).split(',').filter((c)=>c&&c!=='none'):null};
const run=(cats)=>{for(const t of [...document.querySelectorAll('template[data-cms-consent]')]){const cat=t.dataset.cmsConsent;if(!cats.includes(cat))continue;ran.add(cat);const frag=t.content.cloneNode(true);for(const old of [...frag.querySelectorAll('script')]){const s=document.createElement('script');for(const a of old.attributes)s.setAttribute(a.name,a.value);if(nonce)s.nonce=nonce;s.text=old.text;old.replaceWith(s)}const place=t.dataset.cmsPlace;if(place==='head')document.head.append(frag);else if(place==='bodyStart')document.body.prepend(frag);else document.body.append(frag);t.remove()}};
const boxes=()=>[...box.querySelectorAll('.cms-consent-choose input:not([disabled])')];
const save=(cats)=>{document.cookie='cms_consent='+encodeURIComponent(cats.join(',')||'none')+'; path=/; max-age=15552000; samesite=lax'+(location.protocol==='https:'?'; secure':'');box.hidden=true;if([...ran].some((c)=>!cats.includes(c)))location.reload();else run(cats)};
const show=()=>{const now=read()||[];for(const b of boxes())b.checked=now.includes(b.value);box.hidden=false;box.querySelector('button').focus()};
box.addEventListener('click',(e)=>{const d=e.target.closest('button')?.dataset.do;if(d==='accept')save(boxes().map((b)=>b.value));else if(d==='reject')save([]);else if(d==='choose'){const panel=box.querySelector('.cms-consent-choose');if(panel.hidden){panel.hidden=false;e.target.textContent='Save choices'}else save(boxes().filter((b)=>b.checked).map((b)=>b.value))}});
document.addEventListener('click',(e)=>{const a=e.target.closest('[data-cms-cookie-settings],a[href="#cookie-settings"]');if(a){e.preventDefault();show()}});
const now=read();if(now)run(now);else box.hidden=false})();`;

/** Whether a snippet's page list covers a path. Empty: every page. "/blog/*" covers /blog and everything under it. */
export function coversPath(pages, path) {
  if (!pages.length) return true;
  return pages.some((p) => (p.endsWith('*') ? path.startsWith(p.slice(0, -1)) || `${path}/` === p.slice(0, -1) : p === path));
}

/** Gives every <script> and <style> in the code the page's CSP nonce, so they run under a strict policy. */
const withNonce = (code, nonce) =>
  nonce ? code.replace(/<(script|style)\b(?![^>]*\snonce=)/gi, `<$1 nonce="${escapeHtml(nonce)}"`) : code;

/** Puts { head, bodyStart, bodyEnd } HTML into a page: before </head>, after <body>, before the last </body>. */
export function insertCode(html, { head, bodyStart, bodyEnd }) {
  let out = html;
  if (head) {
    const i = out.search(/<\/head\s*>/i);
    if (i >= 0) out = `${out.slice(0, i)}${head}\n${out.slice(i)}`;
  }
  if (bodyStart) {
    const m = /<body\b[^>]*>/i.exec(out);
    if (m) out = `${out.slice(0, m.index + m[0].length)}\n${bodyStart}${out.slice(m.index + m[0].length)}`;
  }
  if (bodyEnd) {
    const i = out.toLowerCase().lastIndexOf('</body');
    out = i >= 0 ? `${out.slice(0, i)}${bodyEnd}\n${out.slice(i)}` : `${out}\n${bodyEnd}`;
  }
  return out;
}

export function setupCode(ctx) {
  const { route, records, auth, mail, origin, adminUrl, publicAge, customCode, signIn } = ctx;

  let cache = { at: 0, value: null };
  async function stored() {
    if (Date.now() - cache.at > READ_MS) cache = { at: Date.now(), value: await records.read(KEY, publicAge) };
    return cache.value ?? { snippets: [], rev: 0 };
  }
  const forgetCode = () => (cache = { at: 0, value: null });
  records.onForget(/^settings\/code\.json$/, forgetCode);

  /** The site's custom CSS and the snippets for one address, ready to put into the page. */
  async function siteCode(url = '/', { nonce } = {}) {
    if (nonce !== undefined && (typeof nonce !== 'string' || !NONCE.test(nonce))) throw new TypeError('nonce must be a CSP nonce');
    const path = new URL(String(url), 'http://x').pathname;
    const out = { head: '', bodyStart: '', bodyEnd: '' };
    const { css } = await ctx.siteSettings();
    // What shows each screen size its own text and pictures (and hides section blocks meant for other sizes).
    out.head = `<style data-contentment-sizes${nonce ? ` nonce="${escapeHtml(nonce)}"` : ''}>${sizesCss(ctx.breakpoints)}</style>`;
    // Marked !important, so what admins write always wins over the site's own styles.
    if (css) out.head += `\n<style data-contentment-css${nonce ? ` nonce="${escapeHtml(nonce)}"` : ''}>\n${s.importantCss(css)}\n</style>`;
    if (!customCode) return out;
    const code = await stored();
    if (code.off) return out;
    const consent = code.consent?.on ? code.consent : null;
    const held = new Set();
    for (const snip of code.snippets) {
      if (!snip.on || !coversPath(snip.pages, path)) continue;
      const category = snip.category ?? 'necessary';
      if (consent && category !== 'necessary') {
        // Inert until the visitor agrees: a template's content is never run or loaded.
        held.add(category);
        out.bodyEnd += `${out.bodyEnd ? '\n' : ''}<template data-cms-consent="${category}" data-cms-place="${snip.place}">${withNonce(snip.code, nonce)}</template>`;
      } else out[snip.place] += `${out[snip.place] ? '\n' : ''}${withNonce(snip.code, nonce)}`;
    }
    // The banner only appears on pages with something to ask about.
    if (held.size)
      out.bodyEnd += `\n${consentHtml(
        consent,
        CATEGORIES.filter((c) => held.has(c)),
        nonce,
      )}`;
    return out;
  }

  const needOn = () => {
    if (!customCode) throw new HttpError(403, 'Code snippets are turned off in this site’s code (customCode: false)');
  };
  /** Changing what runs on the site needs a recent sign-in, or the password again. A site's own logins decide this themselves. */
  async function needFresh(user, password) {
    if (auth || user.signedInAt > Date.now() - FRESH_MS) return;
    if (!signIn.has('password') || password === undefined)
      throw new HttpError(403, 'For safety, sign out and in again (or give your password) to change code snippets');
    await ctx.limits.hit(`code-password:${user.id}`, 10);
    const row = await records.read(userPath(user.id));
    if (!(await s.verifyPassword(String(password).slice(0, 200), row?.hash))) throw new HttpError(403, 'Password is wrong');
  }

  /** Tells every other admin, so a change nobody expected is noticed. Never includes the code itself. */
  async function tellAdmins(user, subject, lines) {
    if (auth || !mail) return;
    const site = (await ctx.brand()).name || origin || 'your site';
    const admins = (await records.list('users/')).filter((u) => u.role === 'admin' && !u.disabled && u.email !== user.email);
    for (const a of admins)
      Promise.resolve(
        mail.send({
          to: a.email,
          subject: `${subject} on ${site}`,
          text: `${lines.join('\n')}\n\nSee it in the dashboard: ${origin ?? ''}${adminUrl}/code\n\nIf you did not expect this, switch code snippets off there and check who changed them.`,
        }),
      ).catch((e) => console.error('[contentment] could not send mail:', e.message));
  }

  const summary = (list) =>
    list.length
      ? list.map((x) => `- ${x.name} (${x.on ? `${x.place}, ${x.category ?? 'necessary'}` : 'switched off'})`).join('\n')
      : '(none)';
  const view = (c) => ({
    snippets: c.snippets.map((x) => ({ ...x, category: x.category ?? 'necessary' })),
    consent: cleanConsent(c.consent),
    rev: c.rev,
    off: !!c.off,
    offBy: c.offBy ?? null,
    updatedAt: c.updatedAt ?? null,
    by: c.by ?? null,
    pending: c.pending ?? null,
    history: (c.history ?? []).map(({ at, by, snippets }) => ({ at, by, names: snippets.map((x) => x.name) })),
    approval: !!customCode?.approval,
    enabled: !!customCode,
  });

  route('GET', '/code', 'admin', async () => json(view(await stored())));

  route('PUT', '/code', 'admin', async ({ req, user }) => {
    needOn();
    const { snippets, rev, password, consent: wanted } = await readJson(req);
    await needFresh(user, password);
    const list = cleanSnippets(snippets);
    const consent = wanted === undefined ? undefined : cleanConsent(wanted);
    const approval = customCode.approval;
    const saved = await records.update(KEY, (old) => {
      const c = old ?? { snippets: [], rev: 0 };
      if (rev !== c.rev) throw new HttpError(409, 'Someone else changed the snippets meanwhile. Reload to see them.');
      if (approval) return { ...c, pending: { snippets: list, consent, by: user.email, at: Date.now(), rev: c.rev } };
      return live(c, list, user.email, consent);
    });
    forgetCode();
    await tellAdmins(user, approval ? 'Code snippets wait for approval' : 'Code snippets changed', [
      `${user.email} ${approval ? 'asked to change' : 'changed'} the code that runs on every page of the site. Snippets now:`,
      summary(list),
      ...(consent ? [`Cookie consent banner: ${consent.on ? 'on' : 'off'}`] : []),
    ]);
    return json(view(saved));
  });

  route('POST', '/code/approve', 'admin', async ({ req, user }) => {
    needOn();
    const { rev, password } = await readJson(req);
    await needFresh(user, password);
    const saved = await records.update(KEY, (old) => {
      const p = old?.pending;
      if (!p) throw new HttpError(404, 'Nothing waits for approval');
      if (p.by === user.email) throw new HttpError(403, 'Another admin has to approve your change');
      if (rev !== old.rev || p.rev !== old.rev) throw new HttpError(409, 'The snippets changed meanwhile. Reload to see them.');
      const { pending: _, ...rest } = live(old, p.snippets, p.by, p.consent);
      return { ...rest, approvedBy: user.email };
    });
    forgetCode();
    await tellAdmins(user, 'Code snippets changed', [
      `${user.email} approved a change to the site's code. Snippets now:`,
      summary(saved.snippets),
    ]);
    return json(view(saved));
  });

  route('DELETE', '/code/pending', 'admin', async () => {
    const saved = await records.update(KEY, (old) => {
      const { pending: _, ...rest } = old ?? { snippets: [], rev: 0 };
      return rest;
    });
    forgetCode();
    return json(view(saved));
  });

  // The off switch: stops every snippet at once without losing them. Turning them back on is a change like any other.
  route('POST', '/code/off', 'admin', async ({ req, user }) => {
    const { off, password } = await readJson(req);
    if (typeof off !== 'boolean') throw new HttpError(400, 'off is true or false');
    if (!off) {
      needOn();
      await needFresh(user, password);
    }
    const saved = await records.update(KEY, (old) => ({ ...(old ?? { snippets: [], rev: 0 }), off, offBy: off ? user.email : null }));
    forgetCode();
    await tellAdmins(user, off ? 'Code snippets switched off' : 'Code snippets switched on', [
      `${user.email} switched ${off ? 'off' : 'on'} the code snippets that run on the site.`,
      ...(off ? [] : ['Snippets:', summary(saved.snippets)]),
    ]);
    return json(view(saved));
  });

  function live(c, list, by, consent) {
    const history = [{ snippets: c.snippets, by: c.by ?? null, at: c.updatedAt ?? 0 }, ...(c.history ?? [])].filter(
      (h) => h.snippets.length || h.at,
    );
    return {
      ...c,
      snippets: list,
      ...(consent && { consent }),
      rev: c.rev + 1,
      updatedAt: Date.now(),
      by,
      history: history.slice(0, HISTORY),
    };
  }

  /** Switches every snippet off (the command line's `contentment disable-code`). */
  async function disableCode(by = 'command line') {
    await records.update(KEY, (old) => ({ ...(old ?? { snippets: [], rev: 0 }), off: true, offBy: by }));
    forgetCode();
  }

  /** A backup's code record, checked: snippets come back switched off, for an admin to look at and switch on. */
  function cleanCodeRecord(row) {
    return {
      snippets: cleanSnippets(row?.snippets ?? []),
      ...(row?.consent && { consent: cleanConsent(row.consent) }),
      rev: Number.isInteger(row?.rev) ? row.rev : 0,
      off: true,
      offBy: 'restored from a backup',
    };
  }

  return { siteCode, disableCode, cleanCodeRecord, forgetCode };
}
