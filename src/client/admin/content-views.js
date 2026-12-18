// Screens: Forms, Code, Home, Pages, Text content and SEO.
import { open } from './app.js';
import { guard, head, input, toast } from './base.js';
import { codeView } from './code.js';
import { isSeo } from './drafts.js';
import { entryList } from './entries.js';
import { formsList } from './forms.js';
import { homeView } from './home.js';
import { commonSuffix } from './page-list.js';
import { SCAN_KEY, label, pagesView, scanSite } from './pages.js';
import { api } from '../shared/api.js';
import { checklist, editSeo, gradeLabel, pageFacts, pathOfSeoKey, seoKey } from '../shared/seo.js';
import { checkPage, grade, problems } from '../shared/seocheck.js';
import { button, el } from '../shared/ui.js';

export const contentViews = {
  async Forms() {
    return formsList();
  },
  async Code() {
    return codeView();
  },

  async Home() {
    return homeView();
  },

  async Pages() {
    return pagesView();
  },

  async Content() {
    return entryList(
      'Content',
      (e) => !isSeo(e) && e.type !== 'image' && !e.key.startsWith('block:'),
      'Nothing yet. Text appears here once someone changes it: open a page and choose “Edit page”.',
      [
        head(
          'Text content',
          'Every piece of page text that has been changed at least once. Pictures are changed on the page itself; see Pages for everything each page holds.',
          el('a', { className: 'button', href: '/', textContent: 'Open the site ↗' }),
        ),
      ],
    );
  },

  async SEO() {
    const entries = await api('/entries');
    const all = new Set(entries.map((e) => e.key));
    const keywords = new Map(
      entries.filter((e) => e.type === 'seo' && e.value?.keyword).map((e) => [pathOfSeoKey(e.key), e.value.keyword]),
    );
    const create = async (key) => {
      const value = await editSeo(undefined, `SEO: ${label(key)}`, { path: pathOfSeoKey(key) });
      if (!value) return;
      await api('/entries/' + encodeURIComponent(key), { method: 'PUT', body: { type: 'seo', value, rev: 0 } });
      await open('SEO');
      toast('Draft saved.');
    };
    const path = input({ placeholder: '/about', ariaLabel: 'Page address' });
    const add = el(
      'form',
      { className: 'card' },
      el('h2', { className: 'sub', textContent: 'Add settings for a page' }),
      el('p', { textContent: 'The title and description search engines and social apps show for one address.' }),
      el('div', { className: 'toolbar' }, path, el('button', { textContent: 'Add page' })),
    );
    path.style.cssText = 'flex:1 1 220px;width:auto;margin:0';
    add.onsubmit = guard(async () => {
      const key = path.value.startsWith('/') && seoKey(path.value);
      if (!key) throw new Error('Enter a path such as /about');
      if (all.has(key)) throw new Error('That page already has settings below');
      await create(key);
    });
    // Every page of the site, not only those with settings: the rest use the site defaults until given their own.
    const others = el(
      'section',
      { className: 'card seo-pages' },
      el('h2', { className: 'sub', textContent: 'Pages using the site defaults' }),
      el('p', { className: 'muted', textContent: 'Reading your site’s pages…' }),
    );
    const scanned = (async () => {
      let scan;
      try {
        scan = JSON.parse(sessionStorage.getItem(SCAN_KEY));
      } catch {
        /* read again */
      }
      return scan ?? (await scanSite(() => {}));
    })();
    // The checklist for every page: read on request, as it fetches each page again.
    const checks = el(
      'section',
      { className: 'card seo-checklist' },
      el('h2', { className: 'sub', textContent: 'Checklist' }),
      el('p', {
        className: 'muted',
        textContent:
          'Checks each published page the way search engines read it: title and description lengths, headings, picture descriptions, hidden pages and any focus keyword.',
      }),
    );
    const run = button(
      'Check every page',
      guard(async () => {
        run.disabled = true;
        const status = el('p', { className: 'muted', role: 'status', textContent: 'Reading pages…' });
        checks.append(status);
        const scan = await scanned;
        const paths = scan.pages.filter((p) => p.status === 200 && !p.movedTo).map((p) => p.path);
        const facts = [];
        for (let i = 0; i < paths.length; i += 4) {
          facts.push(...(await Promise.all(paths.slice(i, i + 4).map(pageFacts))).filter(Boolean));
          status.textContent = `Reading pages… ${Math.min(i + 4, paths.length)} of ${paths.length}`;
        }
        const rows = facts
          .map((f) => ({ f, c: checkPage(f, { keyword: keywords.get(f.path.split('?')[0]) ?? '', others: facts }) }))
          .sort((a, b) => problems(b.c).length - problems(a.c).length || a.f.path.localeCompare(b.f.path));
        const counts = { good: 0, warn: 0, bad: 0 };
        for (const r of rows) counts[grade(r.c)]++;
        status.textContent = `${rows.length} pages: ${counts.bad} need work, ${counts.warn} could be better, ${counts.good} good.`;
        checks.append(
          ...rows.map(({ f, c }) => {
            const n = problems(c).length;
            return el(
              'details',
              { className: `seo-page ${grade(c)}` },
              el(
                'summary',
                {},
                el('strong', { textContent: f.title || f.path }),
                ' ',
                el('code', { textContent: f.path }),
                el('span', { className: 'muted', textContent: ` · ${gradeLabel(c)}${n ? ` (${n} to look at)` : ''}` }),
              ),
              checklist(c),
            );
          }),
        );
        run.remove();
      }),
    );
    checks.append(run);
    (async () => {
      const scan = await scanned;
      const pages = scan.pages
        .filter((p) => p.status === 200 && !p.movedTo && !p.path.includes('?'))
        // Item pages take their settings from the item (its collection's SEO fields).
        .filter((p) => !p.parts.some((x) => x.kind === 'item'))
        .filter((p) => !all.has(seoKey(p.path)))
        .sort((a, b) => a.path.localeCompare(b.path));
      // " | Site name" at the end of every title is left out, as on the Pages screen.
      const shared = commonSuffix(scan.pages.map((p) => p.title));
      const nameOf = (p) =>
        p.path === '/' ? 'Home' : (shared && p.title?.endsWith(shared) ? p.title.slice(0, -shared.length) : p.title)?.trim() || p.path;
      const rows = pages.map((p) =>
        el(
          'div',
          { className: 'seo-row' },
          el('span', { className: 'what' }, el('strong', { textContent: nameOf(p) }), el('code', { textContent: p.path })),
          button(
            'Set up',
            guard(() => create(seoKey(p.path))),
          ),
        ),
      );
      others.replaceChildren(
        el('h2', { className: 'sub', textContent: `Pages using the site defaults (${pages.length})` }),
        el('p', {
          className: 'muted',
          textContent: pages.length
            ? 'These pages have no settings of their own: search engines see the site defaults and the page’s own title. Pages for collection items use the item’s settings.'
            : 'Every page has its own settings.',
        }),
        ...rows,
      );
    })().catch((e) => {
      others.replaceChildren(el('p', { className: 'muted', textContent: `Could not read your site’s pages: ${e.message}` }));
    });
    add.querySelector('h2').textContent = 'Another address';
    add.querySelector('p').textContent = 'For a page not listed here, such as one no other page links to.';
    return [
      ...(await entryList('SEO', isSeo, 'No page settings yet.', [
        head(
          'Search and sharing',
          'How your pages look in search results and when shared.',
          all.has('seo-default')
            ? null
            : button(
                'Set site defaults',
                guard(() => create('seo-default')),
                'primary',
              ),
        ),
      ])),
      checks,
      others,
      add,
    ];
  },
};
