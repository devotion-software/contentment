/*
 * Site settings: what admins change on the dashboard's Settings screen, over what the code sets. The site's name, the
 * sign-in message, the dashboard's colour and logo, the favicon, robots.txt, whether search engines may list the
 * site, and custom CSS (cleaned: it changes how the site looks, it cannot run code; code snippets are in code.js). Everything about security, storage and sign-in stays in code (contentment.config.js), where it is reviewed
 * and versioned: the screen only shows it.
 */
import { parseDocument } from 'htmlparser2';
import { findAll, findOne, appendChild } from 'domutils';
import render from 'dom-serializer';
import * as s from '../security.js';
import { escapeHtml } from '../seo.js';
import { loadTemplate } from './templates.js';
import { HttpError, json, readJson } from './shared.js';

const KEY = 'settings/site.json';
const FRESH_MS = 2000; // how long this process trusts its copy (other servers' changes show within this)
const ROBOTS_MAX = 5000;
const MODES = ['off', 'maintenance', 'soon'];
const SLOT = 'data-cms-maintenance';
const WORDS = {
  maintenance: { title: 'Back soon', message: 'We are working on the site. Please come back in a little while.' },
  soon: { title: 'Coming soon', message: 'This site is not open yet. Please come back soon.' },
};
const DEFAULT_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title></title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 18px/1.6 system-ui, sans-serif; color: #1d232b; background: #f6f7f9; }
  main { max-width: 34rem; padding: 40px 24px; text-align: center; }
  h1 { font-size: clamp(30px, 6vw, 46px); line-height: 1.15; margin: 0 0 16px; }
  p { margin: 0; color: #4a5361; white-space: pre-line; }
  .cms-site-name { font-size: 15px; letter-spacing: .04em; text-transform: uppercase; color: #6b7480; margin-bottom: 20px; }
</style>
</head>
<body>
<main ${SLOT}></main>
</body>
</html>`;

export function setupSettings(ctx) {
  const { route, records, base, branding, seo, publicAge } = ctx;
  const mo = ctx.maintenanceOption;
  if (mo !== undefined && (typeof mo !== 'object' || mo === null || Array.isArray(mo)))
    throw new TypeError('maintenance must be { template }');
  const template = mo?.template === undefined ? () => DEFAULT_PAGE : loadTemplate(mo.template, base, SLOT, 'maintenance.template');
  const MEDIA = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/media/[a-z0-9][a-z0-9._/-]{0,600}(\\?v=\\d{1,9})?$`);

  let cache = { at: 0, value: {} };
  /** The stored settings ({} when none were saved). */
  async function stored() {
    if (Date.now() - cache.at > FRESH_MS) cache = { at: Date.now(), value: (await records.read(KEY, publicAge)) ?? {} };
    return cache.value;
  }

  /** What is in effect: the saved settings over the code's branding and seo options. */
  async function siteSettings() {
    const v = await stored();
    return {
      name: v.name || branding.name || seo?.siteName || undefined,
      message: v.message || branding.message,
      color: v.color || branding.color,
      logo: v.logo || branding.logo,
      favicon: v.favicon || undefined,
      robots: v.robots || undefined,
      searchEngines: v.searchEngines === 'block' ? 'block' : 'allow',
      css: v.css || '',
      maintenance: MODES.includes(v.maintenance?.mode) ? v.maintenance.mode : 'off',
    };
  }

  /** The dashboard's brand: name, logo, colour and sign-in message. */
  const brand = async () => {
    const { name, logo, color, message } = await siteSettings();
    return { name, logo, color, message };
  };

  const text = (v, max, what) => {
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string' || v.length > max) throw new HttpError(400, `${what} must be text of at most ${max} characters`);
    // eslint-disable-next-line no-control-regex -- control characters are what is refused
    if (/[\u0000-\u001f\u007f]/.test(v)) throw new HttpError(400, `${what} must be a single line of text`);
    return v.trim();
  };
  const address = (v, what) => {
    const u = text(v, 600, what);
    if (!u) return '';
    try {
      if (s.safeUrl(u) === u) return u;
    } catch {
      /* refused below */
    }
    throw new HttpError(400, `${what} must be an https:// address or a path on this site`);
  };

  /** Checks a change and returns the settings to keep. Fields left out keep their value. */
  function cleanSettings(body, old) {
    const out = { ...old };
    if ('name' in body) out.name = text(body.name, 80, 'The site name');
    if ('message' in body) out.message = text(body.message, 300, 'The sign-in message');
    if ('color' in body) {
      const c = text(body.color, 7, 'The colour').toLowerCase();
      if (c && !/^#[0-9a-f]{6}$/.test(c)) throw new HttpError(400, 'The colour must look like #2f5bea');
      out.color = c;
    }
    if ('logo' in body) out.logo = address(body.logo, 'The logo');
    if ('favicon' in body) {
      // Only a picture from the media library, so it is checked and served like any upload.
      const f = text(body.favicon, 700, 'The favicon');
      if (f && !MEDIA.test(f)) throw new HttpError(400, 'Choose the favicon from the media library');
      out.favicon = f;
    }
    if ('robots' in body) {
      const r = body.robots ?? '';
      if (typeof r !== 'string' || r.length > ROBOTS_MAX)
        throw new HttpError(400, `robots.txt must be text of at most ${ROBOTS_MAX} characters`);
      // eslint-disable-next-line no-control-regex -- only ordinary line breaks and tabs are allowed
      if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(r.replace(/\r\n?/g, '\n'))) throw new HttpError(400, 'robots.txt must be plain text');
      out.robots = r.replace(/\r\n?/g, '\n').trim();
    }
    if ('css' in body) out.css = s.cleanCss(body.css);
    if ('maintenance' in body) {
      const m = body.maintenance ?? {};
      if (typeof m !== 'object' || Array.isArray(m)) throw new HttpError(400, 'maintenance is { mode, title, message }');
      if (!MODES.includes(m.mode ?? 'off')) throw new HttpError(400, 'maintenance.mode is off, maintenance or soon');
      const message = m.message ?? '';
      if (typeof message !== 'string' || message.length > 1000)
        throw new HttpError(400, 'The message must be text of at most 1000 characters');
      // eslint-disable-next-line no-control-regex -- line breaks are allowed, other control characters are not
      if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(message.replace(/\r\n?/g, '\n')))
        throw new HttpError(400, 'The message must be plain text');
      out.maintenance = { mode: m.mode ?? 'off', title: text(m.title, 120, 'The title'), message: message.replace(/\r\n?/g, '\n').trim() };
    }
    if ('searchEngines' in body) {
      if (!['allow', 'block'].includes(body.searchEngines)) throw new HttpError(400, 'searchEngines is allow or block');
      out.searchEngines = body.searchEngines;
    }
    return out;
  }

  route('GET', '/settings', 'admin', async () =>
    json({ settings: await stored(), inEffect: await siteSettings(), code: ctx.codeSettings }),
  );

  route('PUT', '/settings', 'admin', async ({ req, user }) => {
    const body = await readJson(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Send the settings as an object');
    const saved = await records.update(KEY, (old) => ({
      ...cleanSettings(body, old ?? {}),
      updatedAt: Date.now(),
      by: user.email ?? null,
    }));
    forgetSettings();
    return json({ settings: saved, inEffect: await siteSettings() });
  });

  /** /robots.txt and /favicon.ico when the settings set them; null lets the site's own files answer. */
  async function siteFile(req, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return null;
    if (url.pathname !== '/robots.txt' && url.pathname !== '/favicon.ico') return null;
    const now = await siteSettings();
    const headers = { 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300' };
    if (url.pathname === '/favicon.ico') {
      if (!now.favicon) return null;
      return new Response(null, { status: 302, headers: { ...headers, location: now.favicon } });
    }
    let body;
    if (now.searchEngines === 'block') body = 'User-agent: *\nDisallow: /\n';
    else if (now.robots) {
      body = `${now.robots}\n`;
      if (seo && !/^\s*sitemap\s*:/im.test(body)) body += `\nSitemap: ${seo.siteUrl}/sitemap.xml\n`;
    } else return null;
    return new Response(req.method === 'HEAD' ? null : body, {
      headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' },
    });
  }

  /**
   * Maintenance and coming-soon mode: visitors asking for a page (an address without a file extension, or .html) get
   * a 503 page; signed-in people see the site as usual. Files (pictures, CSS, scripts), the CMS's own addresses,
   * robots.txt, feeds and the sitemap stay reachable, and only GET and HEAD are answered: forms and webhooks the
   * site's own code receives keep working.
   */
  async function maintenanceResponse(req, url, signedIn) {
    const m = (await stored()).maintenance;
    if (!m || !WORDS[m.mode]) return null;
    if (req.method !== 'GET' && req.method !== 'HEAD') return null;
    const last = url.pathname.split('/').pop();
    if (last.includes('.') && !/\.html?$/i.test(last)) return null;
    if (url.pathname === base || url.pathname.startsWith(`${base}/`) || url.pathname.startsWith('/.well-known/')) return null;
    // Signed-in people see the site. If the sign-in check fails, the site stays closed.
    if (await signedIn().catch(() => null)) return null;
    const headers = {
      'content-type': 'text/html; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
      ...(m.mode === 'maintenance' && { 'retry-after': '3600' }),
    };
    if (req.method === 'HEAD') return new Response(null, { status: 503, headers });
    return new Response(await maintenanceHtml(m), { status: 503, headers });
  }

  /** The maintenance page: the template with the title and message put in (as text). */
  async function maintenanceHtml(m) {
    const title = m.title || WORDS[m.mode].title;
    const message = m.message || WORDS[m.mode].message;
    const { name } = await siteSettings();
    const doc = parseDocument(await template());
    const slot = findOne((n) => !!n.attribs && Object.hasOwn(n.attribs, SLOT), doc.children);
    const inner =
      (name ? `<p class="cms-site-name">${escapeHtml(name)}</p>` : '') + `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`;
    if (slot) {
      slot.children = [];
      for (const c of [...parseDocument(inner).children]) appendChild(slot, c);
    }
    const head = findOne((n) => n.name === 'title', doc.children);
    const full = name ? `${title} · ${name}` : title;
    if (head) head.children = [...parseDocument(escapeHtml(full)).children];
    for (const meta of findAll((n) => n.name === 'meta' && n.attribs.name === 'robots', doc.children)) meta.attribs.content = 'noindex';
    return render(doc, { encodeEntities: 'utf8' });
  }

  /** Drops this process's copy, after a backup was restored. */
  const forgetSettings = () => (cache = { at: 0, value: {} });
  records.onForget(/^settings\/site\.json$/, forgetSettings);

  return { siteSettings, brand, siteFile, cleanSettings, forgetSettings, maintenanceResponse };
}
