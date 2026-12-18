// Page content entries: editing a value, and the lists of entries (Text content, SEO).
import { canPublish } from './access.js';
import { open } from './app.js';
import { ago, badge, guard, input, listOf, more, row, statusBadge, toast } from './base.js';
import { reviewBadge, reviewButtons, shareBadges, shareDraft, sharedDrafts } from './drafts.js';
import { TYPES, label } from './pages.js';
import { me } from './session.js';
import { api } from '../shared/api.js';
import { history, preview } from '../shared/history.js';
import { askTime, editLink, editSections, pickImage } from '../shared/pickers.js';
import { editSeo, pathOfSeoKey } from '../shared/seo.js';
import { button, confirmBox, el, modal } from '../shared/ui.js';

export function editValue(entry) {
  if (entry.type === 'seo') return editSeo(entry.value, `SEO: ${entry.key}`, { path: pathOfSeoKey(entry.key) });
  if (entry.type === 'image') return pickImage(entry.value, { focus: true });
  if (entry.type === 'link') return editLink(entry.value);
  if (entry.type === 'sections') return editSections(entry.value, { embeds: !!me.embeds });
  return modal(`Edit ${entry.key}`, (done) => {
    // Rich HTML from the API is already sanitised by the server.
    const box =
      entry.type === 'rich'
        ? el('div', {
            contentEditable: 'true',
            innerHTML: entry.value,
            style: 'border:1px solid #d4d8df;border-radius:8px;padding:10px 12px;max-height:45vh;overflow:auto;line-height:1.6',
          })
        : el('textarea', { value: entry.value, rows: 6 });
    return [
      box,
      el(
        'div',
        { className: 'row' },
        button('Cancel', () => done(null)),
        button('Save draft', () => done(entry.type === 'rich' ? box.innerHTML : box.value), 'primary'),
      ),
    ];
  });
}

export const filters = {}; // per screen: which filter button is on
export async function entryList(tab, keep, empty, before = []) {
  const entries = (await api('/entries')).filter(keep);
  const search = input({ placeholder: 'Search content', type: 'search', ariaLabel: 'Search content' });
  const list = el('div');
  // Drafts are personal: yours, the ones others shared with you, and what is live.
  const kinds = [
    ['all', 'All', () => true],
    ['draft', 'Your drafts', (e) => e.mine],
    ['shared', 'Shared with you', (e) => e.shared?.length > 0],
    ['live', 'Published', (e) => e.status === 'published'],
  ];
  filters[tab] ??= 'all';
  const seg = el('div', { className: 'seg', role: 'group', ariaLabel: 'Show' });
  const show = () => {
    const q = search.value.toLowerCase();
    const pass = kinds.find((k) => k[0] === filters[tab])[2];
    const shownValue = (e) => e.value ?? e.shared?.[0]?.value;
    const found = entries.filter((e) => pass(e) && `${label(e.key)} ${preview(e.type, shownValue(e))}`.toLowerCase().includes(q));
    seg.replaceChildren(
      ...kinds.map(([key, text, test]) => {
        const b = button(
          '',
          () => {
            filters[tab] = key;
            show();
          },
          '',
        );
        b.append(text, ' ', el('span', { className: 'count', textContent: String(entries.filter(test).length) }));
        b.setAttribute('aria-pressed', String(filters[tab] === key));
        return b;
      }),
    );
    list.replaceChildren(
      listOf(
        found.map((e) => {
          const path = '/entries/' + encodeURIComponent(e.key);
          const seo = e.type === 'seo';
          const publish = canPublish
            ? button(
                'Publish',
                guard(async () => {
                  if (!(await confirmBox(`Publish "${label(e.key)}" now?`, 'Publish'))) return;
                  await api(path + '/publish', { method: 'POST', body: { rev: e.rev } });
                  await open(tab);
                  toast('Published.');
                }),
                'primary',
              )
            : null;
          if (publish && !e.mine) {
            publish.disabled = true;
            publish.title = 'You have no draft of this to publish';
          }
          return row({
            title: seo ? label(e.key) : preview(e.type, shownValue(e)) || label(e.key),
            badges: [e.value === null ? badge('Not published', 'muted') : statusBadge(e), reviewBadge(e), ...shareBadges(e)],
            text: seo ? preview(e.type, shownValue(e)) : null,
            meta: [
              seo ? null : el('code', { textContent: e.key }),
              TYPES[e.type] ?? e.type,
              e.updatedAt ? `Changed ${ago(e.updatedAt)}` : null,
            ],
            actions: [
              button(
                'Edit',
                guard(async () => {
                  const value = await editValue(e);
                  if (value === null) return;
                  await api(path, { method: 'PUT', body: { type: e.type, value, rev: e.rev } });
                  await open(tab);
                  toast('Draft saved.');
                }),
              ),
              publish,
              more(`More actions for ${label(e.key)}`, [
                e.shared?.length
                  ? button(
                      'Shared drafts…',
                      guard(async () => {
                        if (await sharedDrafts(e, path)) await open(tab);
                      }),
                    )
                  : null,
                e.mine
                  ? button(
                      'Share…',
                      guard(async () => {
                        if (await shareDraft(e, path)) await open(tab);
                      }),
                    )
                  : null,
                canPublish && e.mine
                  ? button(
                      'Schedule…',
                      guard(async () => {
                        const at = await askTime();
                        if (!at) return;
                        await api(path + '/publish', { method: 'POST', body: { rev: e.rev, at } });
                        await open(tab);
                        toast('Scheduled.');
                      }),
                    )
                  : null,
                ...reviewButtons(e, path, () => open(tab)),
                button(
                  'History',
                  guard(async () => {
                    if (await history(e)) await open(tab);
                  }),
                ),
              ]),
            ],
          });
        }),
        entries.length ? 'Nothing matches.' : empty,
      ),
    );
  };
  search.oninput = show;
  show();
  return [...before, el('div', { className: 'toolbar' }, search, seg), list];
}
