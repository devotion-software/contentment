// Facts every part of the page editor and the dashboard needs: where the CMS lives, the preview link, the page's
// language, and how dates and pictures are shown.
import { LANGUAGES, WIDTHS } from '../config.js';

// Where the CMS lives: this file is <base>/client/shared/env.js.
export const BASE = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');

export const isAdmin = document.documentElement.hasAttribute('data-cms-admin');
// A preview link (?cms-preview=TOKEN) shows unpublished drafts to whoever holds it.
// It is taken out of the address bar at once (so it is not shared, bookmarked or sent on as a referrer) and kept
// for this tab and this page only, so reloading still shows the drafts.
export const PREVIEW = (() => {
  const params = new URLSearchParams(location.search);
  const from = params.get('cms-preview');
  params.delete('cms-preview');
  const page = location.pathname + (params.size ? `?${params}` : '');
  const KEY = 'contentment-preview';
  try {
    if (from) {
      sessionStorage.setItem(KEY, JSON.stringify({ token: from, page }));
      window.history.replaceState(window.history.state, '', page + location.hash);
    }
    const kept = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return kept?.page === page ? String(kept.token).replace(/[^\w-]/g, '') : '';
  } catch {
    return (from || '').replace(/[^\w-]/g, '');
  }
})();
// Which language this page is in: a /fr/ prefix, else the page's own lang attribute (null: the default language).
export const HERE = (() => {
  if (!LANGUAGES) return { lang: null, path: location.pathname };
  const prefix = LANGUAGES.all.find(
    (l) => l !== LANGUAGES.default && (location.pathname === `/${l}` || location.pathname.startsWith(`/${l}/`)),
  );
  if (prefix) return { lang: prefix, path: location.pathname.slice(prefix.length + 1) || '/' };
  const own = (document.documentElement.lang || '').toLowerCase().split('-')[0];
  return { lang: LANGUAGES.all.includes(own) && own !== LANGUAGES.default ? own : null, path: location.pathname };
})();
/** On a page in another language, a link to one of the site's own addresses stays in that language (as the server does). */
export const inLanguage = (href) => {
  const prefix = HERE.lang ? `/${HERE.lang}` : '';
  if (!prefix || !/^\/(?!\/)/.test(href) || href === prefix || href.startsWith(`${prefix}/`)) return href;
  return href === '/' ? prefix : prefix + href;
};
/** Same as the server: a plain YYYY-MM-DD is that calendar day anywhere; an unreadable value is shown as stored. */
export function showDate(v) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(v));
  const d = new Date(day ? `${v}T12:00Z` : v);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { timeZone: day ? 'UTC' : undefined }) : String(v);
}

/**
 * A small copy of one of our own uploads for a thumbnail (the smallest size the server makes), or the file itself
 * when there is none or the picture is no wider than that already.
 */
export function thumbnail(m) {
  const w = WIDTHS.length ? Math.min(...WIDTHS) : 0;
  const ours = w && /\/media\/[\w-]+\.(png|jpg|webp)$/.test(m.url) && (!m.width || m.width > w);
  return ours ? `${m.url}?w=${w}` : m.url;
}

/** Smaller copies for our own uploads, if the server can make them. */
export function picture(img, value) {
  if (!value.src) return;
  const ours = WIDTHS.length && /\/media\/[\w-]+\.(png|jpg|webp)$/.test(value.src);
  img.src = value.src;
  // The focal point stays in view when the page crops the picture to fit (object-fit: cover).
  const f = value.focus;
  const ok = (n) => typeof n === 'number' && n >= 0 && n <= 100;
  img.style.objectPosition = f && ok(f.x) && ok(f.y) ? `${f.x}% ${f.y}%` : '';
  if (ours) {
    img.srcset = WIDTHS.map((w) => `${value.src}?w=${w} ${w}w`).join(', ');
    img.sizes ||= '100vw';
  } else img.removeAttribute('srcset');
}
// A phone or tablet preview: this page in a frame of that width, opened by the editing bar of this same site.
export const framed = (() => {
  try {
    return window.parent !== window && window.name.startsWith('contentment-frame') && window.parent.location.origin === location.origin;
  } catch {
    return false; // a frame on another site: never the editor's preview
  }
})();
// Leaving the page (the dashboard, signing out) from a preview frame's bar leaves the whole page, not just the frame.
export const topWindow = () => (framed ? window.parent : window);
