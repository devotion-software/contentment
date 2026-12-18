// The Home screen: widgets that say what needs doing, which each person orders, sizes and hides.
import { canPublish, role } from './access.js';
import { open, openItem } from './app.js';
import { ago, badge, guard, head, notice, toast } from './base.js';
import { collections } from './data.js';
import { openForm } from './forms.js';
import { SCAN_KEY, pagesUi, scanSite } from './pages.js';
import { me } from './session.js';
import { api } from '../shared/api.js';
import { button, el } from '../shared/ui.js';

// ---- Home: widgets that say what needs doing, which each person orders, sizes and hides --------------------
export const HOME_KEY = 'contentment-home';
export const WIDGET_INFO = {
  todo: ['Needs attention', 'medium'],
  drafts: ['Your drafts', 'medium'],
  scheduled: ['Coming up', 'small'],
  content: ['Your content', 'small'],
  shortcuts: ['Shortcuts', 'small'],
  health: ['Site health', 'small'],
  activity: ['Recent activity', 'medium'],
  updates: ['Contentment', 'small'],
};
export const widgetAllowed = (id) => (id !== 'activity' && id !== 'updates') || (role === 'admin' && !me.external);
/** The person's layout, with widgets added since it was saved at the end, and those they cannot use left out. */
export function homeLayout() {
  let saved = me.home;
  if (me.external)
    try {
      saved = JSON.parse(localStorage.getItem(HOME_KEY));
    } catch {
      saved = null;
    }
  const list = (Array.isArray(saved) ? saved : []).filter((w) => WIDGET_INFO[w?.id]);
  for (const id of Object.keys(WIDGET_INFO)) if (!list.some((w) => w.id === id)) list.push({ id, size: WIDGET_INFO[id][1], hidden: false });
  return list.filter((w) => widgetAllowed(w.id));
}
export async function saveHome(widgets) {
  me.home = widgets;
  if (me.external) {
    if (widgets) localStorage.setItem(HOME_KEY, JSON.stringify(widgets));
    else localStorage.removeItem(HOME_KEY);
  } else await api('/me/home', { method: 'PUT', body: { widgets } });
}

export async function homeView() {
  const data = await api('/overview');
  let layout = homeLayout();
  let editing = false;
  const grid = el('div', { className: 'home-grid' });
  const hiddenBox = el('div', { className: 'home-hidden' });
  const firstName = (me.user.name || me.user.email || '').split(/[\s@]/)[0];
  const customise = button('Customise', () => {
    editing = !editing;
    customise.textContent = editing ? 'Done' : 'Customise';
    customise.className = editing ? 'primary' : '';
    draw();
  });
  const reset = button(
    'Reset to default',
    guard(async () => {
      await saveHome(null);
      layout = homeLayout();
      draw();
      toast('Home page reset');
    }),
  );
  const save = async () => {
    try {
      await saveHome(layout.map(({ id, size, hidden }) => ({ id, size, hidden })));
    } catch (e) {
      notice.textContent = e.message;
    }
  };
  const openWhere = (w) =>
    guard(async () => {
      if (w.kind === 'item')
        await openItem(
          collections.find((c) => c.name === w.collection),
          w.id,
        );
      else await open('Content');
    });
  const link = (text, onclick) => el('button', { type: 'button', className: 'linklike', textContent: text, onclick });
  const more = (total, shown, label, onclick) =>
    total > shown ? el('p', { className: 'muted small' }, link(`${total - shown} more: ${label}`, onclick)) : null;
  const titled = (w) => w.title;
  const where = (w) => (w.kind === 'item' ? (collections.find((c) => c.name === w.collection)?.label ?? w.collection) : 'Page text');

  const BODIES = {
    todo() {
      const lines = [];
      const add = (n, text, kind, onclick) =>
        n && lines.push(el('li', { className: `todo ${kind}` }, el('strong', { textContent: String(n) }), link(text, onclick)));
      if (data.reviews !== null)
        add(data.reviews, data.reviews === 1 ? 'change waits for your review' : 'changes wait for your review', 'warn', () =>
          open('Review'),
        );
      for (const f of data.responses ?? [])
        add(f.unseen, `new ${f.unseen === 1 ? 'response' : 'responses'} to “${f.name}”`, 'warn', () => openForm(f.id, 'responses'));
      add(data.changes.total, data.changes.total === 1 ? 'draft of yours needs changes' : 'drafts of yours need changes', 'warn', () =>
        openWhere(data.changes.items[0])(),
      );
      add(data.shared.total, data.shared.total === 1 ? 'draft shared with you' : 'drafts shared with you', '', () =>
        openWhere(data.shared.items[0])(),
      );
      const unpublished = data.mine.items.filter((m) => !m.review).length;
      add(unpublished, unpublished === 1 ? 'draft of yours is not published yet' : 'drafts of yours are not published yet', '', () =>
        openWhere(data.mine.items.find((m) => !m.review))(),
      );
      if (data.newer)
        lines.push(
          el(
            'li',
            { className: 'todo' },
            el('strong', { textContent: '↑' }),
            el('span', { textContent: `Contentment ${data.latest} is out (you have ${data.version})` }),
          ),
        );
      return lines.length
        ? [el('ul', { className: 'todos' }, ...lines)]
        : [el('p', { className: 'muted', textContent: 'Nothing waits for you. Everything is up to date.' })];
    },
    drafts() {
      if (!data.mine.total)
        return [el('p', { className: 'muted', textContent: 'You have no drafts. Changes you save appear here until they are published.' })];
      return [
        el(
          'ul',
          { className: 'wlist' },
          ...data.mine.items.map((m) =>
            el(
              'li',
              {},
              link(titled(m), openWhere(m)),
              el('span', { className: 'meta', textContent: `${where(m)} · ${ago(m.at)}` }),
              m.review === 'requested' ? badge('In review') : m.review === 'changes' ? badge('Needs changes', 'warn') : null,
            ),
          ),
        ),
        more(data.mine.total, data.mine.items.length, 'see Review', () => open(canPublish ? 'Review' : 'Content')),
      ];
    },
    scheduled() {
      if (!data.scheduled.total) return [el('p', { className: 'muted', textContent: 'Nothing is scheduled to publish.' })];
      return [
        el(
          'ul',
          { className: 'wlist' },
          ...data.scheduled.items.map((s) =>
            el(
              'li',
              {},
              link(titled(s), openWhere(s)),
              el('span', { className: 'meta', textContent: `${where(s)} · ${new Date(s.at).toLocaleString()}` }),
            ),
          ),
        ),
      ];
    },
    content() {
      const rows = [
        ['Pages with text', data.texts, () => open('Content')],
        ...data.counts.map((c) => {
          const served = collections.find((x) => x.name === c.name)?.served;
          return [served ? 'Pages made here' : c.label, c.all, () => open(served ? 'Pages' : `collection:${c.name}`), c.all - c.live];
        }),
        ['Pictures and files', data.media, () => open('Media')],
      ];
      return [
        el(
          'ul',
          { className: 'counts' },
          ...rows.map(([label, n, go, unpublished]) =>
            el(
              'li',
              {},
              link(label, go),
              el('strong', { textContent: String(n) }),
              unpublished ? el('span', { className: 'meta', textContent: `${unpublished} not published` }) : null,
            ),
          ),
        ),
      ];
    },
    shortcuts() {
      const made = collections.filter((c) => !c.served && (!me.user.scope?.collections || me.user.scope.collections.includes(c.name)));
      return [
        el(
          'div',
          { className: 'shortcuts' },
          el('a', { className: 'button', href: '/', target: '_blank', rel: 'noopener', textContent: 'Open the site ↗' }),
          button('Upload pictures', () => open('Media')),
          ...made.slice(0, 6).map((c) =>
            button(
              `Add to ${c.label}`,
              guard(() => openItem(c, null)),
            ),
          ),
        ),
      ];
    },
    health() {
      let scan = null;
      try {
        scan = JSON.parse(sessionStorage.getItem(SCAN_KEY));
      } catch {
        /* none kept */
      }
      const body = el('div');
      const show = (s) => {
        const broken = s.pages.filter((p) => p.status !== 200 && !p.movedTo);
        const withProblems = s.pages.filter((p) => p.problems?.length);
        const problemCount = withProblems.reduce((n, p) => n + p.problems.length, 0);
        body.replaceChildren(
          broken.length
            ? el(
                'ul',
                { className: 'wlist' },
                ...broken
                  .slice(0, 6)
                  .map((b) =>
                    el(
                      'li',
                      {},
                      el('code', { textContent: b.path }),
                      el('span', { className: 'meta', textContent: `answers ${b.status}` }),
                    ),
                  ),
              )
            : el('p', { className: 'muted', textContent: 'No broken links found.' }),
          withProblems.length
            ? el(
                'p',
                { className: 'health-problems' },
                `${problemCount} content ${problemCount === 1 ? 'problem' : 'problems'} on ${withProblems.length} ${withProblems.length === 1 ? 'page' : 'pages'} (pictures without descriptions, skipped headings, empty links, long paragraphs). `,
                link('See them', () => ((pagesUi.filter = 'problems'), open('Pages'))),
              )
            : el('p', { className: 'muted', textContent: 'No content problems found.' }),
          el(
            'p',
            { className: 'muted small' },
            `Checked ${ago(new Date(s.at).toISOString())}. `,
            link(
              'Check again',
              guard(async () => show(await scanSite(() => {}))),
            ),
            broken.length ? ' · ' : '',
            broken.length ? link('Fix on Pages', () => ((pagesUi.filter = 'broken'), open('Pages'))) : '',
          ),
        );
      };
      if (scan) show(scan);
      else
        body.append(
          el('p', {
            className: 'muted',
            textContent:
              'Follow every link on your site to find pages that do not open, and pictures, headings and links that need attention.',
          }),
          button(
            'Check the site',
            guard(async () => {
              body.replaceChildren(el('p', { className: 'muted', textContent: 'Reading your site’s pages…' }));
              show(await scanSite((n) => (body.firstChild.textContent = `Reading your site’s pages… ${n} found`)));
            }),
          ),
        );
      return [body];
    },
    activity() {
      const body = el('div', {}, el('p', { className: 'muted', textContent: 'Loading…' }));
      api('/audit?limit=6')
        .then(({ events }) =>
          body.replaceChildren(
            events.length
              ? el(
                  'ul',
                  { className: 'wlist' },
                  ...events.map((e) =>
                    el(
                      'li',
                      {},
                      el(
                        'span',
                        {},
                        el('strong', { textContent: e.by }),
                        ` ${e.action} `,
                        e.target ? el('span', { className: 'meta', textContent: e.target }) : '',
                      ),
                      el('span', { className: 'meta', textContent: ago(e.at) }),
                    ),
                  ),
                )
              : el('p', { className: 'muted', textContent: 'Nothing has happened yet.' }),
            el(
              'p',
              { className: 'muted small' },
              link('All activity', () => open('Activity')),
            ),
          ),
        )
        .catch((e) => body.replaceChildren(el('p', { className: 'muted', textContent: e.message })));
      return [body];
    },
    updates() {
      const lines = [el('p', {}, 'You have version ', el('strong', { textContent: data.version }), '.')];
      if (!data.updateCheck)
        lines.push(
          el(
            'p',
            { className: 'muted small' },
            'To hear about new versions here, add ',
            el('code', { textContent: 'updateCheck: true' }),
            ' to the site’s Contentment options. It asks npm twice a day.',
          ),
        );
      else if (data.newer)
        lines.push(
          el('p', {}, badge(`${data.latest} is out`, 'warn')),
          el(
            'p',
            { className: 'muted small' },
            'Ask whoever looks after the site to read the upgrade notes, back up, then run ',
            el('code', { textContent: 'npm install contentment@latest' }),
            '.',
          ),
          el(
            'p',
            { className: 'small' },
            el('a', {
              href: 'https://github.com/devotion-software/contentment/blob/main/docs/upgrading.md',
              target: '_blank',
              rel: 'noopener noreferrer',
              textContent: `How to upgrade to ${data.latest} ↗`,
            }),
          ),
        );
      else
        lines.push(
          el('p', {
            className: 'muted small',
            textContent: data.latest ? 'This is the newest version.' : 'Could not find out the newest version just now.',
          }),
        );
      return lines;
    },
  };

  let dragged = null;
  const move = (i, j) => {
    if (j < 0 || j >= layout.length || i === j) return;
    const [w] = layout.splice(i, 1);
    layout.splice(j, 0, w);
    draw();
    save();
  };
  const tools = (w, i) =>
    el(
      'div',
      { className: 'wtools' },
      el('span', { className: 'grip', ariaHidden: 'true', textContent: '⠿' }),
      el('button', {
        type: 'button',
        className: 'icon',
        textContent: '↑',
        ariaLabel: `Move ${WIDGET_INFO[w.id][0]} earlier`,
        disabled: i === 0,
        onclick: () => move(i, i - 1),
      }),
      el('button', {
        type: 'button',
        className: 'icon',
        textContent: '↓',
        ariaLabel: `Move ${WIDGET_INFO[w.id][0]} later`,
        disabled: i === layout.length - 1,
        onclick: () => move(i, i + 1),
      }),
      (() => {
        const s = el('select', { ariaLabel: `Size of ${WIDGET_INFO[w.id][0]}` });
        s.append(
          ...[
            ['small', 'Small'],
            ['medium', 'Medium'],
            ['large', 'Wide'],
          ].map(([v, t]) => el('option', { value: v, textContent: t, selected: w.size === v })),
        );
        s.onchange = () => {
          w.size = s.value;
          draw();
          save();
        };
        return s;
      })(),
      el('button', {
        type: 'button',
        textContent: 'Hide',
        onclick: () => {
          w.hidden = true;
          draw();
          save();
        },
      }),
    );
  function draw() {
    grid.classList.toggle('editing', editing);
    reset.hidden = !editing;
    const shown = layout.filter((w) => !w.hidden);
    grid.replaceChildren(
      ...shown.map((w) => {
        const i = layout.indexOf(w);
        const card = el(
          'section',
          { className: `card widget w-${w.size}`, ariaLabel: WIDGET_INFO[w.id][0] },
          el('div', { className: 'whead' }, el('h2', { textContent: WIDGET_INFO[w.id][0] }), editing ? tools(w, i) : null),
          ...BODIES[w.id]().filter(Boolean),
        );
        if (editing) {
          card.draggable = true;
          card.ondragstart = (e) => {
            dragged = i;
            e.dataTransfer.effectAllowed = 'move';
            card.classList.add('dragging');
          };
          card.ondragend = () => card.classList.remove('dragging');
          card.ondragover = (e) => {
            if (dragged === null) return;
            e.preventDefault();
            card.classList.add('drop-here');
          };
          card.ondragleave = () => card.classList.remove('drop-here');
          card.ondrop = (e) => {
            e.preventDefault();
            const from = dragged;
            dragged = null;
            move(from, i);
          };
        }
        return card;
      }),
    );
    const hidden = layout.filter((w) => w.hidden);
    hiddenBox.replaceChildren(
      ...(editing && hidden.length
        ? [
            el('span', { className: 'muted', textContent: 'Hidden: ' }),
            ...hidden.map((w) =>
              button(`+ ${WIDGET_INFO[w.id][0]}`, () => {
                w.hidden = false;
                draw();
                save();
              }),
            ),
          ]
        : []),
    );
    if (!shown.length && !editing)
      grid.append(el('p', { className: 'muted', textContent: 'Every widget is hidden. Choose Customise to show some.' }));
  }
  draw();
  // While visitors get a maintenance or coming-soon page, say so: signed-in people see the site as usual.
  const closed =
    me.closed && me.closed !== 'off'
      ? el(
          'p',
          { className: 'home-closed', role: 'status' },
          el('strong', { textContent: me.closed === 'soon' ? 'Visitors see a “coming soon” page.' : 'Visitors see a “back soon” page.' }),
          ' You see the site as usual because you are signed in. ',
          me.user.role === 'admin'
            ? el('a', { href: `${me.admin}/settings`, textContent: 'Change it in Settings' })
            : 'An admin can change it in Settings.',
        )
      : null;
  return [
    head(firstName ? `Hello, ${firstName}` : 'Home', editing ? '' : 'What needs doing on your site.', reset, customise),
    closed,
    notice,
    hiddenBox,
    grid,
  ];
}
