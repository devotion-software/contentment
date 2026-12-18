// Who is signed in (/me), the site's password rules and ways in, and its branding.
import { app } from './base.js';
import { api, setCsrf } from '../shared/api.js';
import { startAutosave } from '../shared/autosave.js';
import { el } from '../shared/ui.js';

// ---- Before signing in ----------------------------------------------------------------------------
export const me = await api('/me');
// The site's password rules (the passwords option), for the boxes where a new password is chosen.
export const pwMin = me.password?.minLength ?? 12;
export const pwHint = me.password?.hint ?? '12+ characters';
// The ways in this site offers (the signIn option).
export const methods = new Set(me.methods ?? ['password']);

setCsrf(me.csrf);
// Typing kept in this browser belongs to the person signed in; anyone else's is dropped.
if (me.user) startAutosave(me.user.email);
// branding: the site's own name, logo, accent colour and sign-in message, when the site sets them.
export const brand = me.brand ?? {};
export const siteName = brand.name || location.host;
// The accent colour: the person's own (Account), else the site's (branding.color), else the default.
// People signed in through the site's own login have no record here, so theirs stays in this browser.
export const ACCENT_KEY = 'contentment-accent';
export const ownAccent = () => me.accent || (me.external ? localStorage.getItem(ACCENT_KEY) : null) || null;
export const applyAccent = (color) => {
  const root = document.documentElement.style;
  if (!color) {
    for (const p of ['--accent', '--accent-ink', '--accent-soft']) root.removeProperty(p);
    return;
  }
  root.setProperty('--accent', color);
  root.setProperty('--accent-ink', `color-mix(in srgb, ${color} 78%, black)`);
  root.setProperty('--accent-soft', `color-mix(in srgb, ${color} 10%, white)`);
};
applyAccent(ownAccent() || brand.color);
export const logo = (title = siteName) =>
  brand.logo
    ? el('img', { className: 'logo picture', src: brand.logo, alt: title })
    : el('div', { className: 'logo', textContent: title.trim().charAt(0).toUpperCase() || 'C', ariaHidden: 'true' });
export const gate = (title, intro, ...kids) => {
  app.className = 'gate';
  app.replaceChildren(
    el(
      'div',
      { className: 'inner' },
      el('div', { className: 'intro' }, logo(), el('h1', { textContent: title }), intro ? el('p', { textContent: intro }) : null),
      ...kids,
    ),
  );
};
