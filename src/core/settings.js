/*
 * Site settings: what admins change on the dashboard's Settings screen, over what the code sets. The site's name, the
 * sign-in message, the dashboard's colour and logo, the favicon, robots.txt, whether search engines may list the
 * site, and custom CSS (cleaned: it changes how the site looks, it cannot run code; code snippets are in code.js). Everything about security, storage and sign-in stays in code (contentment.config.js), where it is reviewed
 * and versioned: the screen only shows it.
 */
import * as s from '../security.js';
import { HttpError, json, readJson } from './shared.js';

const KEY = 'settings/site.json';
const FRESH_MS = 2000; // how long this process trusts its copy (other servers' changes show within this)
const ROBOTS_MAX = 5000;

export function setupSettings(ctx) {
  const { route, records, base, branding, seo, publicAge } = ctx;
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

  /** Drops this process's copy, after a backup was restored. */
  const forgetSettings = () => (cache = { at: 0, value: {} });
  records.onForget(/^settings\/site\.json$/, forgetSettings);

  return { siteSettings, brand, siteFile, cleanSettings, forgetSettings };
}
