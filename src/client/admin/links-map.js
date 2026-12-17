// The Pages screen's links map.
import { icon } from './base.js';
import { matches } from './page-list.js';
import { pagesUi } from './pages.js';
import { el } from '../shared/ui.js';

/** The links map: Home in the middle, sections around it and their pages around them, lines for links. */
export function linksMap(site, choose) {
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs = {}, ...kids) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    n.append(...kids.filter(Boolean));
    return n;
  };
  const shown = site.pages.filter((p) => (pagesUi.items || !p.grouped) && matches(p));
  const visible = new Set(shown.map((p) => p.path));
  // Place pages: one in the middle, its children on a ring, theirs on arcs beyond.
  const pos = new Map();
  const center = site.byPath.get('/') && visible.has('/') ? site.byPath.get('/') : shown[0];
  const W = 1000;
  const H = 760;
  if (center) pos.set(center.path, { x: W / 2, y: H / 2, a: 0, level: 0 });
  const firstRing = shown.filter((p) => p !== center && (p.parent === center?.path || !p.parent || !visible.has(p.parent)));
  const weight = (p) => 1 + p.children.filter((c) => visible.has(c.path)).length * 0.35;
  const total = firstRing.reduce((n, p) => n + weight(p), 0) || 1;
  const R1 = firstRing.length > 12 ? 250 : 200;
  let at = -Math.PI / 2;
  for (const p of firstRing) {
    const span = (weight(p) / total) * Math.PI * 2;
    const a = at + span / 2;
    at += span;
    pos.set(p.path, { x: W / 2 + R1 * Math.cos(a), y: H / 2 + R1 * Math.sin(a), a, span, level: 1 });
  }
  const placeKids = (p, level) => {
    const me = pos.get(p.path);
    const kids = p.children.filter((c) => visible.has(c.path) && !pos.has(c.path));
    if (!kids.length) return;
    const spread = Math.min(Math.PI * 1.1, Math.max(0.6, (me.span ?? 1) * 0.95, kids.length * 0.2));
    const r = 70 + Math.min(60, kids.length * 4);
    kids.forEach((c, i) => {
      const t = kids.length === 1 ? 0 : -spread / 2 + (i * spread) / (kids.length - 1);
      const a = me.a + t;
      pos.set(c.path, { x: me.x + r * Math.cos(a), y: me.y + r * Math.sin(a), a, span: spread / kids.length, level });
      placeKids(c, level + 1);
    });
  };
  for (const p of firstRing) placeKids(p, 2);
  // Anything not placed yet (deeper than the tree reaches) goes on an outer ring.
  const rest = shown.filter((p) => !pos.has(p.path));
  rest.forEach((p, i) => {
    const a = (i / rest.length) * Math.PI * 2;
    pos.set(p.path, { x: W / 2 + (R1 + 230) * Math.cos(a), y: H / 2 + (R1 + 230) * Math.sin(a), a, level: 3 });
  });

  const sel = pagesUi.selected;
  const near = new Set([sel, ...(site.byPath.get(sel)?.to ?? []), ...(site.byPath.get(sel)?.from ?? [])]);
  // Menu links (to pages most pages link to) would join everything to everything: drawn only for the chosen page.
  const menu = new Set(site.pages.filter((p) => p.from.length >= Math.max(3, site.pages.length * 0.6)).map((p) => p.path));
  const size = (p) => (p === center ? 26 : pos.get(p.path).level === 1 ? 15 : 7) + Math.min(6, Math.sqrt(p.from.length));
  const lines = svgEl('g');
  const hot = svgEl('g');
  const pairs = new Map();
  for (const p of shown)
    for (const l of p.to) {
      if (!visible.has(l) || l === p.path) continue;
      const [x, y] = [p.path, l].sort();
      const pair = pairs.get(`${x}\n${y}`) ?? { x, y, xy: false, yx: false };
      if (p.path === x) pair.xy = true;
      else pair.yx = true;
      pairs.set(`${x}\n${y}`, pair);
    }
  // Other links are plain, straight and quiet. The chosen page's links are coloured by direction (out: it links
  // there; in: that page links to it) with a small chevron halfway along, so nothing piles up at the dots. A link
  // both ways is two gently curved lines, one each way, bending apart.
  const edge = (from, to, bend, cls, head) => {
    const a = pos.get(from);
    const b = pos.get(to);
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ra = size(site.byPath.get(from)) + 3;
    const rb = size(site.byPath.get(to)) + 3;
    if (d <= ra + rb + 4) return null;
    // The curve's control point sits off the middle, to one side of the direction of travel.
    const cx = (a.x + b.x) / 2 - ((b.y - a.y) / d) * bend * d;
    const cy = (a.y + b.y) / 2 + ((b.x - a.x) / d) * bend * d;
    const toward = (p, r) => {
      const l = Math.hypot(cx - p.x, cy - p.y) || 1;
      return [p.x + ((cx - p.x) / l) * r, p.y + ((cy - p.y) / l) * r];
    };
    const [sx, sy] = toward(a, ra);
    const [ex, ey] = toward(b, rb);
    const g = svgEl('g', { class: cls });
    g.append(svgEl('path', { d: `M${sx} ${sy} Q${cx} ${cy} ${ex} ${ey}` }));
    if (head) {
      // Halfway along the curve, pointing the way it goes.
      const mx = 0.25 * sx + 0.5 * cx + 0.25 * ex;
      const my = 0.25 * sy + 0.5 * cy + 0.25 * ey;
      const deg = (Math.atan2(ey - sy, ex - sx) * 180) / Math.PI;
      g.append(svgEl('path', { class: 'head', d: 'M-4 -4 L1.5 0 L-4 4', transform: `translate(${mx} ${my}) rotate(${deg})` }));
    }
    return g;
  };
  for (const { x, y, xy, yx } of pairs.values()) {
    const lit = x === sel || y === sel;
    if (!lit && (menu.has(x) || menu.has(y)) && !(site.byPath.get(y)?.parent === x || site.byPath.get(x)?.parent === y)) continue;
    if (!lit) {
      const line = edge(x, y, 0, 'edge', false);
      if (line) lines.append(line);
      continue;
    }
    const both = xy && yx;
    for (const [from, to] of [xy && [x, y], yx && [y, x]].filter(Boolean)) {
      const line = edge(from, to, both ? 0.12 : 0.06, `edge lit ${from === sel ? 'out' : 'in'}`, true);
      if (line) hot.append(line);
    }
  }
  const dots = svgEl('g');
  const words = svgEl('g');
  for (const p of shown) {
    const { x, y, level, a } = pos.get(p.path);
    const r = size(p);
    const classes = [
      'dot',
      p === center ? 'home' : '',
      p.path === sel ? 'on' : '',
      p.orphan ? 'orphan' : '',
      near.has(p.path) ? 'near' : '',
    ];
    const g = svgEl('g', {
      class: classes.join(' '),
      tabindex: '0',
      role: 'button',
      'aria-label': `${p.name}, ${p.path}${p.waiting ? `, ${p.waiting} not published` : ''}`,
    });
    g.append(svgEl('title', {}, p.name), svgEl('circle', { cx: x, cy: y, r }));
    if (p.path === sel) g.append(svgEl('circle', { cx: x, cy: y, r: r + 7, class: 'halo' }));
    if (p.waiting) g.append(svgEl('circle', { cx: x + r * 0.72, cy: y - r * 0.72, r: 5.5, class: 'waiting' }));
    // Choosing a page draws the map again, so a second click lands on a new dot: a double click is told by its timing.
    g.onclick = () => {
      const now = Date.now();
      const again = pagesUi.lastClick?.path === p.path && now - pagesUi.lastClick.at < 450;
      pagesUi.lastClick = again ? null : { path: p.path, at: now };
      if (again) location.assign(`${p.path}#cms-edit`);
      else choose(p.path);
    };
    g.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        choose(p.path);
      }
    };
    dots.append(g);
    // Names: always for the middle and the first ring (on the side facing the middle, clear of their own pages),
    // and for the chosen page and the pages under it.
    if (level <= 1 || p.path === sel || p.parent === sel) {
      // Item pages: outwards. Sections: below when their pages fan out sideways, beside when they fan up or down.
      const c = Math.cos(a);
      let dx = 0;
      let dy = 5;
      let anchor = 'middle';
      if (level >= 2) {
        dx = c * (r + 7);
        dy = Math.sin(a) * (r + 7) + 4;
        anchor = c > 0.3 ? 'start' : c < -0.3 ? 'end' : 'middle';
      } else if (level === 1) {
        if (Math.abs(Math.sin(a)) > 0.7) {
          dx = r + 8;
          anchor = 'start';
        } else dy = r + 18;
      }
      const label = svgEl('text', {
        x: x + dx,
        y: y + dy,
        'text-anchor': anchor,
        class: p === center ? 'name home' : level <= 1 ? 'name' : 'name small',
      });
      Object.assign(label.dataset, { x, y, dx, dy });
      label.textContent = p.name.length > 28 ? `${p.name.slice(0, 27)}…` : p.name;
      words.append(label);
    }
  }
  // Pan by dragging, zoom with the wheel or the buttons; the view stays put while choosing pages.
  const fit = () => {
    const xs = [...pos.values()].map((v) => v.x);
    const ys = [...pos.values()].map((v) => v.y);
    const pad = 60;
    const x0 = Math.min(...xs) - pad - 140;
    const y0 = Math.min(...ys) - pad;
    const w = Math.max(...xs) + pad + 140 - x0;
    const h = Math.max(...ys) + pad - y0;
    // Never closer than a whole small site, so one or two pages don't fill the box.
    const W2 = Math.max(w, 700);
    const H2 = Math.max(h, 500);
    return [x0 - (W2 - w) / 2, y0 - (H2 - h) / 2, W2, H2];
  };
  pagesUi.view ??= fit();
  const svg = svgEl(
    'svg',
    { class: 'map', role: 'group', 'aria-label': 'Links between your pages', viewBox: pagesUi.view.join(' ') },
    lines,
    hot,
    dots,
    words,
  );
  // Names keep their size on screen whatever the zoom: their size and offset follow the scale.
  const rescale = () => {
    const box = svg.getBoundingClientRect();
    if (!box.width) return;
    const [, , w, h] = pagesUi.view;
    const k = Math.max(w / box.width, h / box.height);
    words.style.setProperty('--k', k);
    for (const t of words.children) {
      const grow = t.classList.contains('home') ? 1 : Math.max(1, k);
      t.setAttribute('x', Number(t.dataset.x) + Number(t.dataset.dx) * (t.getAttribute('text-anchor') === 'middle' ? 1 : grow));
      t.setAttribute('y', Number(t.dataset.y) + Number(t.dataset.dy) * (t.getAttribute('text-anchor') === 'middle' ? grow : 1));
    }
  };
  new ResizeObserver(rescale).observe(svg);
  const setView = (v) => {
    pagesUi.view = v;
    svg.setAttribute('viewBox', v.join(' '));
    rescale();
  };
  const zoom = (k, cx, cy) => {
    const [x, y, w, h] = pagesUi.view;
    const nw = Math.min(4000, Math.max(200, w * k));
    const nh = (h * nw) / w;
    const fx = cx ?? 0.5;
    const fy = cy ?? 0.5;
    setView([x + (w - nw) * fx, y + (h - nh) * fy, nw, nh]);
  };
  svg.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    },
    { passive: false },
  );
  let drag = null;
  svg.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.dot')) return;
    drag = { x: e.clientX, y: e.clientY, view: pagesUi.view };
    svg.setPointerCapture(e.pointerId);
    svg.classList.add('dragging');
  });
  svg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = svg.getBoundingClientRect();
    const [x, y, w, h] = drag.view;
    const k = Math.max(w / r.width, h / r.height);
    setView([x - (e.clientX - drag.x) * k, y - (e.clientY - drag.y) * k, w, h]);
  });
  const stop = () => {
    drag = null;
    svg.classList.remove('dragging');
  };
  svg.addEventListener('pointerup', stop);
  svg.addEventListener('pointercancel', stop);
  const tool = (ic, label, fn) => {
    const b = el('button', { type: 'button', ariaLabel: label, title: label }, icon(ic, 16));
    b.onclick = fn;
    return b;
  };
  const key = (cls, text) => el('span', {}, el('span', { className: `key ${cls}`, ariaHidden: 'true' }), text);
  return el(
    'section',
    { className: 'card page-map', ariaLabel: 'Links map' },
    el(
      'div',
      { className: 'pg-bar legend' },
      key('out', 'The chosen page links to'),
      key('in', 'Links to the chosen page'),
      key('edge', 'Other links (menu links only for the chosen page)'),
      key('waiting', 'Unpublished changes'),
      key('orphan', 'Nothing links here'),
    ),
    el('p', {
      className: 'muted hint',
      textContent: 'Drag to move · scroll to zoom · click a page to see its links · double-click to edit it',
    }),
    el(
      'div',
      { className: 'map-box' },
      shown.length ? svg : el('p', { className: 'muted pad', textContent: 'No page matches.' }),
      el(
        'div',
        { className: 'map-tools' },
        tool('plus', 'Zoom in', () => zoom(1 / 1.3)),
        tool('minus', 'Zoom out', () => zoom(1.3)),
        tool('fit', 'Show the whole site', () => setView(fit())),
      ),
    ),
  );
}
