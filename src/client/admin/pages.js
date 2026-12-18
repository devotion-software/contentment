// The Pages screen: finding the site's pages (its sitemap and links), and the page list and filters.
import { contentProblems, readContent } from '../shared/health.js';
import { canHide, view } from './access.js';
import { ago, guard, head, icon, input, itemValue, toast } from './base.js';
import { collections } from './data.js';
import { linksMap } from './links-map.js';
import { brokenLinks, contentHealth, pageDetail } from './page-detail.js';
import { startNewPage } from './starters.js';
import { allItems, madePages, pageTree, redrawPages, sitePages } from './page-list.js';
import { me } from './session.js';
import { api } from '../shared/api.js';
import { BASE } from '../shared/env.js';
import { button, confirmBox, el } from '../shared/ui.js';

export const label = (key) =>
  key === 'seo-default' ? 'Site defaults' : key.startsWith('seo:') ? `/${key.slice(4).replaceAll(':', '/')}` : key;
export const SECTION_NAMES = {
  text: 'text',
  image: 'picture',
  columns: 'columns',
  button: 'button',
  quote: 'quote',
  divider: 'divider',
  html: 'HTML',
};
export const TYPES = {
  text: 'Text',
  rich: 'Formatted text',
  image: 'Image',
  link: 'Link',
  sections: 'Sections',
  seo: 'Search and sharing',
};

/**
 * Finds the site's pages the way a visitor would: from the home page, the sitemap and the links between pages, read here
 * in the editor's browser (same site, so it sees what visitors see). Scripts on those pages never run: they are parsed only.
 */
export const SCAN_KEY = 'contentment-pages';
export async function scanSite(progress) {
  const MAX = 200;
  const admin = me.admin || `${BASE}/admin`;
  // ownSite: the address comes from Contentment's own sitemap, whose host (seo.siteUrl) can differ from where the
  // dashboard is open (a development server, a staging copy); its path still names one of this site's pages.
  const pathOf = (href, from, ownSite = false) => {
    let u;
    try {
      u = new URL(href, location.origin + from);
    } catch {
      return null;
    }
    if ((!ownSite && u.origin !== location.origin) || !/^https?:$/.test(u.protocol)) return null;
    const p = u.pathname === '/' ? '/' : u.pathname.replace(/\/+$/, '');
    if (p === admin || p.startsWith(`${BASE}/`) || /\.(?!html?$)[a-z0-9]{1,5}$/i.test(p)) return null;
    // Item pages that take ?slug= keep it; every other query string is the same page.
    return /^\?slug=[\w-]+$/.test(u.search) ? p + u.search : p;
  };
  const queue = ['/'];
  try {
    const locs = async (address) => {
      const r = await fetch(address, { cache: 'no-cache' }); // pages may have been published or archived since
      if (!r.ok) return { index: false, list: [] };
      const text = await r.text();
      return {
        index: text.includes('<sitemapindex'),
        list: [...text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replaceAll('&amp;', '&')),
      };
    };
    const top = await locs('/sitemap.xml');
    // A big site's sitemap is an index of sitemaps (/sitemap-posts-1.xml...): read each, on this site.
    const found = top.index
      ? (
          await Promise.all(
            top.list
              .map((l) => new URL(l).pathname)
              .filter((p) => /^\/sitemap-[\w-]+\.xml$/.test(p))
              .slice(0, 20)
              .map((p) => locs(p).catch(() => ({ list: [] }))),
          )
        ).flatMap((x) => x.list)
      : top.list;
    for (const l of found) queue.push(pathOf(l, '/', true));
  } catch {
    /* no sitemap: links will do */
  }
  // Hidden pages are left out of the sitemap, but are still the site's pages.
  for (const h of await api('/hidden').catch(() => [])) queue.push(h.path);
  const pages = new Map();
  const read = async (path) => {
    const page = { path, title: '', parts: [], links: [], status: 0 };
    pages.set(path, page);
    try {
      const r = await fetch(path, { headers: { accept: 'text/html' }, cache: 'no-cache' });
      page.status = r.status;
      if (r.redirected) page.movedTo = pathOf(r.url, '/');
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('text/html')) return;
      const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
      page.title = doc.title.trim().slice(0, 200);
      // The page's layout: headings and editable areas in reading order, with lists of collection items folded together.
      const inItem = (n) => n.parentElement?.closest('[data-cms-collection], [data-cms-item], [data-cms-of], template');
      for (const n of doc.body?.querySelectorAll('h1, h2, [data-cms], [data-cms-collection], [data-cms-item], [data-cms-of]') ?? []) {
        if (n.closest('template') || inItem(n)) continue;
        const last = page.parts.at(-1);
        if (n.dataset.cms) {
          const type = n.dataset.cmsType || { IMG: 'image', A: 'link' }[n.tagName] || 'text';
          page.parts.push({
            kind: 'area',
            key: n.dataset.cms,
            type,
            text: n.textContent.trim().replace(/\s+/g, ' ').slice(0, 120),
            alt: n.getAttribute('alt') ?? '',
            // What the page shows before anything is saved, to start editing from in the dashboard. Rich HTML is
            // kept as text here and cleaned (cleanHtml) before it is ever shown.
            fallback:
              type === 'image'
                ? { src: n.getAttribute('src') ?? '', alt: n.getAttribute('alt') ?? '' }
                : type === 'link'
                  ? { href: n.getAttribute('href') ?? '', text: n.textContent.trim() }
                  : type === 'rich'
                    ? n.innerHTML.slice(0, 20000)
                    : type === 'text'
                      ? n.textContent.trim().slice(0, 5000)
                      : null,
          });
        } else if (n.dataset.cmsCollection || n.dataset.cmsOf) {
          const name = n.dataset.cmsCollection || n.dataset.cmsOf;
          const count = n.dataset.cmsCollection ? n.querySelectorAll(':scope > :not(template)').length : 1;
          if (n.dataset.cmsOf && last?.kind === 'list' && last.name === name && !last.own) last.count++;
          else page.parts.push({ kind: 'list', name, count, own: !!n.dataset.cmsCollection });
        } else if (n.dataset.cmsItem) page.parts.push({ kind: 'item', name: n.dataset.cmsItem });
        else if (n.textContent.trim())
          page.parts.push({ kind: 'heading', level: n.tagName, text: n.textContent.trim().replace(/\s+/g, ' ').slice(0, 120) });
      }
      const links = new Set();
      for (const a of doc.querySelectorAll('a[href]')) {
        const p = pathOf(a.getAttribute('href'), path);
        if (p && p !== path) links.add(p);
      }
      page.links = [...links];
      queue.push(...page.links);
      // Content health: missing picture descriptions, skipped heading levels, empty links, very long paragraphs.
      page.problems = contentProblems(readContent(doc)).slice(0, 30);
    } catch {
      page.status = page.status || -1;
    }
  };
  const worker = async () => {
    while (pages.size < MAX) {
      const next = queue.shift();
      if (next === undefined) {
        if (busy === 0) return;
        await new Promise((r) => setTimeout(r, 50));
        continue;
      }
      if (!next || pages.has(next)) continue;
      busy++;
      await read(next);
      busy--;
      progress(pages.size);
    }
  };
  let busy = 0;
  await Promise.all([worker(), worker(), worker(), worker()]);
  const result = { at: Date.now(), capped: pages.size >= MAX, pages: [...pages.values()] };
  try {
    sessionStorage.setItem(SCAN_KEY, JSON.stringify(result));
  } catch {
    /* too big to keep: scan again next time */
  }
  return result;
}

// Pages: the site's pages as a tree (nested by address) or as a map of the links between them, with the chosen page's
// layout, links and buttons beside either view. What is shown is kept between visits to the screen.
export const mediaUi = { sort: 'new', kind: 'all', folder: 'all', search: '', selected: new Set(), open: null };
export const pagesUi = {
  mode: 'tree',
  selected: '/',
  filter: 'all',
  search: '',
  open: new Set(['/']),
  items: true,
  view: null,
  lastClick: null,
};

// What the screen last read from the server: texts, pages made here, hidden pages.
let loaded = null;
/** change: applied to what was last read, instead of reading it again (see redrawPages). */
export async function pagesView(rescan = false, change = null) {
  let scan;
  try {
    scan = rescan ? null : JSON.parse(sessionStorage.getItem(SCAN_KEY));
  } catch {
    /* unreadable: scan again */
  }
  if (!scan) {
    const note = el('p', { className: 'muted', textContent: 'Reading your site’s pages…' });
    view.replaceChildren(head('Pages', 'Every page of your site, what can be edited on it and how the pages link to each other.'), note);
    scan = await scanSite((n) => (note.textContent = `Reading your site’s pages… ${n} found`));
  }
  // Pages Contentment serves itself (the pages option), made and archived here.
  const madeIn = collections.find((c) => c.served);
  if (change && loaded) change(loaded);
  else {
    const [list, made, hiddenList] = await Promise.all([api('/entries'), madeIn ? allItems(madeIn) : [], api('/hidden').catch(() => [])]);
    loaded = { entries: new Map(list.map((e) => [e.key, e])), made, hidden: new Map(hiddenList.map((h) => [h.path, h])) };
  }
  const { entries, made, hidden } = loaded;
  const site = sitePages(scan, entries);
  site.made = new Map(made.filter((i) => i.status !== 'unpublished').map((i) => [itemValue(i).path, i]));
  site.madeIn = madeIn;
  for (const p of site.pages) p.hidden = hidden.get(p.path) ?? null;
  for (const p of site.pages) p.made = site.made.get(p.path) ?? null;
  if (!site.byPath.has(pagesUi.selected)) pagesUi.selected = site.pages[0]?.path ?? '/';

  const counts = {
    all: site.pages.length,
    draft: site.pages.filter((p) => p.waiting).length,
    orphan: site.pages.filter((p) => p.orphan).length,
    broken: site.broken.length,
    problems: site.pages.filter((p) => p.problems?.length).length,
  };
  const body = el('div', { className: 'pages-body' });
  const side = el('aside', { className: 'card page-detail', ariaLabel: 'Chosen page' });
  const grip = detailGrip(body, side);
  const draw = () => {
    body.replaceChildren(pagesUi.mode === 'map' ? linksMap(site, choose) : pageTree(site, choose), side);
    side.replaceChildren(grip, ...pageDetail(site, site.byPath.get(pagesUi.selected), choose));
  };
  // Choosing a page redraws the panel, and the chosen row or dot.
  const choose = (path, redraw = true) => {
    pagesUi.selected = path;
    if (redraw) draw();
    else side.replaceChildren(grip, ...pageDetail(site, site.byPath.get(path), choose));
  };

  const seg = (mode, label, ic) => {
    const b = el('button', { type: 'button' }, icon(ic, 16), label);
    b.setAttribute('aria-pressed', String(pagesUi.mode === mode));
    b.onclick = () => {
      pagesUi.mode = mode;
      view.replaceChildren(...build());
    };
    return b;
  };
  const search = input({ type: 'search', placeholder: 'Search pages', ariaLabel: 'Search pages', value: pagesUi.search });
  // Redrawn once typing pauses, not on every key.
  let typing = 0;
  search.oninput = () => {
    pagesUi.search = search.value;
    pagesUi.view = null;
    clearTimeout(typing);
    typing = setTimeout(draw, 150);
  };
  const chip = (key, label) => {
    const b = el(
      'button',
      { type: 'button', className: 'chip' },
      label,
      ' ',
      el('span', { className: 'count', textContent: String(counts[key]) }),
    );
    b.setAttribute('aria-pressed', String(pagesUi.filter === key));
    b.onclick = () => {
      pagesUi.filter = key;
      pagesUi.view = null;
      view.replaceChildren(...build());
    };
    return b;
  };
  const itemsToggle = () => {
    const box = el('input', { type: 'checkbox', checked: pagesUi.items });
    box.onchange = () => {
      pagesUi.items = box.checked;
      pagesUi.view = null;
      draw();
    };
    return el('label', { className: 'check' }, box, 'Show item pages');
  };
  const build = () => {
    const switcher = el(
      'div',
      { className: 'seg', role: 'group', ariaLabel: 'View' },
      seg('tree', 'Tree', 'tree'),
      seg('map', 'Links map', 'graph'),
    );
    const again = button(
      '',
      guard(async () => {
        view.replaceChildren(...(await pagesView(true)));
      }),
    );
    again.append(icon('refresh', 16), 'Scan again');
    draw();
    const newPage = madeIn
      ? (() => {
          const b = button(
            '',
            guard(() => startNewPage(madeIn)),
            'primary',
          );
          b.append(icon('plus', 16), 'New page');
          return b;
        })()
      : null;
    return [
      head(
        'Pages',
        `${counts.all} ${counts.all === 1 ? 'page' : 'pages'}, found by following your site’s links${scan.capped ? ' (stopped at 200)' : ''}. Read ${ago(new Date(scan.at).toISOString())}.`,
        switcher,
        again,
        newPage,
      ),
      made.length ? madePages(made, madeIn, () => pagesView().then((v) => view.replaceChildren(...v))) : null,
      el(
        'div',
        { className: 'toolbar' },
        search,
        chip('all', 'All'),
        chip('draft', 'Not published'),
        chip('orphan', 'Nothing links here'),
        chip('broken', 'Broken links'),
        chip('problems', 'Content problems'),
        pagesUi.mode === 'map' ? itemsToggle() : null,
      ),
      pagesUi.filter === 'broken' ? brokenLinks(site, choose) : pagesUi.filter === 'problems' ? contentHealth(site, choose) : body,
    ].filter(Boolean);
  };
  return build();
}

/** The handle on the page panel's left edge that makes it wider or narrower. The width is kept on this device. */
export function detailGrip(body, side) {
  const KEY = 'contentment:pagesPanel';
  const set = (w) => {
    const max = Math.max(320, body.getBoundingClientRect().width - 360);
    const v = Math.round(Math.min(max, Math.max(280, w)));
    body.style.setProperty('--detail-w', `${v}px`);
    grip.setAttribute('aria-valuenow', String(v));
    localStorage.setItem(KEY, String(v));
  };
  const grip = el('div', {
    className: 'detail-grip',
    role: 'separator',
    tabIndex: 0,
    ariaLabel: 'Panel width',
    title: 'Drag to resize; double-click to reset',
  });
  grip.setAttribute('aria-orientation', 'vertical');
  grip.setAttribute('aria-valuemin', '280');
  const saved = Number(localStorage.getItem(KEY));
  if (saved) body.style.setProperty('--detail-w', `${saved}px`);
  // A focusable separator needs its current value from the start: the panel's width once it is on screen.
  grip.setAttribute('aria-valuenow', String(saved || 360));
  requestAnimationFrame(() => {
    const w = Math.round(side.getBoundingClientRect().width);
    if (w) grip.setAttribute('aria-valuenow', String(w));
  });
  grip.onpointerdown = (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    grip.classList.add('on');
    const right = side.getBoundingClientRect().right;
    grip.onpointermove = (m) => set(right - m.clientX);
    grip.onpointerup = () => {
      grip.classList.remove('on');
      grip.onpointermove = grip.onpointerup = null;
    };
  };
  grip.onkeydown = (e) => {
    const step = e.shiftKey ? 80 : 20;
    if (e.key === 'ArrowLeft') set(side.getBoundingClientRect().width + step);
    else if (e.key === 'ArrowRight') set(side.getBoundingClientRect().width - step);
    else return;
    e.preventDefault();
  };
  grip.ondblclick = () => {
    localStorage.removeItem(KEY);
    body.style.removeProperty('--detail-w');
  };
  return grip;
}

/**
 * The site's own pages (its code or files) cannot be deleted here, but publishers can hide them: visitors then get
 * "page not found" there, while signed-in editors still see the page.
 */
export function hideControls(p) {
  const note = (text) => el('p', { className: 'muted small', textContent: text });
  if (p.hidden)
    return el(
      'div',
      {},
      note('Hidden: visitors get “page not found” here and it is left out of the sitemap. You still see it because you are signed in.'),
      canHide
        ? el(
            'div',
            { className: 'actions' },
            button(
              'Show again',
              guard(async () => {
                await api('/hidden/' + p.hidden.id, { method: 'DELETE' });
                toast('Visitors can see this page again.');
                await redrawPages((d) => d.hidden.delete(p.path));
              }),
            ),
          )
        : null,
    );
  if (!canHide || p.path === '/' || p.path.includes('?')) return null;
  return el(
    'div',
    {},
    el(
      'div',
      { className: 'actions' },
      button(
        'Hide from visitors',
        guard(async () => {
          const ok = await confirmBox(
            `Hide ${p.path} from visitors? They get “page not found” there until you show it again. The page itself is not changed, and links to it from other pages stay.`,
            'Hide',
          );
          if (!ok) return;
          const made = await api('/hidden', { method: 'POST', body: { path: p.path } });
          toast('Hidden from visitors.');
          await redrawPages((d) => d.hidden.set(p.path, made));
        }),
      ),
    ),
    note('This page is part of your site’s code, so it cannot be deleted here, but you can hide it.'),
  );
}
