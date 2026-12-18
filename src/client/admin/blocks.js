// The Blocks screen: synced blocks, saved once and placed on many pages. Each is the page text block:<name>, drafted
// and published like any other; this screen says where each is used before it is changed or deleted.
import { canPublish } from './access.js';
import { open } from './app.js';
import { ago, guard, head, listOf, row, statusBadge, toast } from './base.js';
import { api } from '../shared/api.js';
import { editSections, makeSynced } from '../shared/pickers.js';
import { button, confirmBox } from '../shared/ui.js';

const path = (name) => `/entries/${encodeURIComponent(`block:${name}`)}`;
const places = (b) => (b.usedIn.length ? b.usedIn.map((w) => w.label).join(', ') : 'Not placed on any page yet');

export const blockViews = {
  async Blocks() {
    const blocks = await api('/synced-blocks');
    const redraw = (msg) => open('Blocks', { push: false }).then(() => msg && toast(msg));
    const edit = (b) =>
      guard(async () => {
        if (
          b.usedIn.length > 1 &&
          !(await confirmBox(
            `“${b.name}” is on ${b.usedIn.length} pages: ${places(b)}. Changes show on all of them once published.`,
            'Edit it',
          ))
        )
          return;
        const value = await editSections(b.value ?? [], { ok: 'Save draft' });
        if (!value) return;
        await api(path(b.name), { method: 'PUT', body: { type: 'sections', value, rev: b.rev } });
        await redraw('Draft saved.');
      });
    const publish = (b) =>
      guard(async () => {
        await api(`${path(b.name)}/publish`, { method: 'POST', body: { rev: b.rev } });
        await redraw(
          b.usedIn.length ? `Published: ${b.usedIn.length === 1 ? '1 page shows' : `${b.usedIn.length} pages show`} it now.` : 'Published.',
        );
      });
    const remove = (b) =>
      guard(async () => {
        const ask = b.usedIn.length
          ? `Delete “${b.name}”? It is placed on ${places(b)}; those places will show nothing.`
          : `Delete “${b.name}”? It is not placed on any page.`;
        if (!(await confirmBox(ask, 'Delete'))) return;
        await api(path(b.name), { method: 'DELETE' });
        await redraw('Deleted.');
      });
    const create = guard(async () => {
      const value = await editSections([], { ok: 'Next' });
      if (!value) return;
      const name = await makeSynced(value);
      if (name) await redraw(canPublish ? `“${name}” is ready to place on pages.` : `“${name}” is saved. A publisher publishes it.`);
    });
    return [
      head(
        'Synced blocks',
        'Sections saved once and placed on many pages, such as opening hours or a call to action. Change one here and every page that shows it changes when it is published. Place one with “Synced block” in a page’s sections.',
        button('New synced block', create, 'primary'),
      ),
      listOf(
        blocks.map((b) =>
          row({
            title: b.name,
            badges: [statusBadge(b)],
            meta: [`Used on: ${places(b)}`, b.updatedAt ? `Changed ${ago(b.updatedAt)}` : null],
            actions: [
              button('Edit', edit(b)),
              canPublish && b.status !== 'published' && b.mine ? button('Publish', publish(b), 'primary') : null,
              canPublish ? button('Delete', remove(b), 'danger') : null,
            ].filter(Boolean),
          }),
        ),
        'No synced blocks yet. Make one here, or choose “Make synced…” on a block in a page’s sections.',
      ),
    ];
  },
};
