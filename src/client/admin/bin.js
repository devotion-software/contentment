// The Bin screen: deleted items, pages and files, brought back or erased for good.
import { canPublish, view } from './access.js';
import { ago, badge, guard, head, listOf, row, toast } from './base.js';
import { me } from './session.js';
import { api } from '../shared/api.js';
import { button, confirmBox, el } from '../shared/ui.js';

const left = (t) => {
  const days = Math.max(0, Math.ceil((t - Date.now()) / 86400000));
  return days <= 1 ? 'erased within a day' : `erased in ${days} days`;
};

export const binViews = {
  async Bin() {
    const got = await api('/bin');
    const redraw = async () => view.replaceChildren(...(await binViews.Bin()));
    const items = got.items.map((it) =>
      row({
        title: it.title,
        badges: [badge(it.label, 'muted'), it.published ? badge('Was published', 'warn') : null],
        meta: [`Deleted ${ago(it.at)} by ${it.by}`, left(it.purgeAt)],
        actions: [
          button(
            'Restore',
            guard(async () => {
              await api(`/bin/items/${it.collection}/${it.id}/restore`, { method: 'POST', body: {} });
              toast(it.published ? 'Restored, and live again as it was.' : 'Restored.');
              await redraw();
            }),
            'primary',
          ),
          canPublish
            ? button(
                'Delete forever',
                guard(async () => {
                  if (!(await confirmBox(`Erase "${it.title}" and its history for good? This cannot be undone.`, 'Delete forever'))) return;
                  await api(`/bin/items/${it.collection}/${it.id}`, { method: 'DELETE' });
                  toast('Erased.');
                  await redraw();
                }),
                'danger',
              )
            : null,
        ],
      }),
    );
    const files = got.media.map((m) =>
      row({
        title: m.name,
        lead: m.mime.startsWith('image/')
          ? el('span', { className: 'muted small', textContent: m.mime.replace('image/', '').toUpperCase() })
          : null,
        badges: [badge('File', 'muted')],
        meta: [`Deleted ${ago(m.at)} by ${m.by}`, left(m.purgeAt)],
        actions: [
          button(
            'Restore',
            guard(async () => {
              await api(`/bin/media/${m.id}/restore`, { method: 'POST', body: {} });
              toast('Restored. Pages using it show it again.');
              await redraw();
            }),
            'primary',
          ),
          button(
            'Delete forever',
            guard(async () => {
              if (!(await confirmBox(`Erase ${m.name} for good? This cannot be undone.`, 'Delete forever'))) return;
              await api(`/bin/media/${m.id}`, { method: 'DELETE' });
              toast('Erased.');
              await redraw();
            }),
            'danger',
          ),
        ],
      }),
    );
    const total = items.length + files.length;
    return [
      head(
        'Bin',
        `Deleted items, pages and files stay here for ${got.days} days, then are erased. Restore brings one back as it was.`,
        canPublish && total
          ? button(
              'Empty bin…',
              guard(async () => {
                if (!(await confirmBox(`Erase all ${total} things in the bin for good? This cannot be undone.`, 'Empty bin'))) return;
                await api('/bin', { method: 'DELETE' });
                toast('Bin emptied.');
                await redraw();
              }),
              'danger',
            )
          : null,
      ),
      listOf([...items, ...files], me.bin ? 'The bin is empty.' : 'There is no bin on this site.'),
    ];
  },
};
