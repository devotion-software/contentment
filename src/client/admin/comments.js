// The Comments screen (publishers and admins): what visitors wrote on collection items, to approve, mark as spam or
// delete. Names and email addresses are personal details: they are shown here only, as text.
import { open } from './app.js';
import { ago, guard, head, listOf, row, toast } from './base.js';
import { api } from '../shared/api.js';
import { button, confirmBox, el } from '../shared/ui.js';

const LABELS = { pending: 'Waiting', approved: 'Approved', spam: 'Spam' };
let showing = 'pending';

export const commentViews = {
  async Comments() {
    const got = await api(`/comments?status=${showing}`);
    const redraw = (msg) => open('Comments', { push: false }).then(() => msg && toast(msg));
    const at = (c) => `/comments/${c.collection}/${c.id}`;
    const set = (c, status, msg) =>
      guard(async () => {
        await api(at(c), { method: 'PATCH', body: { status } });
        await redraw(msg);
      });
    const tabs = el(
      'div',
      { className: 'seg', role: 'group', ariaLabel: 'Show' },
      ...Object.entries(LABELS).map(([k, label]) => {
        const b = el('button', { type: 'button', textContent: `${label} (${got.counts[k] ?? 0})` });
        b.setAttribute('aria-pressed', String(showing === k));
        b.onclick = guard(async () => {
          showing = k;
          await open('Comments', { push: false });
        });
        return b;
      }),
    );
    return [
      head(
        'Comments',
        got.moderation
          ? 'What visitors wrote on your pages. Nothing shows on the site until it is approved. Email addresses are never shown on the site.'
          : 'What visitors wrote on your pages. Comments show as soon as they are sent; mark unwanted ones as spam. Email addresses are never shown on the site.',
      ),
      el('div', { className: 'toolbar' }, tabs),
      listOf(
        got.comments.map((c) =>
          row({
            title: `${c.name} on ${c.itemTitle}`,
            text: c.text,
            meta: [
              c.email,
              `${c.collectionLabel}`,
              c.itemUrl ? el('a', { href: c.itemUrl, target: '_blank', rel: 'noopener', textContent: 'Open the page ↗' }) : null,
              ago(c.at),
            ],
            actions: [
              c.status !== 'approved' ? button('Approve', set(c, 'approved', 'Approved: it is on the page.'), 'primary') : null,
              c.status === 'approved' ? button('Hide', set(c, 'pending', 'Hidden: it waits again.')) : null,
              c.status !== 'spam' ? button('Spam', set(c, 'spam', 'Marked as spam.')) : null,
              button(
                'Delete',
                guard(async () => {
                  if (!(await confirmBox(`Delete this comment by ${c.name}? This cannot be undone.`, 'Delete'))) return;
                  await api(at(c), { method: 'DELETE' });
                  await redraw('Deleted.');
                }),
                'danger',
              ),
            ].filter(Boolean),
          }),
        ),
        { pending: 'Nothing waits for approval.', approved: 'No approved comments yet.', spam: 'Nothing marked as spam.' }[showing],
      ),
    ];
  },
};
