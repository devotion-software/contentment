// The Pages screen's detail of one page: where it is, its layout and its links, and broken links.
import { canPublish } from './access.js';
import { open, openItem } from './app.js';
import { guard, icon, statusBadge } from './base.js';
import { collections } from './data.js';
import { archive, removeItem } from './items.js';
import { editPageHere, redrawPages } from './page-list.js';
import { TYPES, hideControls, pagesUi } from './pages.js';
import { button, el } from '../shared/ui.js';

/** The chosen page: where it is, buttons, counts, its layout drawn as blocks, and its links both ways. */
export function pageDetail(site, p, choose) {
  if (!p) return [el('p', { className: 'muted', textContent: 'Choose a page.' })];
  const trail = [];
  for (let up = p.parent && site.byPath.get(p.parent); up; up = up.parent && site.byPath.get(up.parent)) trail.unshift(up);
  const crumb = (q) => {
    const b = el('button', { type: 'button', className: 'linklike', textContent: q.name });
    b.onclick = () => choose(q.path);
    return b;
  };
  const stat = (label, n) => el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: String(n) }));
  const block = (part) => {
    if (part.kind === 'heading')
      return el(
        'div',
        { className: `blk t-heading ${part.level.toLowerCase()}` },
        el('span', { className: 'what', textContent: part.text }),
        el('span', { className: 'kind', textContent: 'Heading' }),
      );
    if (part.kind === 'list' || part.kind === 'item') {
      const c = collections.find((x) => x.name === part.name);
      const go = c
        ? (() => {
            const b = el('button', { type: 'button', className: 'linklike', textContent: c.label });
            b.onclick = guard(() => open(`collection:${c.name}`));
            return b;
          })()
        : el('span', { textContent: part.name });
      const tiles =
        part.kind === 'list'
          ? el('span', { className: 'tiles' }, ...Array.from({ length: Math.min(4, part.count) }, () => el('span')))
          : null;
      return el(
        'div',
        { className: 'blk t-list' },
        el('span', { className: 'what' }, el('span', {}, part.kind === 'item' ? 'One item from ' : '', go), tiles),
        el('span', { className: 'kind', textContent: part.kind === 'item' ? 'Item' : `List of ${part.count}` }),
      );
    }
    const e = site.entries.get(part.key);
    const text = part.type === 'image' ? `Picture: ${part.alt || 'no description'}` : part.text || '(empty)';
    return el(
      'div',
      { className: `blk t-${part.type}`, title: part.key },
      el('span', { className: 'what' }, el('span', { className: 'clip', textContent: text }), e?.mine ? statusBadge(e) : null),
      el('span', { className: 'kind', textContent: TYPES[part.type] ?? part.type }),
    );
  };
  const chips = (paths) => {
    const list = el('div', { className: 'chips' });
    const show = (all) => {
      const cut = all ? paths : paths.slice(0, 6);
      list.replaceChildren(
        ...cut.map((path) => {
          const q = site.byPath.get(path);
          const b = el('button', { type: 'button', className: 'chip', textContent: q?.name ?? path, title: path });
          b.onclick = () => choose(path);
          return b;
        }),
      );
      if (!all && paths.length > 6) {
        const more = el('button', { type: 'button', className: 'linklike', textContent: `+${paths.length - 6} more` });
        more.onclick = () => show(true);
        list.append(more);
      }
      if (!paths.length) list.append(el('span', { className: 'muted', textContent: 'None' }));
    };
    show(false);
    return list;
  };
  return [
    // Top-level pages have no trail, and no empty line for one.
    trail.length
      ? el('div', { className: 'crumbs' }, ...trail.flatMap((q) => [crumb(q), el('span', { textContent: ' / ', ariaHidden: 'true' })]))
      : null,
    el('h2', { textContent: p.name }),
    el('code', { className: 'muted', textContent: p.path }),
    el(
      'div',
      { className: 'actions' },
      // Two ways for every page: on the page itself, or here (a page made here opens its editor, with its
      // address and description; the site's own pages list their editable parts).
      el('a', { className: 'button primary', href: `${p.path}#cms-edit` }, icon('edit', 16), 'Edit on page'),
      button(
        'Edit here',
        guard(() => (p.made ? openItem(site.madeIn, p.made.id) : editPageHere(site, p))),
      ),
      el('a', { className: 'button', href: p.path, target: '_blank', rel: 'noopener' }, 'View ', icon('ext', 14)),
    ),
    // Pages made in the dashboard can be archived or deleted here; the site's own pages live in its code.
    p.made
      ? el(
          'div',
          { className: 'actions' },
          canPublish
            ? button(
                'Archive',
                guard(async () => (await archive(site.madeIn, p.made)) && redrawPages()),
              )
            : null,
          button(
            'Delete',
            guard(async () => (await removeItem(site.madeIn, p.made)) && redrawPages()),
            'danger',
          ),
        )
      : hideControls(p),
    p.waiting
      ? el('p', {
          className: 'note warn',
          textContent: `${p.waiting} ${p.waiting === 1 ? 'change' : 'changes'} on this page not published yet.`,
        })
      : null,
    el('dl', { className: 'stats' }, stat('Editable', p.keys.length), stat('Linked from', p.from.length), stat('Links to', p.to.length)),
    p.problems?.length ? el('h3', { textContent: `Content problems ${p.problems.length}` }) : null,
    p.problems?.length ? problemList(p.problems) : null,
    el('h3', { textContent: 'Layout' }),
    p.parts.length
      ? el('div', { className: 'blocks' }, ...layoutBlocks(p.parts, site.everywhere, block))
      : el('p', {
          className: 'muted',
          textContent: 'Nothing editable was found. Pages built in the browser by scripts can show nothing here and still be editable.',
        }),
    el('h3', { textContent: `Linked from ${p.from.length}` }),
    chips(p.from),
    el('h3', { textContent: `Links to ${p.to.length}` }),
    chips(p.to),
  ].filter(Boolean);
}

/** The page's blocks, with each run of areas found on most pages folded into one. */
export function layoutBlocks(parts, everywhere, block) {
  const out = [];
  let run = [];
  const flush = () => {
    if (!run.length) return;
    const keys = [...new Set(run.map((x) => x.key))];
    const box = el(
      'details',
      { className: 'blk-fold' },
      el(
        'summary',
        {},
        el('span', { className: 'what', textContent: `${keys.length} ${keys.length === 1 ? 'area' : 'areas'} found on most pages` }),
        el('span', { className: 'kind', textContent: 'Site-wide' }),
      ),
      el('div', { className: 'blocks' }, ...run.map(block)),
    );
    out.push(box);
    run = [];
  };
  for (const part of parts) {
    if (part.kind === 'area' && everywhere.has(part.key)) run.push(part);
    else if (part.kind === 'heading' && run.length) run.push(part);
    else {
      flush();
      out.push(block(part));
    }
  }
  flush();
  return out;
}

export function brokenLinks(site, choose) {
  const go = (path) => {
    const b = el('button', { type: 'button', className: 'linklike', textContent: site.byPath.get(path)?.name ?? path });
    b.onclick = () => {
      pagesUi.filter = 'all';
      choose(path, false);
      open('Pages');
    };
    return b;
  };
  return el(
    'section',
    { className: 'card' },
    el('h3', { textContent: 'Links that lead nowhere' }),
    site.broken.length
      ? el(
          'ul',
          { className: 'broken' },
          ...site.broken.map((b) =>
            el(
              'li',
              {},
              el('code', { textContent: b.path }),
              ` (${b.status > 0 ? b.status : 'did not open'}) linked from `,
              ...b.from.flatMap((p, i) => [i ? ', ' : '', go(p)]),
            ),
          ),
        )
      : el('p', { className: 'muted', textContent: 'Every link between your pages opens a page.' }),
  );
}

const problemList = (problems) => el('ul', { className: 'problems' }, ...problems.map((x) => el('li', { textContent: x.text })));

/** Pages whose content has problems (pictures without descriptions, skipped headings...), each with what was found. */
export function contentHealth(site, choose) {
  const withProblems = site.pages.filter((p) => p.problems?.length);
  const go = (p) => {
    const b = el('button', { type: 'button', className: 'linklike', textContent: p.name });
    b.onclick = () => {
      pagesUi.filter = 'all';
      choose(p.path, false);
      open('Pages');
    };
    return b;
  };
  return el(
    'section',
    { className: 'card content-health' },
    el('h3', { textContent: 'Content problems' }),
    el('p', {
      className: 'muted',
      textContent:
        'Pictures without a description, headings that skip a level, links with no words and very long paragraphs: they make pages harder to read, for everyone and for people using screen readers.',
    }),
    withProblems.length
      ? el(
          'div',
          {},
          ...withProblems.map((p) =>
            el(
              'div',
              { className: 'health-page' },
              el('h4', {}, go(p), ' ', el('code', { className: 'muted', textContent: p.path })),
              problemList(p.problems),
            ),
          ),
        )
      : el('p', { className: 'muted', textContent: 'No problems found on your pages.' }),
  );
}
