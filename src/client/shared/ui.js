// The pieces the page editor and the dashboard build their screens from: elements, buttons, dialogs, confirmation
// messages and the busy indicator. Dialogs and the editing bar live in a shadow root, away from the site's CSS.

// ---- Busy indicator: a moving line along the top and a small label, while something is being sent ----------
// Shown only after a moment, so quick saves do not flicker; several at once show the latest label.
export const jobs = [];
export let busyBox = null;
export let busyTimer = 0;
export function working(label) {
  const job = { label };
  jobs.push(job);
  if (busyBox && !busyBox.hidden) drawBusy(true);
  else if (!busyTimer) busyTimer = setTimeout(drawBusy, 250);
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    jobs.splice(jobs.indexOf(job), 1);
    drawBusy(true);
  };
}
export function drawBusy(quiet = false) {
  if (!quiet) busyTimer = 0;
  if (!jobs.length) {
    clearTimeout(busyTimer);
    busyTimer = 0;
    if (busyBox) busyBox.hidden = true;
    return;
  }
  if (quiet && busyTimer) return; // not shown yet: the timer will
  if (!busyBox) {
    busyBox = el(
      'div',
      { className: 'busy', role: 'status' },
      el('span', { className: 'busy-line' }),
      el('span', { className: 'busy-pill' }, el('span', { className: 'spin', ariaHidden: 'true' }), el('span', { className: 'busy-text' })),
    );
    busyBox.setAttribute('aria-live', 'polite');
    root().append(busyBox);
  }
  busyBox.hidden = false;
  busyBox.querySelector('.busy-text').textContent = jobs.at(-1).label;
}

export const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null));
  return n;
};
export const button = (label, onclick, cls = '') => el('button', { type: 'button', textContent: label, onclick, className: cls });

export const UI_CSS = `
    :host, .cms-ui { font: 14px/1.4 system-ui, sans-serif; color: #17202a; }
    .dock { position: fixed; z-index: 2147483002; left: 50%; bottom: 16px; transform: translateX(-50%); display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; justify-content: center; width: max-content; max-width: 96vw; }
    .dock > [hidden] { display: none; }
    .bar { position: relative; display: flex; flex-wrap: wrap; gap: 4px; align-items: center; justify-content: center; width: max-content; max-width: 94vw; padding: 6px; box-sizing: border-box; background: rgba(255, 255, 255, .78); -webkit-backdrop-filter: blur(16px) saturate(1.6); backdrop-filter: blur(16px) saturate(1.6); border: 1px solid rgba(23, 32, 42, .12); border-radius: 14px; box-shadow: 0 10px 34px rgba(16, 24, 40, .22), 0 1px 2px rgba(16, 24, 40, .08); }
    @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) { .bar { background: rgba(255, 255, 255, .96); } }
    .bar .group { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px; }
    .bar .group[hidden] { display: none; }
    .bar .sep { width: 1px; align-self: stretch; margin: 4px 4px; background: rgba(23, 32, 42, .14); }
    .bar .field { padding: 3px 3px 3px 10px; border-radius: 10px; background: rgba(36, 86, 214, .09); }
    .bar .field .what { font-size: 12px; font-weight: 600; color: #2456d6; max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .bar button { display: inline-flex; align-items: center; gap: 6px; border-radius: 9px; }
    .bar button svg { flex: none; }
    .bar button.ghost { border-color: transparent; background: transparent; color: #343a46; }
    .bar button.ghost:hover:not(:disabled) { background: rgba(23, 32, 42, .07); }
    .bar button.quiet { color: #5d6573; }
    .bar button.mode { border-color: #2456d6; color: #2456d6; background: rgba(255, 255, 255, .7); font-weight: 600; }
    .bar button.mode.on { background: #2456d6; color: #fff; }
    .bar button.primary { font-weight: 600; box-shadow: 0 1px 2px rgba(36, 86, 214, .35); }
    .bar button.primary:hover:not(:disabled) { background: #1d47b5; }
    .bar button.outline:hover:not(:disabled) { background: #f3f5f9; }
    .bar button.danger { color: #b3261e; }
    .bar .richtools { order: -1; flex-basis: 100%; justify-content: center; padding: 4px; margin-bottom: 2px; }
    .bar .richtools button { min-width: 30px; justify-content: center; }
    .bar .field button { padding: 4px 9px; font-size: 13px; background: #fff; border-color: rgba(36, 86, 214, .25); }
    .bar .field button.danger:hover { background: #fdecea; }
    .bar .field button[hidden] { display: none; }
    .thumb { display: block; max-height: 72px; max-width: 160px; border-radius: 6px; object-fit: cover; }
    .choice { display: flex; align-items: center; gap: 6px; margin: 6px 0; }
    .choice input { width: auto; margin: 0; }
    button { font: inherit; padding: 6px 11px; border-radius: 7px; border: 1px solid #c8ced8; background: #fff; color: inherit; cursor: pointer; }
    button.primary { background: #2456d6; border-color: #2456d6; color: #fff; }
    button:disabled { background: #f3f4f6; border-color: #e3e6eb; color: #8b919c; cursor: default; }
    button.on { background: #e4ecff; border-color: #2456d6; }
    .msg { position: absolute; left: 50%; bottom: calc(100% + 8px); transform: translateX(-50%); width: max-content; max-width: 90vw; padding: 6px 12px; border-radius: 9px; background: #1a1d23; color: #fff; font-size: 13px; box-shadow: 0 6px 20px #0003; pointer-events: none; }
    .msg:empty { display: none; }
    .msg.error { background: #b3261e; color: #fff; }
    .state { display: inline-flex; align-items: center; gap: 6px; padding: 0 8px 0 6px; font-size: 13px; color: #343a46; white-space: nowrap; }
    .state::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: #1f9d63; flex: none; }
    .state.draft::before { background: #d97706; }
    .state.bad::before { background: #c62828; }
    dialog.wide { width: min(780px, 94vw); }
    .sections { display: grid; gap: 10px; max-height: 52vh; overflow: auto; margin: 10px 0; padding: 2px; }
    .sec { border: 1px solid #d5d9e0; border-radius: 8px; padding: 10px; display: grid; gap: 8px; }
    .sec-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .03em; color: #5d6573; }
    .sec-head button { padding: 3px 8px; font-size: 12px; text-transform: none; }
    .sec-rich { min-height: 3em; padding: 8px; border: 1px solid #c8ced8; border-radius: 6px; background: #fff; overflow-wrap: anywhere; }
    .sec-rich:focus { outline: 2px solid #2456d6; outline-offset: 1px; }
    .sec-cols { display: grid; gap: 8px; }
    .sec-code { width: 100%; font: 13px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; tab-size: 2; }
    .sec-img { max-height: 90px; max-width: 160px; border-radius: 6px; object-fit: cover; }
    .sec-gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 10px; margin: 8px 0; }
    .sec-gallery-item { display: grid; gap: 6px; align-content: start; }
    .sec-table-wrap { overflow-x: auto; margin: 8px 0; }
    .sec-table { border-collapse: collapse; }
    .sec-table td { padding: 2px; }
    .sec-table input { min-width: 110px; margin: 0; }
    .sec-qa { display: grid; gap: 6px; padding: 8px 0; border-top: 1px solid #e4e7ec; }
    .device { position: fixed; inset: 0; z-index: 2147483001; display: flex; flex-direction: column; background: #e7eaef; font: 13px/1.4 system-ui, -apple-system, 'Segoe UI', sans-serif; color: #343a46; }
    .sizebar { padding-right: 12px; column-gap: 10px; }
    .sizebar label { display: inline-flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; color: #343a46; }
    .sizebar label[hidden], .sizebar .muted[hidden] { display: none; }
    /* No taller than the buttons, so the size bar is the same height as the editing bar. */
    .sizebar input { width: 5em; height: 28px; margin: 0; padding: 0 4px 0 8px; box-sizing: border-box; font-size: 13px; }
    .bar .sep[hidden] { display: none; }
    .sizebar .muted { font-size: 13px; color: #5d6573; }
    .bar button[aria-pressed='true'].ghost { background: rgba(36, 86, 214, .1); color: #2456d6; }
    .device-stage { flex: 1; min-height: 0; overflow: auto; display: flex; justify-content: center; padding: 16px 32px 84px; }
    .device-box { position: relative; flex: none; height: 100%; border-radius: 12px; background: #fff; box-shadow: 0 8px 30px rgba(16, 24, 40, .25); }
    .device-box iframe { display: block; width: 100%; height: 100%; border: 0; border-radius: 12px; background: #fff; }
    .device-handle { position: absolute; top: 50%; right: -20px; width: 10px; height: 72px; margin-top: -36px; border-radius: 6px; background: #9aa3ae; cursor: ew-resize; touch-action: none; }
    .device-handle.left { left: -20px; right: auto; }
    .device-handle:hover, .device-handle:focus-visible, .device-handle.dragging { background: #2456d6; outline: none; }
    .device-note { margin: auto; max-width: 28em; padding: 24px; text-align: center; }
    .sec-add { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 10px; }
    dl.answers { display: grid; grid-template-columns: minmax(120px, 34%) minmax(0, 1fr); gap: 8px 16px; margin: 0 0 12px; }
    dl.answers dt { font-weight: 600; color: #5d6573; }
    dl.answers dd { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
    .row.start { justify-content: flex-start; align-items: center; margin-top: 0; }
    .sec-head .row { margin: 0; gap: 4px; }
    .muted { color: #5d6573; margin: 0; }
    .starters { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; margin: 8px 0 16px; }
    .starter { display: flex; flex-direction: column; gap: 4px; }
    .starter-pick { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; text-align: left; padding: 12px; border: 1px solid #d5dbe3; border-radius: 10px; background: #fff; color: #17202a; font: inherit; cursor: pointer; height: 100%; }
    .starter-pick:hover, .starter-pick:focus-visible { border-color: #2456d6; }
    .starter-pick span { color: #3d4652; }
    .starter-pick small { color: #5b6573; }
    .starter .linklike { font: inherit; font-size: 13px; padding: 0; border: 0; background: none; color: #b42318; cursor: pointer; align-self: flex-start; text-decoration: underline; }
    dialog { font: 14px/1.4 system-ui, sans-serif; color: #17202a; background: #fff; border: 0; border-radius: 12px; padding: 18px; width: min(560px, 90vw); max-height: 85vh; box-shadow: 0 20px 60px #0006; }
    dialog::backdrop { background: #0007; }
    dialog h2 { margin: 0 0 12px; font-size: 17px; }
    label { display: block; margin: 10px 0; }
    input, select, textarea { display: block; box-sizing: border-box; width: 100%; margin-top: 4px; font: inherit; padding: 7px; border: 1px solid #c8ced8; border-radius: 7px; background: #fff; color: inherit; }
    .row { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; margin-top: 14px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; margin: 10px 0; }
    .grid button { display: block; overflow: hidden; font-size: 12px; }
    .grid img { width: 100%; height: 80px; object-fit: cover; display: block; }
    .focus-box { margin: 4px 0 10px; }
    .focus-spot { position: relative; display: inline-block; cursor: crosshair; line-height: 0; border-radius: 6px; }
    .focus-spot img { max-width: 100%; max-height: 220px; border-radius: 6px; }
    .focus-spot:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
    .focus-dot { position: absolute; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%; border: 3px solid #fff;
      box-shadow: 0 0 0 2px #111, 0 1px 4px rgba(0,0,0,.5); pointer-events: none; }
    .focus-say { margin: 6px 0; flex: 1; }
    .item { border-top: 1px solid #e4e7ec; padding: 9px 0; display: flex; gap: 10px; align-items: center; justify-content: space-between; }
    .item span { overflow-wrap: anywhere; }
    .item-link { white-space: nowrap; position: fixed; z-index: 2147482999; transform: translateX(-100%); font-size: 12px; font-weight: 600; padding: 4px 10px; background: #0f766e; border-color: #0f766e; color: #fff; box-shadow: 0 2px 8px #0003; }
    .changes { max-height: 45vh; overflow: auto; margin: 4px 0 6px; border-bottom: 1px solid #e4e7ec; }
    .changes small { color: #5d6573; }
    .changes .tag { flex: none; font-weight: 600; color: #8a4a06; background: #fdecd8; border-radius: 20px; padding: 1px 8px; }
    .toasts { position: fixed; z-index: 2147483001; left: 50%; bottom: 84px; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 8px; width: max-content; max-width: 90vw; pointer-events: none; }
    .toast { display: flex; align-items: center; gap: 10px; padding: 12px 18px; border-radius: 10px; background: #1a1d23; color: #fff; font-size: 15px; font-weight: 600; box-shadow: 0 12px 34px #0005; animation: toast-in .2s ease-out; }
    .toast svg { flex: none; color: #7ee2b0; }
    @keyframes toast-in { from { opacity: 0; transform: translateY(10px); } }
    @media (prefers-reduced-motion: reduce) { .toast { animation: none; } }
    .busy[hidden] { display: none; }
    .busy-line { position: fixed; z-index: 2147483002; top: 0; left: 0; right: 0; height: 3px; overflow: hidden; background: rgba(36, 86, 214, .15); pointer-events: none; }
    .busy-line::after { content: ''; position: absolute; top: 0; bottom: 0; width: 35%; background: #2456d6; animation: busy-slide 1.1s ease-in-out infinite; }
    .busy-pill { position: fixed; z-index: 2147483002; top: 10px; right: 12px; display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px 6px 10px; border-radius: 20px; background: #1a1d23; color: #fff; font-size: 13px; font-weight: 600; box-shadow: 0 6px 20px #0004; pointer-events: none; }
    .spin { width: 12px; height: 12px; border: 2px solid rgba(255, 255, 255, .35); border-top-color: #fff; border-radius: 50%; animation: spin .7s linear infinite; }
    @keyframes busy-slide { from { left: -35%; } to { left: 100%; } }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .busy-line::after { animation: none; left: 0; width: 100%; opacity: .6; } .spin { animation-duration: 2s; } }
    :is(.bar, .device) .modes { display: inline-flex; padding: 2px; border-radius: 10px; background: rgba(23, 32, 42, .07); }
    :is(.bar, .device) .modes button { border: 0; background: transparent; padding: 5px 12px; border-radius: 8px; color: #343a46; font-weight: 600; }
    :is(.bar, .device) .modes button[aria-pressed='true'] { background: #fff; color: #2456d6; box-shadow: 0 1px 3px rgba(16, 24, 40, .18); }
    :is(.bar, .device) .modes button:hover:not([aria-pressed='true']) { background: rgba(23, 32, 42, .06); }
    :is(.bar, .device) .modes[hidden] { display: none; }
    .sec-show { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #5d6573; }
    .sec-show label { display: inline-flex; align-items: center; gap: 3px; }
    button.state { border: 0; background: transparent; border-radius: 9px; padding: 5px 9px 5px 8px; font: inherit; font-size: 13px; cursor: pointer; }
    button.state:hover:not(:disabled) { background: rgba(23, 32, 42, .07); text-decoration: underline; text-underline-offset: 3px; }
    button.state:disabled { cursor: default; background: transparent; color: #343a46; }
    dialog:has(.change) { width: min(760px, 94vw); }
    dialog:has(.cropper) { width: min(800px, 96vw); max-height: 94vh; }
    .cropper .tools { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 0 0 10px; }
    .cropper .tools select { width: auto; }
    .cropper .tools .size { margin-left: auto; color: #5b6573; font-size: 13px; font-variant-numeric: tabular-nums; }
    .cropper .stage { position: relative; margin: 0 auto 12px; touch-action: none; user-select: none; overflow: hidden; background: repeating-conic-gradient(#eef0f3 0 25%, #fff 0 50%) 0 0 / 16px 16px; }
    .cropper canvas { display: block; width: 100%; height: 100%; }
    .cropper .crop { position: absolute; box-sizing: border-box; cursor: move; outline: 1px solid #fff; box-shadow: 0 0 0 9999px rgba(15, 20, 28, .55); background: linear-gradient(to right, transparent calc(33.33% - .5px), rgba(255, 255, 255, .5) 0 calc(33.33% + .5px), transparent 0 calc(66.67% - .5px), rgba(255, 255, 255, .5) 0 calc(66.67% + .5px), transparent 0), linear-gradient(to bottom, transparent calc(33.33% - .5px), rgba(255, 255, 255, .5) 0 calc(33.33% + .5px), transparent 0 calc(66.67% - .5px), rgba(255, 255, 255, .5) 0 calc(66.67% + .5px), transparent 0); }
    .cropper .crop:focus-visible { outline: 3px solid #2f6fed; }
    .cropper .h { position: absolute; width: 14px; height: 14px; margin: -7px 0 0 -7px; box-sizing: border-box; background: #fff; border: 1px solid rgba(0, 0, 0, .45); border-radius: 3px; }
    .cropper .h[hidden] { display: none; }
    .change { display: grid; grid-template-columns: auto 1fr auto; gap: 10px; align-items: start; padding: 12px 0; border-top: 1px solid #e4e7ec; }
    .change .pick { margin: 2px 0 0; }
    .seo-report { margin: 12px 0; padding: 10px 12px; border: 1px solid #e4e7ec; border-radius: 8px; font-size: 14px; }
    .seo-report h3 { margin: 0 0 6px; font-size: 14px; }
    .seo-checks { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
    .seo-check { display: grid; grid-template-columns: 18px 1fr; gap: 6px; align-items: start; }
    .seo-check .mark { font-weight: 700; text-align: center; }
    .seo-check.good .mark { color: #12805c; }
    .seo-check.warn .mark { color: #b54708; }
    .seo-check.bad .mark { color: #c01048; }
    .change .pick input { width: auto; margin: 0; }
    .change .title { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; margin-bottom: 8px; overflow-wrap: anywhere; }
    .change .diff { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .change .side { padding: 8px 10px; border-radius: 8px; overflow-wrap: anywhere; min-width: 0; }
    .change .side > small { display: block; font-weight: 600; text-transform: uppercase; letter-spacing: .03em; font-size: 11px; margin-bottom: 4px; }
    .change .before { background: #f3f4f6; color: #4b5563; }
    .change .after { background: #eef3fd; }
    @media (max-width: 560px) { .change .diff { grid-template-columns: 1fr; } }
    button.small { padding: 4px 9px; font-size: 12px; }
    button.danger { color: #b3261e; }
    .when { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin-top: 12px; }
    .when .choice { display: inline-flex; align-items: center; gap: 6px; margin: 0; }
    .when .choice input { width: auto; margin: 0; }
    .when input[type='datetime-local'] { width: auto; margin: 0; }
    .when input:disabled { opacity: .5; }
  `;

// Dialogs and toolbar live in a shadow root so the host site's CSS cannot break them.
export let shadow;
export function root() {
  if (shadow) return shadow;
  const host = el('div', { id: 'contentment-root' });
  document.body.append(host);
  shadow = host.attachShadow({ mode: 'open' });
  shadow.append(el('style', { textContent: UI_CSS }));
  return shadow;
}

/** The bottom of the screen, where the editing bar (and the screen size bar beside it) sit. */
export let dockEl = null;
export function dock() {
  if (!dockEl?.isConnected) dockEl = root().appendChild(el('div', { className: 'dock' }));
  return dockEl;
}

/** A clear confirmation above the editing bar that goes away by itself. */
export let toasts;
export function toast(text) {
  if (!toasts?.isConnected) {
    toasts = el('div', { className: 'toasts', role: 'status' });
    toasts.setAttribute('aria-live', 'polite');
    root().append(toasts);
  }
  const NS = 'http://www.w3.org/2000/svg';
  const tick = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({
    width: 20,
    height: 20,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 2.4,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }))
    tick.setAttribute(k, v);
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', 'M5 12l5 5L20 7');
  tick.append(path);
  const t = el('div', { className: 'toast' }, tick, el('span', { textContent: text }));
  toasts.append(t);
  setTimeout(() => t.remove(), 4500);
}

export let dialogCount = 0;
export function modal(title, build) {
  return new Promise((resolve) => {
    const d = el('dialog');
    const done = (value) => {
      d.close();
      d.remove();
      resolve(value);
    };
    d.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(null);
    });
    // The heading names the dialog for screen readers.
    const heading = el('h2', { id: `contentment-dialog-${++dialogCount}`, textContent: title });
    d.setAttribute('aria-labelledby', heading.id);
    d.append(heading, ...build(done));
    root().append(d);
    d.showModal();
  });
}
export const field = (label, input) => el('label', {}, label, input);
export const confirmBox = (title, ok) =>
  modal(title, (done) => [
    el(
      'div',
      { className: 'row' },
      button('Cancel', () => done(null)),
      button(ok, () => done(true), 'primary'),
    ),
  ]);
