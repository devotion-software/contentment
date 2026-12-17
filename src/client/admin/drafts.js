// Drafts: sharing them, other people's shared drafts, review requests, comments and access limits (scopes).
import { canPublish, role } from './access.js';
import { badge, guard, input, toast } from './base.js';
import { collections } from './data.js';
import { label } from './pages.js';
import { me } from './session.js';
import { api } from '../shared/api.js';
import { preview } from '../shared/history.js';
import { button, confirmBox, el, field, modal } from '../shared/ui.js';

export const isSeo = (e) => e.type === 'seo';
export const when = (t) => new Date(t).toLocaleString();
export const askNote = (title, ok, placeholder) =>
  modal(title, (done) => {
    const text = el('textarea', { rows: 4, maxLength: 1000, placeholder });
    return [
      field('Note (optional)', text),
      el(
        'div',
        { className: 'row' },
        button('Cancel', () => done(null)),
        button(ok, () => done(text.value), 'primary'),
      ),
    ];
  });

/** Review buttons for a page entry or item. path is its API path; again() reloads the screen. */
/** Who sees your draft: only you, everyone who edits, or chosen people. Resolves true when changed. */
/** Who your draft is shared with, and the drafts others shared with you. */
export const shareBadges = (e) => [
  e.share ? badge(e.share === 'all' ? 'Shared with everyone' : `Shared with ${e.share.length}`, 'muted') : null,
  e.shared?.length ? badge(e.shared.length === 1 ? `Draft from ${e.shared[0].by}` : `${e.shared.length} shared drafts`, 'warn') : null,
];

export async function shareDraft(e, path, title = label(e.key)) {
  const chosen = await modal(`Share your draft of "${title}"`, (done) => {
    const now = e.share === 'all' ? 'all' : Array.isArray(e.share) ? 'some' : 'none';
    const radio = (value, text) =>
      el('label', { className: 'choice' }, el('input', { type: 'radio', name: 'share', value, checked: now === value }), ` ${text}`);
    const emails = el('textarea', {
      rows: 2,
      placeholder: 'name@example.com, other@example.com',
      value: Array.isArray(e.share) ? e.share.join(', ') : '',
    });
    return [
      el('p', { className: 'muted', textContent: 'Only you see your draft until you share or publish it.' }),
      radio('none', 'Only me'),
      radio('all', 'Everyone who edits this site'),
      radio('some', 'These people:'),
      emails,
      el(
        'div',
        { className: 'row' },
        button('Cancel', () => done(null)),
        button(
          'Save',
          () => {
            const pick = emails.closest('dialog').querySelector('input[name=share]:checked')?.value;
            const list = emails.value.split(/[\s,;]+/).filter(Boolean);
            done(pick === 'all' ? 'all' : pick === 'some' && list.length ? list : 'none');
          },
          'primary',
        ),
      ),
    ];
  });
  if (!chosen) return false;
  await api(path + '/share', { method: 'POST', body: { with: chosen } });
  toast(chosen === 'none' ? 'Only you see this draft.' : chosen === 'all' ? 'Shared with everyone.' : `Shared with ${chosen.length}.`);
  return true;
}

/**
 * Other people's drafts shared with you: take one as your own, publish it, or send a review back.
 * For collection items, give the title, how to show a value and the body that saves a value as your draft.
 */
export async function sharedDrafts(
  e,
  path,
  { title = label(e.key), show = (v) => preview(e.type, v), body = (v) => ({ type: e.type, value: v, rev: e.rev }) } = {},
) {
  const picked = await modal(`Drafts of "${title}" shared with you`, (done) => [
    el(
      'div',
      { className: 'changes' },
      ...e.shared.map((d) =>
        el(
          'div',
          { className: 'item' },
          el(
            'span',
            {},
            el('strong', { textContent: show(d.value) || '(empty)' }),
            el('br'),
            el('small', { textContent: `${d.by} · ${new Date(d.at).toLocaleString()}${d.review ? ' · asked for a review' : ''}` }),
          ),
          el(
            'span',
            { className: 'row start' },
            button('Use as my draft', () => done({ use: d })),
            canPublish && d.review ? button('Send back…', () => done({ decline: d })) : null,
            canPublish ? button('Publish', () => done({ publish: d }), 'primary') : null,
          ),
        ),
      ),
    ),
    el(
      'div',
      { className: 'row' },
      button('Close', () => done(null)),
    ),
  ]);
  if (picked?.use) {
    await api(path, { method: 'PUT', body: body(picked.use.value) });
    toast(`Copied ${picked.use.by}'s draft into yours.`);
  } else if (picked?.publish) {
    const d = picked.publish;
    if (!(await confirmBox(`Publish ${d.by}'s draft of "${title}"?`, 'Publish'))) return false;
    await api(path + '/publish', { method: 'POST', body: { rev: d.rev, from: d.by } });
    toast('Published.');
  } else if (picked?.decline) {
    const note = await askNote('Send back with a note', 'Send back', 'What needs changing?');
    if (note === null) return false;
    await api(path + '/review/decline', { method: 'POST', body: { note, from: picked.decline.by } });
    toast('Sent back.');
  } else return false;
  return true;
}

export function reviewButtons(doc, path, again) {
  const act = (label, fn, cls) =>
    button(
      label,
      guard(async () => {
        await fn();
        await again();
      }),
      cls,
    );
  const out = [];
  // Only your own draft can be sent for review.
  if (!canPublish && doc.mine) {
    out.push(
      act(doc.review?.state === 'requested' && !doc.review.stale ? 'Review requested' : 'Ask for review…', async () => {
        const note = await askNote('Ask for a review', 'Send', 'What should the reviewer look at?');
        if (note !== null) {
          await api(path + '/review', { method: 'POST', body: { rev: doc.rev, note } });
          toast('Sent for review.');
        }
      }),
    );
  }
  if (canPublish && doc.review?.state === 'requested') {
    out.push(
      act('Send back…', async () => {
        const note = await askNote('Send back with a note', 'Send back', 'What needs changing?');
        if (note !== null) await api(path + '/review/decline', { method: 'POST', body: { note } });
      }),
    );
  }
  out.push(
    button(
      `Comments${doc.comments?.length ? ` (${doc.comments.length})` : ''}`,
      guard(async () => {
        await commentsDialog(doc, path);
        await again();
      }),
    ),
  );
  return out;
}
export const reviewBadge = (doc) =>
  doc.review?.state === 'requested'
    ? badge(doc.review.stale ? 'Review requested (edited since)' : 'Review requested')
    : doc.review?.state === 'changes'
      ? badge('Changes requested', 'danger')
      : null;

export async function commentsDialog(doc, path) {
  let current = doc;
  await modal('Comments', (done) => {
    const list = el('div');
    const text = el('textarea', { rows: 3, maxLength: 2000, placeholder: 'Write a comment' });
    const draw = () => {
      list.replaceChildren(
        ...(current.comments.length ? current.comments : [{ none: true }]).map((c) =>
          c.none
            ? el('p', { textContent: 'No comments yet.' })
            : el(
                'div',
                { className: 'item' },
                el('span', {}, el('span', { textContent: c.text }), el('br'), el('small', { textContent: `${c.by} · ${when(c.at)}` })),
                c.by === me.user.email || role === 'admin'
                  ? button(
                      'Remove',
                      guard(async () => {
                        current = await api(`${path}/comments/${c.id}`, { method: 'DELETE' });
                        draw();
                      }),
                    )
                  : null,
              ),
        ),
      );
    };
    draw();
    return [
      ...(current.review?.state === 'changes'
        ? [el('p', { textContent: `Sent back by ${current.review.decidedBy}: ${current.review.response || 'no note'}` })]
        : []),
      ...(current.review?.state === 'requested' && current.review.note
        ? [el('p', { textContent: `Review note from ${current.review.by}: ${current.review.note}` })]
        : []),
      list,
      field('New comment', text),
      el(
        'div',
        { className: 'row' },
        button('Close', () => done(true)),
        button(
          'Add comment',
          guard(async () => {
            if (!text.value.trim()) return;
            current = await api(path + '/comments', { method: 'POST', body: { text: text.value } });
            text.value = '';
            draw();
          }),
          'primary',
        ),
      ),
    ];
  });
}

/** Limits for a person or token: which collections, which page keys. Returns { box, read } (read gives a scope or null). */
export function scopeEditor(current, withPages = true) {
  const picks = collections.map((c) => ({
    c,
    box: el('input', { type: 'checkbox', checked: !current?.collections || current.collections.includes(c.name) }),
  }));
  const mode = el('select');
  mode.append(
    ...[
      ['all', 'All page content'],
      ['none', 'No page content'],
      ['some', 'Only keys starting with…'],
    ].map(([v, t]) => el('option', { value: v, textContent: t })),
  );
  mode.value = current?.pages === false ? 'none' : Array.isArray(current?.pages) ? 'some' : 'all';
  const prefixes = input({
    placeholder: 'blog., about (comma separated)',
    value: Array.isArray(current?.pages) ? current.pages.join(', ') : '',
  });
  const box = el(
    'div',
    { className: 'subform' },
    ...(collections.length
      ? [el('p', { textContent: 'Collections they can work in:' }), ...picks.map(({ c, box }) => el('label', {}, box, c.label))]
      : []),
    ...(withPages ? [field('Page content', mode), field('Key prefixes', prefixes)] : []),
  );
  return {
    box,
    read() {
      const scope = {};
      const chosen = picks.filter((p) => p.box.checked).map((p) => p.c.name);
      if (collections.length && chosen.length < collections.length) scope.collections = chosen;
      if (withPages && mode.value === 'none') scope.pages = false;
      if (withPages && mode.value === 'some')
        scope.pages = prefixes.value
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
      return Object.keys(scope).length ? scope : null;
    },
  };
}
export const describeScope = (scope) =>
  scope
    ? [
        scope.collections && `collections: ${scope.collections.join(', ') || 'none'}`,
        scope.pages === false ? 'no page content' : Array.isArray(scope.pages) ? `pages: ${scope.pages.join(', ')}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
