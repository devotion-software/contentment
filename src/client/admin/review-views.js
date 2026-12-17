// Screens: Review, Activity and Backup.
import { view } from './access.js';
import { open, setCount } from './app.js';
import { badge, guard, head, listOf, row } from './base.js';
import { collections } from './data.js';
import { when } from './drafts.js';
import { itemEditor } from './item-editor.js';
import { api } from '../shared/api.js';
import { BASE } from '../shared/env.js';
import { button, el } from '../shared/ui.js';

export const reviewViews = {
  async Review() {
    const queue = await api('/reviews');
    setCount('Review', queue.length);
    return [
      head('Review', 'Changes editors have asked a publisher to check.'),
      listOf(
        queue.map((q) =>
          row({
            title: q.title,
            badges: [badge(q.kind === 'page' ? 'Page content' : q.collection, 'muted'), q.stale ? badge('Edited since', 'warn') : null],
            meta: [`Asked by ${q.by}`, when(q.at)],
            text: q.note || null,
            actions: [
              button(
                'Open',
                guard(async () => {
                  if (q.kind === 'item')
                    view.replaceChildren(
                      ...(await itemEditor(
                        collections.find((c) => c.name === q.collection),
                        q.id,
                      )),
                    );
                  else await open('Content');
                }),
                'primary',
              ),
            ],
          }),
        ),
        'Nothing is waiting for review.',
      ),
    ];
  },

  async Activity() {
    const wrap = el('div', { className: 'list' });
    const older = button(
      'Show older',
      guard(async () => load()),
    );
    let next = null;
    const load = async () => {
      const r = await api(`/audit?limit=50${next ? `&before=${next}` : ''}`);
      wrap.append(
        ...r.events.map((e) =>
          row({
            title: el(
              'span',
              {},
              el('strong', { textContent: e.by }),
              el('span', { style: 'font-weight:400', textContent: ` ${e.action}` }),
            ),
            meta: [e.target, when(e.at), e.ip],
          }),
        ),
      );
      next = r.next;
      older.hidden = !next;
      if (!wrap.children.length) wrap.append(el('div', { className: 'empty', textContent: 'Nothing recorded yet.' }));
    };
    // Whether the log is as it was written: each entry's hash, and that each follows the one before.
    const check = el('p', { className: 'muted', role: 'status' });
    const verify = button(
      'Check the log',
      guard(async () => {
        check.textContent = 'Checking…';
        const r = await api('/audit/verify');
        check.textContent = r.ok
          ? `Intact: ${r.entries} entries checked${r.signed ? ', signed with the site’s key' : ''}.`
          : `Changed: ${r.problems.slice(0, 3).join('; ')}${r.problems.length > 3 ? '…' : ''}`;
      }),
    );
    await load();
    return [
      head('Activity', 'Who changed what, newest first. Content itself is never recorded here.'),
      el('div', {}, verify, check),
      wrap,
      older,
    ];
  },

  async Backup() {
    const users = el('input', { type: 'checkbox', checked: true });
    const link = el('a', { className: 'button primary', textContent: 'Download backup', href: `${BASE}/api/export` });
    users.onchange = () => {
      link.href = `${BASE}/api/export${users.checked ? '' : '?users=0'}`;
    };
    return [
      head('Backup', 'Keep a copy of everything, or move the site to other storage.'),
      el(
        'div',
        { className: 'card' },
        el('h2', { className: 'sub', textContent: 'Back up everything' }),
        el('p', { textContent: 'One file with all content, drafts, history, uploads, redirects and (if ticked) accounts.' }),
        el(
          'label',
          {},
          users,
          'Include accounts',
          el('br'),
          el('span', { className: 'hint', textContent: 'Password hashes and two-step secrets: keep the file private.' }),
        ),
        link,
      ),
      el(
        'div',
        { className: 'card' },
        el('h2', { className: 'sub', textContent: 'Restore or move to another storage' }),
        el('p', {}, 'Run this on the server, into an empty store: ', el('code', { textContent: 'contentment import <file>' })),
        el('p', {
          textContent:
            'The file is checked completely before anything is written. Use the same command to move between files, S3 and databases: export from the old setup, import into the new.',
        }),
      ),
    ];
  },
};
