import { dev } from '$app/env';
import { createCMS } from 'contentment';
import config from '../../../contentment.config.js';

/**
 * One Contentment instance for the whole server. Kept on globalThis so Vite's hot reloads in development do not
 * create a second one (restart `npm run dev` after changing contentment.config.js).
 */
export const cms = (globalThis.__contentment ??= createCMS({
  ...config,
  // The public address (adapter-node reads ORIGIN too). Leave it unset in development.
  origin: process.env.ORIGIN || undefined,
  // Secure cookies need https. Only `vite dev` on http://localhost turns them off.
  secureCookies: !dev,
}));

/** SEO tags for the <head>: settings editors made in the dashboard win over the fallback given here. */
export const headFor = (url, fallback) => cms.headTags(url.pathname, fallback);

/**
 * Collection items, with drafts when the address carries a valid preview link from the dashboard
 * (`?cms-preview=...`). Preview links are secrets: never log them.
 */
export async function draftMode(url) {
  const token = url.searchParams.get('cms-preview');
  return { draft: !!token && (await cms.previewOk(token)) };
}
