// The signed-in dashboard: the menu, addresses for each screen, and moving between them.
import { canPublish, role, view } from './access.js';
import { ICONS, ago, app, guard, head, icon, input, itemValue, listOf, notice, row, statusBadge, toast } from './base.js';
import { collections } from './data.js';
import { reviewBadge, shareBadges } from './drafts.js';
import { titleOf } from './fields.js';
import { openForm } from './forms.js';
import { itemEditor, translationBadges } from './item-editor.js';
import { arrangeView, setUnsavedChanges, state, unsavedChanges } from './items.js';
import { logo, me, siteName } from './session.js';
import { views } from './views.js';
import { api, inTurns } from '../shared/api.js';
import { BASE } from '../shared/env.js';
import { signOutButton } from '../shared/history.js';
import { button, confirmBox, el, modal } from '../shared/ui.js';

// Collections get their own keys, so one named "media" or "users" never replaces a built-in screen.
export const NAMES = { Content: 'Text content', SEO: 'SEO', Users: 'People' };
export const labels = Object.fromEntries(Object.keys(views).map((k) => [k, NAMES[k] ?? k]));
for (const c of collections) {
  const key = `collection:${c.name}`;
  labels[key] = Object.values(labels).includes(c.label) ? `${c.label} (collection)` : c.label;
  views[key] = async () => {
    const at = (state[c.name] ??= { search: '', offset: 0, arrange: false });
    at.selected ??= new Map();
    // Someone limited to chosen items of this collection cannot add new ones.
    const canAdd = role === 'admin' || !me.user.scope?.items?.[c.name]?.ids;
    // Nested collections switch between the list and the arrangement (what sits inside what).
    const switcher = c.nested
      ? el(
          'div',
          { className: 'seg', role: 'group', ariaLabel: 'View' },
          ...[
            [false, 'List', 'collection'],
            [true, 'Arrange', 'tree'],
          ].map(([mode, text, ic]) => {
            const b = el('button', { type: 'button' }, icon(ic, 16), text);
            b.setAttribute('aria-pressed', String(at.arrange === mode));
            b.onclick = guard(async () => {
              at.arrange = mode;
              await open(key);
            });
            return b;
          }),
        )
      : null;
    if (c.nested && at.arrange)
      return [
        head(
          labels[key],
          null,
          canAdd
            ? button(
                'New',
                guard(() => openItem(c, null)),
                'primary',
              )
            : null,
        ),
        el('div', { className: 'toolbar' }, switcher),
        await arrangeView(c),
      ];
    const { items, total } = await api(`/collections/${c.name}/items?search=${encodeURIComponent(at.search)}&offset=${at.offset}`);
    const edit = (id) => guard(() => openItem(c, id));
    const search = input({ type: 'search', placeholder: 'Search, then press Enter', value: at.search, ariaLabel: `Search ${c.label}` });
    search.onchange = guard(async () => {
      Object.assign(at, { search: search.value, offset: 0 });
      await open(`collection:${c.name}`);
    });
    const page = (label, offset) =>
      button(
        label,
        guard(async () => {
          at.offset = offset;
          await open(`collection:${c.name}`);
        }),
      );
    // Several items at once: ticked items keep their place while paging, and each action runs item by item, so one
    // that cannot be changed (no draft of yours, changed meanwhile) does not stop the rest.
    const selBar = el('div', { className: 'sel-bar', role: 'region', ariaLabel: 'Selected items' });
    /** A message with a list of lines under it, and an OK button. */
    const tell = (title, lines) =>
      modal(title, (done) => [
        el('ul', {}, ...lines.map((l) => el('li', { textContent: l }))),
        el(
          'div',
          { className: 'row' },
          button('OK', () => done(true), 'primary'),
        ),
      ]);
    const bulk = (label, verb, run) =>
      button(
        label,
        guard(async () => {
          const picked = [...at.selected.values()];
          if (verb === 'deleted') {
            const ask = me.bin
              ? `Delete ${picked.length} ${picked.length === 1 ? 'item' : 'items'}? They go to the bin for ${me.bin} days.`
              : `Delete ${picked.length} ${picked.length === 1 ? 'item' : 'items'}? This cannot be undone.`;
            if (!(await confirmBox(ask, 'Delete'))) return;
          }
          const failed = [];
          for (const r of await inTurns(picked, run)) {
            if (r.ok) at.selected.delete(r.item.id);
            else failed.push(`${titleOf(c, itemValue(r.item))}: ${r.error.message}`);
          }
          await open(key);
          const done = picked.length - failed.length;
          if (failed.length) await tell(`${done} done. These were left as they were:`, failed);
          else toast(`${verb[0].toUpperCase()}${verb.slice(1)}: ${done} ${done === 1 ? 'item' : 'items'}.`);
        }),
        verb === 'deleted' ? 'danger' : undefined,
      );
    const at_ = (item) => `/collections/${c.name}/items/${item.id}`;
    const drawSel = () => {
      const n = at.selected.size;
      selBar.hidden = !n;
      if (!n) return selBar.replaceChildren();
      const parts = [
        el('strong', { textContent: `${n} selected` }),
        canPublish ? bulk('Publish', 'published', (it) => api(`${at_(it)}/publish`, { method: 'POST', body: { rev: it.rev } })) : null,
        canPublish
          ? bulk('Unpublish', 'unpublished', (it) => api(`${at_(it)}/unpublish`, { method: 'POST', body: { rev: it.rev } }))
          : null,
        canPublish
          ? null
          : bulk('Ask for review', 'sent for review', (it) => api(`${at_(it)}/review`, { method: 'POST', body: { rev: it.rev } })),
        bulk('Delete', 'deleted', (it) => api(at_(it), { method: 'DELETE', body: { rev: it.rev } })),
        button('Clear', () => {
          at.selected.clear();
          for (const b of document.querySelectorAll('.item-pick')) b.checked = false;
          drawSel();
        }),
      ];
      selBar.replaceChildren(...parts.filter(Boolean));
    };
    drawSel();
    const pick = (item) => {
      const box = el('input', {
        type: 'checkbox',
        className: 'item-pick',
        checked: at.selected.has(item.id),
        ariaLabel: `Select ${titleOf(c, itemValue(item))}`,
      });
      box.onchange = () => {
        if (box.checked) at.selected.set(item.id, item);
        else at.selected.delete(item.id);
        drawSel();
      };
      return el('label', { className: 'pick' }, box);
    };
    // A spreadsheet of the items, and new items from one.
    const exportCsv = el('a', {
      className: 'button',
      href: `${BASE}/api/collections/${c.name}/export.csv`,
      download: `${c.name}.csv`,
      textContent: 'Export CSV',
    });
    const csvFile = input({ type: 'file', accept: '.csv,text/csv', hidden: true });
    csvFile.onchange = guard(async () => {
      const f = csvFile.files[0];
      csvFile.value = '';
      if (!f) return;
      const text = await f.text();
      const path = `/collections/${c.name}/import`;
      const check = await api(`${path}?dryRun=1`, { method: 'POST', body: text, raw: true, busy: 'Checking…' });
      const lines = [
        ...check.errors.map((e) => `Row ${e.row}: ${e.error}`),
        ...(check.skipped.length ? [`${check.skipped.length} already here (same slug), so left out.`] : []),
        ...(check.unknown?.length ? [`Columns that are not fields, left out: ${check.unknown.join(', ')}`] : []),
      ];
      if (check.errors.length) return tell('Nothing was imported. Fix these rows and try again:', lines);
      if (!check.added) return tell('There is nothing new to add.', lines);
      const ask = `Add ${check.added} ${check.added === 1 ? 'item' : 'items'} as drafts of yours?`;
      const go = await modal(ask, (done) => [
        el('ul', {}, ...lines.map((l) => el('li', { textContent: l }))),
        el(
          'div',
          { className: 'row' },
          button('Cancel', () => done(null)),
          button('Import', () => done(true), 'primary'),
        ),
      ]);
      if (!go) return;
      const got = await api(path, { method: 'POST', body: text, raw: true, busy: 'Importing…' });
      at.offset = 0;
      await open(key);
      toast(`Imported ${got.added} ${got.added === 1 ? 'item' : 'items'} as drafts.`);
    });
    const importCsv = canAdd ? button('Import CSV…', () => csvFile.click()) : null;
    return [
      head(
        labels[key],
        total ? `${total} ${total === 1 ? 'item' : 'items'}` : null,
        exportCsv,
        importCsv,
        csvFile,
        canAdd ? button('New', edit(null), 'primary') : null,
      ),
      el('div', { className: 'toolbar' }, switcher, search),
      selBar,
      listOf(
        items.map((item) =>
          row({
            lead: pick(item),
            title: titleOf(c, itemValue(item)),
            badges: [statusBadge(item), reviewBadge(item), ...shareBadges(item), ...translationBadges(item)],
            meta: [item.slug, item.updatedAt ? `Changed ${ago(item.updatedAt)}` : null],
            actions: [button('Edit', edit(item.id))],
          }),
        ),
        at.search ? 'Nothing matches.' : 'Nothing here yet. Choose New to add the first one.',
      ),
      total > items.length
        ? el(
            'div',
            { className: 'pager' },
            el('span', { textContent: `${at.offset + 1}–${at.offset + items.length} of ${total}` }),
            el(
              'div',
              { className: 'actions' },
              at.offset > 0 ? page('Previous', Math.max(0, at.offset - 25)) : null,
              at.offset + items.length < total ? page('Next', at.offset + 25) : null,
            ),
          )
        : null,
    ].filter(Boolean);
  };
}

export const allowed = (t) =>
  me.external
    ? !['Users', 'Account'].includes(t) && (t !== 'Code' || role === 'admin') && (t !== 'Comments' || (canPublish && !!me.comments))
    : (!['Users', 'Activity', 'Backup', 'Settings', 'Code'].includes(t) || role === 'admin') &&
      (t !== 'Redirects' || canPublish) &&
      (t !== 'Review' || canPublish) &&
      (t !== 'Comments' || (canPublish && !!me.comments)) &&
      (t !== 'Bin' || !!me.bin);
export const GROUPS = [
  ['', ['Home']],
  // Pages made in the dashboard are managed on the Pages screen, not as a collection of their own.
  [
    'Content',
    ['Pages', 'Content', 'Blocks', ...collections.filter((c) => !c.served).map((c) => `collection:${c.name}`), 'Forms', 'Media', 'SEO'],
  ],
  ['Publishing', ['Review', 'Comments', 'Redirects', 'Bin']],
  ['Site', ['Users', 'Activity', 'Backup', 'Settings', 'Code']],
];
export const ICON_OF = {
  Home: 'home',
  Pages: 'pages',
  Content: 'text',
  Blocks: 'box',
  Comments: 'review',
  Media: 'media',
  SEO: 'seo',
  Review: 'review',
  Redirects: 'redirects',
  Bin: 'bin',
  Users: 'people',
  Activity: 'activity',
  Backup: 'backup',
  Settings: 'settings',
  Code: 'code',
  Forms: 'forms',
  Account: 'account',
};
export const tabs = new Map();
// Collections: their own icon (the `icon` option), so they stand apart from Text content.
export const collectionIcon = (t) => {
  const name = collections.find((c) => `collection:${c.name}` === t)?.icon;
  return ICONS[name] ? name : 'collection';
};
export const tab = (t) => {
  const b = el(
    'button',
    { type: 'button', className: 'tab' },
    icon(ICON_OF[t] ?? collectionIcon(t)),
    el('span', { className: 'label', textContent: labels[t] }),
    el('span', { className: 'count' }),
  );
  b.onclick = guard(() => open(t));
  tabs.set(t, b);
  return b;
};
export const accountButton = () => {
  const b = button(
    'Account',
    guard(() => open('Account')),
  );
  tabs.set('Account', b);
  return b;
};
export function setCount(t, n) {
  const c = tabs.get(t)?.querySelector('.count');
  if (c) c.textContent = n ? String(n) : '';
}
export const side = el(
  'nav',
  { className: 'side', ariaLabel: 'Dashboard' },
  el('div', { className: 'brand' }, logo(), el('div', {}, el('strong', { textContent: siteName }))),
  el(
    'div',
    { className: 'groups' },
    ...GROUPS.map(([title, names]) => names.filter(allowed)).map((names, i) =>
      names.length
        ? el(
            'div',
            { className: 'group' },
            GROUPS[i][0] ? el('div', { className: 'group-title', textContent: GROUPS[i][0] }) : null,
            ...names.map(tab),
          )
        : null,
    ),
  ),
  el(
    'div',
    { className: 'me' },
    el(
      'div',
      { className: 'who' },
      el('div', { className: 'avatar', textContent: me.user.email.charAt(0), ariaHidden: 'true' }),
      el('div', {}, el('strong', { textContent: me.user.email, title: me.user.email }), el('span', { textContent: role })),
    ),
    el(
      'div',
      { className: 'actions' },
      allowed('Account') ? accountButton() : null,
      el('a', { className: 'button', href: '/', textContent: 'View site ↗' }),
      signOutButton(me, guard) ?? '',
    ),
  ),
);

// Each screen has its own address under the dashboard's (/cms/admin/pages, /media, /news, /news/<id>), so the
// browser's back and forward buttons move between screens and addresses can be shared. Built-in screens give way to
// a collection of the same name, which keeps its plain name (the screen gets a leading _). Older #pages style
// addresses still work and are turned into these.
export const SLUGS = {
  Home: 'home',
  Pages: 'pages',
  Content: 'text',
  Blocks: 'blocks',
  Comments: 'comments',
  SEO: 'seo',
  Media: 'media',
  Review: 'review',
  Redirects: 'redirects',
  Bin: 'bin',
  Users: 'people',
  Activity: 'activity',
  Backup: 'backup',
  Settings: 'settings',
  Code: 'code',
  Forms: 'forms',
  Account: 'account',
};
export const taken = new Set(collections.map((c) => c.name));
export const ADMIN_URL = me.admin || `${BASE}/admin`;
export const hashFor = (name, id) => {
  if (name.startsWith('collection:')) return `${ADMIN_URL}/${name.slice(11)}${id ? `/${id}` : ''}`;
  const slug = SLUGS[name] ?? name.toLowerCase();
  return `${ADMIN_URL}/${taken.has(slug) ? `_${slug}` : slug}`;
};
// What the address names: the part after the dashboard's own address ("news/123"), or an old-style #news/123.
export const screenOf = () => {
  const old = /^#(_?[a-z][a-z0-9_-]*(?:\/[\w-]+)?)$/.exec(location.hash)?.[1];
  if (old && location.pathname.replace(/\/$/, '') === ADMIN_URL) return old;
  return location.pathname.startsWith(`${ADMIN_URL}/`) ? location.pathname.slice(ADMIN_URL.length + 1).replace(/\/$/, '') : '';
};
export let shown = location.pathname;
export const remember = (path, push) => {
  shown = path;
  if (location.pathname + location.search === path && !location.hash) return;
  if (push) window.history.pushState(null, '', path);
  else window.history.replaceState(null, '', path);
};
export const leaveOk = async () => {
  if (unsavedChanges() && !(await confirmBox('You have changes that are not saved. Leave without saving them?', 'Leave'))) return false;
  setUnsavedChanges(() => false);
  return true;
};
export const mark = (name) => {
  for (const [t, b] of tabs) {
    if (t === name) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
};
/** Shows a screen. Opening the one already shown redraws it without a new history entry. */
export async function open(name, { push = true } = {}) {
  if (!(await leaveOk())) return false;
  mark(name);
  remember(hashFor(name), push);
  view.replaceChildren(...(await views[name]()));
  scrollTo(0, 0);
  return true;
}
/** Shows one collection item (id null: a new one). */
/** Opens an item's editor. start: values a new item begins with (a page's starter layout), not yet saved. */
export async function openItem(c, id, { push = true, lang = null, start = null } = {}) {
  if (!(await leaveOk())) return false;
  mark(c.served ? 'Pages' : `collection:${c.name}`);
  // A translation is the item's address with ?lang=fr.
  remember(hashFor(`collection:${c.name}`, id ?? 'new') + (lang && id ? `?lang=${encodeURIComponent(lang)}` : ''), push);
  view.replaceChildren(...(await itemEditor(c, id, lang, start && !id ? { restore: { value: start } } : {})));
  scrollTo(0, 0);
  return true;
}
/** Shows what the address names: on start-up, and after back or forward. */
export async function route({ push = false } = {}) {
  const [, name, id] = /^(_?[a-z][a-z0-9_-]*)(?:\/([\w-]+))?$/.exec(screenOf()) ?? [];
  const c = collections.find((x) => x.name === name);
  const lang = new URLSearchParams(location.search).get('lang');
  if (c) return id ? openItem(c, id === 'new' ? null : id, { push, lang }) : open(c.served ? 'Pages' : `collection:${c.name}`, { push });
  const builtIn = Object.keys(SLUGS).find((k) => name === SLUGS[k] || name === `_${SLUGS[k]}`);
  // One form: forms/<id>, or forms/new.
  if (builtIn === 'Forms' && id) return openForm(id === 'new' ? null : id, undefined, { push });
  return open(builtIn && allowed(builtIn) ? builtIn : 'Home', { push });
}
// Links to other screens change the screen without loading the dashboard again.
addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return;
  const to = new URL(a.href, location.href);
  if (to.origin !== location.origin || !to.pathname.startsWith(`${ADMIN_URL}/`) || to.hash) return;
  e.preventDefault();
  (async () => {
    const from = shown;
    window.history.pushState(null, '', to.pathname);
    let ok = false;
    try {
      ok = await route();
    } catch (err) {
      notice.textContent = err.message;
    }
    // Staying put after "Leave without saving?" was answered No: put the address back.
    if (ok === false) window.history.replaceState(null, '', from);
  })();
});
addEventListener('popstate', async () => {
  let ok = false;
  try {
    ok = await route();
  } catch (e) {
    notice.textContent = e.message;
  }
  // Staying put after "Leave without saving?" was answered No: put the address back.
  if (ok === false) window.history.pushState(null, '', shown);
});
app.className = 'shell';
app.replaceChildren(side, el('div', { className: 'content' }, el('div', { className: 'inner' }, notice, view)));
api('/forms')
  .then((l) =>
    setCount(
      'Forms',
      l.reduce((n, f) => n + (f.unseen ?? 0), 0),
    ),
  )
  .catch(() => {});
if (canPublish && allowed('Review'))
  api('/reviews')
    .then((q) => setCount('Review', q.length))
    .catch(() => {});
// Not awaited: a screen whose code loads when first opened imports this module, which must finish loading first.
guard(() => route())();
