// A value's earlier versions, short previews of values, and the sign-out button.
import { api } from './api.js';
import { topWindow } from './env.js';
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

/** History and scheduled versions of one document. Resolves true if something changed. */
export async function history(
  entry,
  path = '/entries/' + encodeURIComponent(entry.key),
  title = entry.key,
  describe = (v) => preview(entry.type, v),
) {
  const versions = await api(path + '/versions');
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
    const items = versions.map((v) =>
      el(
        'div',
        { className: 'item' },
        el('span', { textContent: `${v.state.toUpperCase()} · ${new Date(v.at).toLocaleString()} · ${v.by} · ${describe(v.value)}` }),
        v.state === 'scheduled'
          ? button(
              'Cancel',
              act(() => api(`${path}/scheduled/${v.id}`, { method: 'DELETE' })),
            )
          : button(
              'Restore',
              act(() => api(path + '/restore', { method: 'POST', body: { rev: entry.rev, versionId: v.id } })),
            ),
      ),
    );
    return [
      ...(items.length ? items : [el('p', { textContent: 'Nothing published yet.' })]),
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
          topWindow().location.href = me.logoutUrl;
        })
      : null;
  return button(
    'Sign out',
    guard(async () => {
      await api('/logout', { method: 'POST' });
      topWindow().location.reload();
    }),
  );
}
