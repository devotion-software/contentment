// The Pages screen's lists: pages made in the dashboard, the site's own pages, and the page tree.
import { canPublish, view } from './access.js';
import { openItem } from './app.js';
import { badge, guard, icon, itemValue, statusBadge, toast } from './base.js';
import { collections } from './data.js';
import { editValue } from './entries.js';
import { titleOf } from './fields.js';
import { translationBadges } from './item-editor.js';
import { archive, removeItem } from './items.js';
import { TYPES, pagesUi, pagesView } from './pages.js';
import { api } from '../shared/api.js';
import { preview } from '../shared/history.js';
import { button, el, modal } from '../shared/ui.js';

/**
 * Draws the Pages screen again: after a page was archived or deleted (read again), or with change, a change to
 * what the screen last read that the server has just confirmed (nothing is read again).
 */
export const redrawPages = async (change) => view.replaceChildren(...(await pagesView(false, change)));

/** Every item of a collection, up to 1000: the first 200, then the rest at once. */
export async function allItems(c) {
  const at = (offset) => api(`/collections/${c.name}/items?limit=200&offset=${offset}`);
  const first = await at(0);
  const rest = [];
  for (let offset = 200; offset < Math.min(first.total, 1000); offset += 200) rest.push(at(offset));
  return [...first.items, ...(await Promise.all(rest)).flatMap((r) => r.items)];
}

/** The pages made in the dashboard, with their status and buttons to edit, view, archive or delete each. */
export function madePages(made, c, again) {
  const row = (item) => {
    const live = item.status !== 'unpublished';
    return el(
      'li',
      {},
      el(
        'span',
        { className: 'grow' },
        el('strong', { textContent: titleOf(c, itemValue(item)) }),
        ' ',
        el('code', { className: 'muted', textContent: itemValue(item).path || '(no address)' }),
        ' ',
        live ? statusBadge(item) : badge('Not on the site', 'muted'),
        ...translationBadges(item).flatMap((b) => [' ', b]),
      ),
      button(
        'Edit',
        guard(() => openItem(c, item.id)),
      ),
      live && itemValue(item).path
        ? el('a', { className: 'button', href: itemValue(item).path, target: '_blank', rel: 'noopener' }, 'View ', icon('ext', 14))
        : null,
      canPublish && (live || item.scheduled.length)
        ? button(
            'Archive',
            guard(async () => (await archive(c, item)) && again()),
          )
        : null,
      button(
        'Delete',
        guard(async () => (await removeItem(c, item)) && again()),
        'danger',
      ),
    );
  };
  return el(
    'section',
    { className: 'card made-pages' },
    el('h2', { textContent: 'Pages made here' }),
    el('p', {
      className: 'muted',
      textContent:
        'Each one appears on the site at its own address once published. Archived pages are kept here but not shown on the site.',
    }),
    el('ul', { className: 'plain' }, ...made.sort((a, b) => (itemValue(a).path ?? '').localeCompare(itemValue(b).path ?? '')).map(row)),
  );
}

/** Pages from a scan, with their place in the tree, their links both ways and what waits to be published. */
export function sitePages(scan, entries) {
  const pages = scan.pages.filter((p) => p.status === 200 && !p.movedTo).sort((a, b) => a.path.localeCompare(b.path));
  const byPath = new Map(pages.map((p) => [p.path, { ...p }]));
  const from = new Map();
  for (const p of pages) for (const l of p.links) if (byPath.has(l)) from.set(l, [...(from.get(l) ?? []), p.path]);
  const shared = commonSuffix(pages.map((p) => p.title));
  const parentPath = (path) => {
    let p = path.includes('?') ? path.split('?')[0] : path.replace(/\/[^/]*$/, '') || '/';
    while (p !== '/' && !byPath.has(p)) p = p.replace(/\/[^/]*$/, '') || '/';
    // Top-level pages (/about) sit beside Home rather than under it; only /?x=1 style pages belong to Home.
    if (p === '/' && !path.startsWith('/?')) return null;
    return path === '/' || !byPath.has(p) || p === path ? null : p;
  };
  for (const p of byPath.values()) {
    const keys = [...new Set(p.parts.filter((x) => x.kind === 'area').map((x) => x.key))];
    p.name = p.path === '/' ? 'Home' : (shared && p.title.endsWith(shared) ? p.title.slice(0, -shared.length) : p.title).trim() || p.path;
    p.keys = keys;
    p.waiting = keys.filter((k) => entries.get(k)?.mine).length; // your own drafts on this page
    p.from = from.get(p.path) ?? [];
    p.to = p.links.filter((l) => byPath.has(l));
    p.orphan = p.path !== '/' && !p.from.length;
    p.parent = parentPath(p.path);
    p.children = [];
    p.lists = [...new Set(p.parts.filter((x) => x.kind === 'list' || x.kind === 'item').map((x) => x.name))];
    p.itemOf = p.parts.find((x) => x.kind === 'item')?.name ?? null;
  }
  for (const p of byPath.values()) if (p.parent) byPath.get(p.parent).children.push(p);
  // Areas on most pages (a header or footer) are shown once, folded, in each page's layout.
  const onPages = new Map();
  for (const p of byPath.values()) for (const k of p.keys) onPages.set(k, (onPages.get(k) ?? 0) + 1);
  const everywhere = new Set([...onPages].filter(([, n]) => n >= Math.max(3, byPath.size * 0.6)).map(([k]) => k));
  // Four or more pages under one address with no pages of their own are usually one per collection item: grouped.
  for (const p of byPath.values()) {
    const leaves = p.children.filter((c) => !c.children.length);
    p.group = leaves.length >= 4 ? leaves : [];
    for (const c of p.group) c.grouped = true;
  }
  const broken = scan.pages
    .filter((p) => p.status !== 200 && !p.movedTo)
    .map((b) => ({ ...b, from: from.get(b.path) ?? scan.pages.filter((p) => p.links?.includes(b.path)).map((p) => p.path) }));
  return { pages: [...byPath.values()], byPath, roots: [...byPath.values()].filter((p) => !p.parent), broken, entries, everywhere };
}
/** " | Hollowmere Animal Rescue": the end most page titles share, left out of their names. */
export function commonSuffix(titles) {
  const ends = new Map();
  for (const t of titles)
    for (const m of (t ?? '').matchAll(/\s[|–—·-]\s/g)) {
      const end = t.slice(m.index);
      ends.set(end, (ends.get(end) ?? 0) + 1);
    }
  // The most shared ending; between equally shared ones, the longest.
  const [best, n] = [...ends].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0] ?? [];
  return n >= 2 ? best : '';
}
export const collectionLabel = (name) => collections.find((c) => c.name === name)?.label ?? name;

export function matches(p) {
  const q = pagesUi.search.trim().toLowerCase();
  if (q && !`${p.name} ${p.path}`.toLowerCase().includes(q)) return false;
  if (pagesUi.filter === 'draft') return p.waiting > 0;
  if (pagesUi.filter === 'orphan') return p.orphan;
  return true;
}
export const pageBadges = (p) => [
  p.hidden ? badge('Hidden from visitors', 'warn') : null,
  p.waiting ? badge(`${p.waiting} not published`, 'warn') : null,
  p.orphan ? badge('Nothing links here', 'muted') : null,
  ...p.lists.filter((n) => !p.itemOf || n !== p.itemOf).map((n) => badge(`Lists ${collectionLabel(n)}`, 'info')),
];
// Every page can be edited on the page itself; the panel beside the tree also offers editing here.
export const editLinkFor = (p) =>
  el(
    'a',
    { className: 'button icon', href: `${p.path}#cms-edit`, ariaLabel: `Edit ${p.name} on the page`, title: 'Edit on page' },
    icon('edit', 16),
  );

/** Formatted text read from a page, reduced to plain formatting before it is shown in an editor. */
export function cleanHtml(raw) {
  const KEEP = new Set(['P', 'H2', 'H3', 'H4', 'STRONG', 'B', 'EM', 'I', 'U', 'A', 'UL', 'OL', 'LI', 'BR', 'BLOCKQUOTE']);
  const out = document.createElement('div');
  const copy = (from, to) => {
    for (const n of from.childNodes) {
      if (n.nodeType === 3) to.append(n.textContent);
      else if (n.nodeType === 1) {
        if (!KEEP.has(n.tagName)) {
          if (!['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT'].includes(n.tagName)) copy(n, to);
          continue;
        }
        const c = document.createElement(n.tagName.toLowerCase());
        const href = n.tagName === 'A' ? n.getAttribute('href') : null;
        if (href && /^(https?:|mailto:|\/(?!\/)|#)/i.test(href)) c.setAttribute('href', href);
        copy(n, c);
        to.append(c);
      }
    }
  };
  copy(new DOMParser().parseFromString(String(raw ?? ''), 'text/html').body, out);
  return out.innerHTML;
}

/** Edits each area of one of the site's own pages here, as a list, rather than on the page. */
export async function editPageHere(site, p) {
  const parts = [...new Map(p.parts.filter((x) => x.kind === 'area').map((x) => [x.key, x])).values()];
  let changed = false;
  await modal(`Edit ${p.name}`, (done) => {
    // The dialog is drawn outside the dashboard's stylesheet, so its rows carry their own styles.
    const list = el('div', {
      style: 'display:flex;flex-direction:column;gap:6px;max-height:60vh;overflow:auto;margin:8px 0 12px;min-width:min(560px,80vw)',
    });
    const draw = () =>
      list.replaceChildren(
        ...parts.map((part) => {
          const e = site.entries.get(part.key);
          const type = e?.type ?? part.type;
          const value = e && e.value !== null ? e.value : type === 'rich' ? cleanHtml(part.fallback) : part.fallback;
          const shown = type === 'image' ? `Picture: ${value?.alt || 'no description'}` : preview(type, value) || part.text || '(empty)';
          const action =
            value === null || value === undefined
              ? el('a', { className: 'button', href: `${p.path}#cms-edit` }, 'Edit on page')
              : button(
                  'Edit',
                  guard(async () => {
                    const next = await editValue({ key: part.key, type, value });
                    if (next === null || next === undefined) return;
                    const saved = await api(`/entries/${encodeURIComponent(part.key)}`, {
                      method: 'PUT',
                      body: { type, value: next, rev: e?.rev ?? 0 },
                    });
                    site.entries.set(part.key, saved);
                    changed = true;
                    toast('Draft saved.');
                    draw();
                  }),
                );
          return el(
            'div',
            { style: 'display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid #e3e6eb;border-radius:8px' },
            el(
              'span',
              { style: 'flex:1;min-width:0;display:flex;flex-direction:column;gap:2px' },
              el('strong', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500', textContent: shown }),
              el('small', {
                style: 'color:#6b7280',
                textContent: `${TYPES[type] ?? type}${site.everywhere.has(part.key) ? ' · on most pages' : ''}`,
              }),
            ),
            e?.mine ? statusBadge(e) : null,
            action,
          );
        }),
      );
    draw();
    return [
      el('p', {
        className: 'muted',
        textContent: 'Changes are saved as your drafts. Publish them on the Text content screen or on the page.',
      }),
      parts.length ? list : el('p', { className: 'muted', textContent: 'Nothing on this page can be edited.' }),
      el(
        'div',
        { className: 'row' },
        button('Done', () => done(true), 'primary'),
      ),
    ];
  });
  if (changed) await redrawPages();
}

export function pageTree(site, choose) {
  const box = el('section', { className: 'card page-tree', ariaLabel: 'Pages as a tree' });
  const filtered = pagesUi.search.trim() || pagesUi.filter !== 'all';
  const rows = [];
  const rowFor = (p, depth, { name = p.name, path = p.path, meta, toggle, group } = {}) => {
    const r = el('div', { className: 'pg-row' });
    r.style.setProperty('--depth', depth);
    if (!group && p.path === pagesUi.selected) r.setAttribute('aria-current', 'true');
    const pick = el(
      'button',
      { type: 'button', className: 'pg-name' },
      icon(group ? 'list' : 'pages', 16),
      el('strong', { textContent: name }),
      el('code', { textContent: path }),
      ...(group ? [] : pageBadges(p)),
    );
    pick.onclick = group ? () => toggle?.() : () => choose(p.path);
    r.append(
      toggle
        ? openButton(toggle, group ? pagesUi.open.has(`group:${p.path}`) : pagesUi.open.has(p.path), name)
        : el('span', { className: 'pg-spacer' }),
      pick,
      el('span', { className: 'pg-meta', textContent: meta ?? `${p.keys.length} editable · linked from ${p.from.length}` }),
      group ? el('span', { className: 'pg-spacer wide' }) : editLinkFor(p),
    );
    rows.push(r);
  };
  const openButton = (toggle, open, name) => {
    const b = el(
      'button',
      { type: 'button', className: 'pg-toggle', ariaLabel: `${open ? 'Close' : 'Open'} ${name}` },
      icon(open ? 'down' : 'chev', 16),
    );
    b.setAttribute('aria-expanded', String(open));
    b.onclick = toggle;
    return b;
  };
  const flip = (key) => () => {
    if (pagesUi.open.has(key)) pagesUi.open.delete(key);
    else pagesUi.open.add(key);
    box.replaceWith(pageTree(site, choose));
  };
  const walk = (p, depth) => {
    // Sections first, then single pages (item pages last), each in address order.
    const kids = [...p.children].sort((a, b) => Number(!!a.grouped) - Number(!!b.grouped) || a.path.localeCompare(b.path));
    rowFor(p, depth, { toggle: kids.length ? flip(p.path) : null });
    if (!kids.length || !pagesUi.open.has(p.path)) return;
    for (const c of kids) walk(c, depth + 1);
  };
  if (filtered) for (const p of site.pages.filter(matches)) rowFor(p, 0);
  else for (const r of site.roots) walk(r, 0);
  const all = (open) => () => {
    pagesUi.open = new Set(open ? site.pages.flatMap((p) => [p.path, `group:${p.path}`]) : []);
    box.replaceWith(pageTree(site, choose));
  };
  const linkButton = (label, fn) => {
    const b = el('button', { type: 'button', className: 'linklike', textContent: label });
    b.onclick = fn;
    return b;
  };
  box.append(
    el(
      'div',
      { className: 'pg-bar' },
      el('span', {
        textContent: filtered ? `${rows.length} matching ${rows.length === 1 ? 'page' : 'pages'}` : 'Nested by address.',
      }),
      filtered ? null : el('span', { className: 'actions' }, linkButton('Open all', all(true)), linkButton('Close all', all(false))),
    ),
    ...(rows.length ? rows : [el('p', { className: 'muted pad', textContent: 'No page matches.' })]),
  );
  return box;
}
