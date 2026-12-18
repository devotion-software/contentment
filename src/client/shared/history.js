// A value's earlier versions, short previews of values, and the sign-out button.
import { api } from './api.js';
import { clearAutosave } from './autosave.js';
import { topWindow } from './env.js';
import { diffView } from './diff.js';
import { SECTION_LABELS } from './pickers.js';
import { button, el, modal } from './ui.js';

/** Shortens text to at most max characters, ending with … when something was left out. */
export const shorten = (text, max = 120) => {
  const t = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, '') + '…';
};
export const preview = (type, v) =>
  shorten(
    type === 'seo'
      ? `${v.title} · ${v.description}`
      : type === 'text'
        ? v
        : type === 'sections'
          ? `${v.length} ${v.length === 1 ? 'section' : 'sections'}: ${v.map((b) => SECTION_LABELS[b.type] ?? b.type).join(', ')}`
          : type === 'rich'
            ? v.replace(/<[^>]*>/g, ' ')
            : type === 'image'
              ? v.src
              : `${v.text} → ${v.href}`,
  );

/**
 * History and scheduled versions of one document, with what changed between any two of them (and your draft).
 * Resolves true if something changed. compare: { kind, fields } for items (kind 'item', fields [{ name, label, type }]);
 * by default the entry's own type.
 */
export async function history(
  entry,
  path = '/entries/' + encodeURIComponent(entry.key),
  title = entry.key,
  describe = (v) => preview(entry.type, v),
  compare = { kind: entry.type },
) {
  const versions = await api(path + '/versions');
  // Newest first: your draft (if you have one), then each version kept.
  const all = [
    ...(entry.mine && entry.value ? [{ id: 'draft', state: 'your draft', at: entry.updatedAt, by: 'you', value: entry.value }] : []),
    ...versions,
  ];
  const label = (v) =>
    `${v.state === 'your draft' ? 'Your draft' : v.state[0].toUpperCase() + v.state.slice(1)} · ${new Date(v.at).toLocaleString()} · ${v.by}`;
  return modal(`History: ${title}`, (done) => {
    const msg = el('div', { className: 'msg error' });
    const act = (fn) => async () => {
      try {
        await fn();
        done(true);
      } catch (e) {
        msg.textContent = e.message;
      }
    };
    // Compare: an older version on the left, a newer one on the right.
    const pick = (aria) => {
      const s = el('select', { ariaLabel: aria });
      s.append(...all.map((v, i) => el('option', { value: String(i), textContent: label(v) })));
      return s;
    };
    const from = pick('Compare from');
    const to = pick('Compare with');
    const changes = el('div', { className: 'diff', role: 'region', ariaLabel: 'What changed' });
    changes.style.cssText =
      'max-height:45vh;overflow:auto;border:1px solid rgba(0,0,0,.12);border-radius:8px;padding:10px 12px;margin:8px 0';
    const show = () => {
      const a = all[Number(from.value)];
      const b = all[Number(to.value)];
      changes.replaceChildren(diffView(compare.kind, a?.value, b?.value, compare.fields));
    };
    from.onchange = to.onchange = show;
    const compareWith = (i) => {
      from.value = String(Math.min(i + 1, all.length - 1));
      to.value = String(i);
      show();
      changes.scrollIntoView?.({ block: 'nearest' });
    };
    const items = all.map((v, i) =>
      el(
        'div',
        { className: 'item' },
        el('span', { textContent: `${label(v)} · ${describe(v.value)}` }),
        el(
          'span',
          { className: 'row start' },
          i < all.length - 1 ? button('Changes', () => compareWith(i), 'small') : null,
          v.id === 'draft'
            ? null
            : v.state === 'scheduled'
              ? button(
                  'Cancel',
                  act(() => api(`${path}/scheduled/${v.id}`, { method: 'DELETE' })),
                )
              : button(
                  'Restore',
                  act(() => api(path + '/restore', { method: 'POST', body: { rev: entry.rev, versionId: v.id } })),
                ),
        ),
      ),
    );
    if (all.length > 1) compareWith(0);
    return [
      ...(all.length > 1
        ? [el('div', { className: 'row wrap' }, el('label', {}, 'From ', from), el('label', {}, 'to ', to)), changes]
        : []),
      ...(versions.length ? items : [el('p', { textContent: 'Nothing published yet.' }), ...items]),
      msg,
      el(
        'div',
        { className: 'row' },
        button('Close', () => done(false)),
      ),
    ];
  });
}

export function signOutButton(me, guard) {
  if (me.external)
    return me.logoutUrl
      ? button('Sign out', () => {
          clearAutosave();
          topWindow().location.href = me.logoutUrl;
        })
      : null;
  return button(
    'Sign out',
    guard(async () => {
      await api('/logout', { method: 'POST' });
      clearAutosave(); // the next person in this browser must not see unsaved typing
      topWindow().location.reload();
    }),
  );
}
