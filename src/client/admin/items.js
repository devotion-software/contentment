// Collection items: preview links, archiving, deleting, arranging nested items, and languages.
import { canPublish } from './access.js';
import { openItem } from './app.js';
import { badge, guard, input, itemValue, toast } from './base.js';
import { titleOf } from './fields.js';
import { SCAN_KEY } from './pages.js';
import { me } from './session.js';
import { api } from '../shared/api.js';
import { button, confirmBox, el, field, modal } from '../shared/ui.js';

/** Makes a link anyone can open to see drafts for a while, and shows it for copying. */
export async function previewLink(base) {
  const hours = await modal('Preview link', (done) => {
    const pick = el('select');
    pick.append(
      ...[
        [24, '1 day'],
        [72, '3 days'],
        [168, '7 days'],
      ].map(([h, t]) => el('option', { value: h, textContent: t })),
    );
    return [
      el('p', { textContent: 'Anyone with the link can see your unpublished changes until it expires.' }),
      field('Lasts for', pick),
      el(
        'div',
        { className: 'row' },
        button('Cancel', () => done(null)),
        button('Create link', () => done(Number(pick.value)), 'primary'),
      ),
    ];
  });
  if (!hours) return;
  const { token } = await api('/previews', { method: 'POST', body: { hours } });
  const address = new URL(base, location.origin);
  address.searchParams.set('cms-preview', token);
  await modal('Preview link', (done) => {
    const box = el('input', { value: address.href, readOnly: true });
    box.onfocus = () => box.select();
    return [
      field('Copy this link', box),
      el(
        'div',
        { className: 'row' },
        button('Close', () => done(true)),
      ),
    ];
  });
}

export const state = {}; // per collection: search text and page
// The item being edited says whether it has changes that are not saved yet.
export let unsavedChanges = () => false;
/** Says whether the screen being left has changes that are not saved (asked before leaving it). */
export const setUnsavedChanges = (fn) => {
  unsavedChanges = fn;
};
addEventListener('beforeunload', (e) => {
  if (unsavedChanges()) {
    e.preventDefault();
    e.returnValue = '';
  }
});
/** Takes an item off the website and keeps it (for site pages: archiving). True when done. */
export async function archive(c, item) {
  const ask = c.served
    ? `Archive "${titleOf(c, itemValue(item))}"? It comes off the website at ${itemValue(item).path} and is kept here, so you can publish it again.`
    : 'Remove this from the website? The draft is kept.';
  if (!(await confirmBox(ask, c.served ? 'Archive' : 'Unpublish'))) return false;
  await api(`/collections/${c.name}/items/${item.id}/unpublish`, { method: 'POST', body: { rev: item.rev } });
  if (c.served) sessionStorage.removeItem(SCAN_KEY); // the site's pages changed: read them again
  toast(c.served ? 'Archived.' : 'Unpublished.');
  return true;
}
/** Deletes an item and its history for good. True when done. */
export async function removeItem(c, item) {
  const others = item.shared?.length || item.otherDrafts ? ' Everyone’s drafts of it go too.' : '';
  const name = titleOf(c, itemValue(item));
  const ask = me.bin
    ? `Delete "${name}"? It goes to the bin, where it can be restored for ${me.bin} days.${others}`
    : `Delete "${name}" and its history?${others} This cannot be undone.`;
  if (!(await confirmBox(ask, 'Delete'))) return false;
  await api(`/collections/${c.name}/items/${item.id}`, { method: 'DELETE', body: { rev: item.rev } });
  if (c.served) sessionStorage.removeItem(SCAN_KEY);
  toast(me.bin ? 'Moved to the bin.' : 'Deleted.');
  return true;
}

/**
 * A nested collection's arrangement: drag items to reorder them, or drop one on the right half of another to put it
 * inside. The buttons do the same from the keyboard. Publishers save it, and the site changes at once.
 */
export async function arrangeView(c) {
  const data = await api(`/collections/${c.name}/tree`);
  const byId = new Map(data.items.map((it) => [it.id, it]));
  // Flat, in display order: [{ id, depth }], each item followed by everything inside it.
  const place = new Map(data.nodes.map(([id, parent], i) => [id, { parent, i }]));
  const kids = new Map();
  const order = (a, b) => (place.get(a.id)?.i ?? Infinity) - (place.get(b.id)?.i ?? Infinity) || a.createdAt - b.createdAt;
  const known = (id) => byId.has(id);
  for (const it of [...data.items].sort(order)) {
    let parent = place.get(it.id)?.parent ?? null;
    if (parent !== null && !known(parent)) parent = null;
    if (!kids.has(parent)) kids.set(parent, []);
    kids.get(parent).push(it.id);
  }
  let flat = [];
  const seen = new Set();
  const walk = (parent, depth) => {
    for (const id of kids.get(parent) ?? []) {
      if (seen.has(id)) continue; // a loop in an old arrangement
      seen.add(id);
      flat.push({ id, depth: Math.min(depth, data.maxDepth - 1) });
      walk(id, depth + 1);
    }
  };
  walk(null, 0);
  for (const it of data.items) if (!seen.has(it.id)) flat.push({ id: it.id, depth: 0 });
  const original = JSON.stringify(flat);
  let rev = data.rev;

  const end = (i) => {
    let j = i + 1;
    while (j < flat.length && flat[j].depth > flat[i].depth) j++;
    return j; // one past the item's last descendant
  };
  const deepest = (i) => Math.max(...flat.slice(i, end(i)).map((n) => n.depth)) - flat[i].depth;
  const prevSibling = (i) => {
    for (let k = i - 1; k >= 0 && flat[k].depth >= flat[i].depth; k--) if (flat[k].depth === flat[i].depth) return k;
    return -1;
  };
  const nextSibling = (i) => {
    const j = end(i);
    return j < flat.length && flat[j].depth === flat[i].depth ? j : -1;
  };
  /** Moves item i (with what is inside it) to index `to` of the list without it, at a new depth. */
  const move = (i, to, depth) => {
    if (depth < 0 || depth + deepest(i) > data.maxDepth - 1) {
      toast(`Items can be at most ${data.maxDepth} level${data.maxDepth === 1 ? '' : 's'} deep.`);
      return false;
    }
    const part = flat.splice(i, end(i) - i);
    const shift = depth - part[0].depth;
    flat.splice(to, 0, ...part.map((n) => ({ ...n, depth: n.depth + shift })));
    return true;
  };
  const ops = {
    up(i) {
      const k = prevSibling(i);
      if (k >= 0) move(i, k, flat[i].depth);
    },
    down(i) {
      const k = nextSibling(i);
      if (k < 0) return;
      const after = end(k) - (end(i) - i);
      move(i, after, flat[i].depth);
    },
    in(i) {
      if (prevSibling(i) >= 0) move(i, i, flat[i].depth + 1);
    },
    out(i) {
      if (!flat[i].depth) return;
      let p = i - 1;
      while (flat[p].depth >= flat[i].depth) p--;
      const size = end(i) - i;
      const after = end(p) - size;
      move(i, after, flat[i].depth - 1);
    },
  };

  const box = el('div', { className: 'card arrange' });
  const status = el('span', { className: 'muted', ariaLive: 'polite' });
  const save = canPublish
    ? button(
        'Save arrangement',
        guard(async () => {
          const nodes = flat.map((n, i) => {
            let p = i - 1;
            while (p >= 0 && flat[p].depth >= n.depth) p--;
            return { id: n.id, parent: n.depth && p >= 0 ? flat[p].id : null };
          });
          const saved = await api(`/collections/${c.name}/tree`, { method: 'PUT', body: { nodes, rev }, busy: 'Saving' });
          rev = saved.rev;
          savedAs = JSON.stringify(flat);
          draw();
          toast('Arrangement saved. The site shows it now.');
        }),
        'primary',
      )
    : null;
  let savedAs = original;
  let dragging = -1;
  const draw = (focus) => {
    const changed = JSON.stringify(flat) !== savedAs;
    unsavedChanges = () => JSON.stringify(flat) !== savedAs;
    if (save) save.disabled = !changed;
    status.textContent = changed ? 'Not saved yet' : '';
    const rows = flat.map((n, i) => {
      const it = byId.get(n.id);
      const tool = (label, ic, fn, enabled) => {
        const b = el(
          'button',
          { type: 'button', className: 'tool', ariaLabel: `${label}: ${it.title}`, title: label, disabled: !enabled },
          ic,
        );
        b.onclick = () => {
          fn(i);
          const at = flat.findIndex((x) => x.id === n.id);
          draw([at, label]);
        };
        return b;
      };
      const r = el(
        'div',
        { className: 'arr-row', draggable: canPublish },
        canPublish ? el('span', { className: 'grip', ariaHidden: 'true', textContent: '⋮⋮' }) : null,
        el('span', { className: 'arr-title' }, el('strong', { textContent: it.title }), it.live ? null : badge('Not published', 'muted')),
        canPublish
          ? el(
              'span',
              { className: 'arr-tools' },
              tool('Move up', '↑', ops.up, prevSibling(i) >= 0),
              tool('Move down', '↓', ops.down, nextSibling(i) >= 0),
              tool('Out a level', '←', ops.out, n.depth > 0),
              tool('Inside the one above', '→', ops.in, prevSibling(i) >= 0 && n.depth + 1 + deepest(i) <= data.maxDepth - 1),
            )
          : null,
        button(
          'Edit',
          guard(() => openItem(c, n.id)),
        ),
      );
      r.style.setProperty('--depth', n.depth);
      r.dataset.i = i;
      r.ondragstart = (e) => {
        dragging = i;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', it.title);
        r.classList.add('dragging');
      };
      r.ondragend = () => {
        dragging = -1;
        draw();
      };
      // Where a drop lands: above or below this row, or inside it when over the right half.
      const where = (e) => {
        const b = r.getBoundingClientRect();
        if (e.clientY < b.top + b.height / 2) return 'before';
        return e.clientX > b.left + b.width / 2 ? 'inside' : 'after';
      };
      r.ondragover = (e) => {
        if (dragging < 0 || (i >= dragging && i < end(dragging))) return; // never into itself
        e.preventDefault();
        // Written only when it changes: a write on every dragover would make the next one lay the page out again.
        const drop = where(e);
        if (r.dataset.drop !== drop) r.dataset.drop = drop;
      };
      r.ondragleave = () => delete r.dataset.drop;
      r.ondrop = (e) => {
        e.preventDefault();
        if (dragging < 0 || (i >= dragging && i < end(dragging))) return;
        const mode = where(e);
        const size = end(dragging) - dragging;
        const target = flat[i];
        // Index in the list once the dragged part is taken out.
        const fix = (k) => (k > dragging ? k - size : k);
        if (mode === 'before') move(dragging, fix(i), target.depth);
        else if (mode === 'inside') move(dragging, fix(i) + 1, target.depth + 1);
        else move(dragging, fix(end(i)), target.depth);
        dragging = -1;
        draw();
      };
      return r;
    });
    box.replaceChildren(
      el('p', {
        className: 'muted',
        textContent: canPublish
          ? 'Drag to reorder. Drop on the right half of an item to put it inside. Items inside one that is not published stay hidden too.'
          : 'How these sit inside each other on the site. Publishers can change it.',
      }),
      rows.length
        ? el('div', { className: 'arr-list' }, ...rows)
        : el('p', { textContent: 'Nothing here yet. Choose New to add the first one.' }),
      canPublish
        ? el(
            'div',
            { className: 'row start' },
            save,
            button('Undo changes', () => {
              flat = JSON.parse(savedAs);
              draw();
            }),
            status,
          )
        : null,
    );
    // Keep the keyboard where it was after a move.
    if (focus) box.querySelectorAll('.arr-row')[focus[0]]?.querySelector(`[title="${focus[1]}"]`)?.focus();
  };
  draw();
  return box;
}

/** Publish now or at a set time. Resolves to undefined (now), a time, or null (cancelled). */
export function askPublish(title) {
  return modal(`Publish ${title}`, (done) => {
    const later = input({ type: 'checkbox' });
    const when = input({ type: 'datetime-local', ariaLabel: 'Publish at (your local time)', disabled: true });
    const go = el('button', { type: 'button', className: 'primary', textContent: 'Publish now' });
    const sync = () => {
      when.disabled = !later.checked;
      go.textContent = later.checked ? 'Schedule' : 'Publish now';
      go.disabled = later.checked && !(new Date(when.value).getTime() > Date.now());
    };
    later.onchange = sync;
    when.oninput = sync;
    go.onclick = () => done(later.checked ? new Date(when.value).getTime() : undefined);
    return [
      el('p', { className: 'muted', textContent: 'Visitors see it as soon as it is published.' }),
      el('div', { className: 'when' }, el('label', { className: 'choice' }, later, ' Publish later, at'), when),
      el(
        'div',
        { className: 'row' },
        button('Cancel', () => done(null)),
        go,
      ),
    ];
  });
}

/** A language's name in the person's own language ("French"), or its code if the browser does not know it. */
export const langName = (code) => {
  try {
    return new Intl.DisplayNames([navigator.language, 'en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
};
export const TRANSLATION_STATUS = { published: 'Published', changed: 'Draft', unpublished: 'Draft' };
/** A short, readable form of a stored value, to show the original beside its translation. Never as HTML. */
export function plainValue(f, v) {
  if (v === null || v === undefined || v === '') return '';
  if (f.type === 'rich') return new DOMParser().parseFromString(String(v), 'text/html').body.textContent.trim();
  if (f.type === 'sections') return Array.isArray(v) && v.length ? `${v.length} ${v.length === 1 ? 'block' : 'blocks'}` : '';
  if (f.type === 'link') return v.href ? `${v.text || v.href} → ${v.href}` : '';
  if (f.type === 'image') return v.src ? v.alt || v.src : '';
  if (f.type === 'list') return Array.isArray(v) && v.length ? `${v.length} ${v.length === 1 ? 'entry' : 'entries'}` : '';
  return String(v);
}
