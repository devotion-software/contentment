// The dashboard's small building blocks: the error notice, guard (runs an action and shows its error), icons,
// toasts, headings, rows, lists, badges and how long ago something happened.
import { el } from '../shared/ui.js';

export const app = document.getElementById('app');
export const notice = el('p', { className: 'error', role: 'alert' });
export const guard = (fn) => async (event) => {
  event?.preventDefault?.();
  notice.textContent = '';
  try {
    await fn();
  } catch (e) {
    notice.textContent = e.message;
    if (notice.isConnected && notice.getBoundingClientRect().top < 0) notice.scrollIntoView({ block: 'nearest' });
  }
};
export const input = (props) => el('input', props);
export const roleSelect = (value) => {
  const s = el('select');
  s.append(...['editor', 'publisher', 'admin'].map((r) => el('option', { value: r, textContent: r })));
  s.value = value;
  return s;
};

// ---- Small pieces of the page ---------------------------------------------------------------------
export const ICONS = {
  pages: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6',
  text: 'M4 6h16M4 12h16M4 18h10',
  list: 'M4 6h16M4 12h16M4 18h10',
  media: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM21 16l-5-5-9 9M9 8.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3',
  seo: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  review: 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9',
  redirects: 'M5 12h14M13 6l6 6-6 6',
  bin: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
  people:
    'M9 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM2.5 20c0-3.5 3-5.5 6.5-5.5s6.5 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c2 .7 3.5 2.4 3.5 5.2',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  backup: 'M12 3v12M7 10l5 5 5-5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
  account: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c0-4 4-6 8-6s8 2 8 6',
  settings: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
  home: 'M4 11l8-7 8 7M6 9.5V20h4.5v-5h3v5H18V9.5',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  check: 'M5 12l5 5L20 7',
  tree: 'M4 5h6M9 12h6M9 19h6M4 5v14M4 12h5M4 19h5',
  graph:
    'M6 4.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM18 5.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM12 16.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM7 7l4.4 9.6M17.4 8.4L12.8 16.6M7.5 6.1l9 .8',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  ext: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  chev: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  // Collection icons (the `icon` option).
  collection: 'M7 4h10M5 8h14M5 12h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z',
  article: 'M5 4h11l3 3v13H5zM8 9h8M8 13h8M8 17h5',
  calendar: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 10h16M8 3v4M16 3v4',
  heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  paw: 'M12 13c-3 0-5 3-5 5 0 1.5 1.5 2 3 1.5s2.5-.5 4 0 3 0 3-1.5c0-2-2-5-5-5zM6 8.5a1.5 2 0 1 0 0 4 1.5 2 0 0 0 0-4zM18 8.5a1.5 2 0 1 0 0 4 1.5 2 0 0 0 0-4zM9.5 4a1.5 2 0 1 0 0 4 1.5 2 0 0 0 0-4zM14.5 4a1.5 2 0 1 0 0 4 1.5 2 0 0 0 0-4z',
  tag: 'M3 12V4h8l9 9-8 8zM7.5 7.5h.01',
  box: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c0-4 4-6 8-6s8 2 8 6',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  image: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM21 16l-5-5-9 9',
  megaphone: 'M3 10v4h4l8 5V5L7 10zM18 9a4 4 0 0 1 0 6M7 14l1 6h3l-1-5',
  map: 'M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11zM12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  book: 'M4 5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2zM4 20a2 2 0 0 0 2 2h13v-4',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16',
  forms: 'M9 3h6v3H9zM7 4.5H5V21h14V4.5h-2M8 11h1M11 11h5M8 15h1M11 15h5M8 19h1M11 19h3',
};
export const icon = (name, size = 18) => {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': name === 'more' ? 3 : 1.8,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }))
    svg.setAttribute(k, v);
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
};

/** A short confirmation in the corner that goes away by itself. */
export const toasts = el('div', { className: 'toasts', role: 'status' });
toasts.setAttribute('aria-live', 'polite');
export const toast = (text) => {
  if (!toasts.isConnected) document.body.append(toasts);
  const t = el('div', { className: 'toast' }, icon('check'), el('span', { textContent: text }));
  toasts.append(t);
  setTimeout(() => t.remove(), 4000);
};

/** The heading of a screen: title, a line under it, and buttons on the right. */
export const head = (title, intro, ...buttons) =>
  el(
    'div',
    { className: 'head' },
    el('div', {}, el('h1', { textContent: title }), intro ? el('p', { textContent: intro }) : null),
    buttons.some(Boolean) ? el('div', { className: 'actions' }, ...buttons) : null,
  );

/** One row in a .list panel. */
export const row = ({ title, badges = [], meta = [], text, lead, actions = [] }) =>
  el(
    'div',
    { className: 'item' },
    lead ?? null,
    el(
      'div',
      { className: 'main' },
      el(
        'div',
        { className: 'title' },
        typeof title === 'string' ? el('span', { className: 'clamp', textContent: title, title: title.length > 80 ? title : '' }) : title,
        ...badges.filter(Boolean),
      ),
      text ? el('div', { className: 'text', textContent: text }) : null,
      meta.length
        ? el(
            'div',
            { className: 'meta' },
            ...meta.filter(Boolean).map((m) => (typeof m === 'string' ? el('span', { textContent: m, title: m }) : m)),
          )
        : null,
    ),
    actions.some(Boolean) ? el('div', { className: 'actions' }, ...actions.filter(Boolean)) : null,
  );
export const listOf = (rows, empty) =>
  rows.length ? el('div', { className: 'list' }, ...rows) : el('div', { className: 'list empty', textContent: empty });
export const badge = (text, kind = '') => el('span', { className: `badge ${kind}`.trim(), textContent: text });

/** A "More" button with a small menu. Entries are buttons, or null, or 'line' for a divider. */
export function more(label, entries) {
  const items = entries.filter(Boolean);
  if (!items.length) return null;
  const menu = el('div', { className: 'menu', hidden: true });
  const toggle = el(
    'button',
    { type: 'button', className: 'icon', ariaLabel: label, title: label, ariaExpanded: 'false' },
    icon('more', 16),
  );
  toggle.setAttribute('aria-haspopup', 'true');
  const close = () => {
    menu.hidden = true;
    toggle.ariaExpanded = 'false';
    removeEventListener('click', outside, true);
    removeEventListener('keydown', escape, true);
  };
  const outside = (e) => {
    if (!wrap.contains(e.target)) close();
  };
  const escape = (e) => {
    if (e.key === 'Escape') {
      close();
      toggle.focus();
    }
  };
  toggle.onclick = () => {
    if (!menu.hidden) return close();
    for (const m of document.querySelectorAll('.menu:not([hidden])')) m.hidden = true;
    menu.hidden = false;
    toggle.ariaExpanded = 'true';
    addEventListener('click', outside, true);
    addEventListener('keydown', escape, true);
    menu.querySelector('button')?.focus();
  };
  menu.append(...items.map((b) => (b === 'line' ? el('hr') : b)));
  menu.addEventListener('click', (e) => {
    if (e.target.closest('button')) close();
  });
  const wrap = el('div', { className: 'menu-wrap' }, toggle, menu);
  return wrap;
}

export const STATUS = {
  published: ['Published', 'ok'],
  changed: ['Unpublished changes', 'warn'],
  unpublished: ['Not published', 'warn'],
};
/** What an item shows you: your draft, else what is live, else a draft someone shared with you. */
export const itemValue = (item) => item.value ?? item.shared?.[0]?.value ?? {};
export const statusBadge = (doc) =>
  doc.scheduled?.length
    ? badge(`Scheduled ${new Date(doc.scheduled[0].at).toLocaleString()}`)
    : badge(...(STATUS[doc.status] ?? [doc.status, 'muted']));
export const ago = (t) => {
  const s = (Date.now() - new Date(t)) / 1000;
  if (!(s >= 0)) return new Date(t).toLocaleString();
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};
