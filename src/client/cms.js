/* Contentment browser client: shows published content to visitors, adds click-to-edit for editors. */
(() => {
  'use strict';
  // Where the CMS lives. currentScript is missing when loaded as a module or added by another script: then a
  // data-cms-base attribute on <html> or the script tag says it, else the default /cms.
  const BASE = (() => {
    const tag = document.currentScript ?? document.querySelector('script[src$="/client.js"], script[src*="/client.js?"]');
    const given = document.documentElement.dataset.cmsBase ?? tag?.dataset.cmsBase;
    if (given) return given.replace(/\/$/, '');
    return tag?.src ? new URL('.', tag.src).pathname.replace(/\/$/, '') : '/cms';
  })();
  const isAdmin = document.documentElement.hasAttribute('data-cms-admin');
  let csrf = null;
  // A preview link (?cms-preview=TOKEN) shows unpublished drafts to whoever holds it.
  // It is taken out of the address bar at once (so it is not shared, bookmarked or sent on as a referrer) and kept
  // for this tab and this page only, so reloading still shows the drafts.
  const PREVIEW = (() => {
    const params = new URLSearchParams(location.search);
    const from = params.get('cms-preview');
    params.delete('cms-preview');
    const page = location.pathname + (params.size ? `?${params}` : '');
    const KEY = 'contentment-preview';
    try {
      if (from) {
        sessionStorage.setItem(KEY, JSON.stringify({ token: from, page }));
        window.history.replaceState(window.history.state, '', page + location.hash);
      }
      const kept = JSON.parse(sessionStorage.getItem(KEY) || 'null');
      return kept?.page === page ? String(kept.token).replace(/[^\w-]/g, '') : '';
    } catch {
      return (from || '').replace(/[^\w-]/g, '');
    }
  })();
  const LANGUAGES = null; // { default, all } when the site has several languages; filled in by the server
  const WIDTHS = []; // picture sizes the server can make; filled in by the server
  const BREAKPOINTS = { phone: 640, tablet: 1024 }; // below phone: a phone; below tablet: a tablet; filled in by the server
  const ALWAYS_CHECK = false; // the server flips this when the host site handles logins

  // Which language this page is in: a /fr/ prefix, else the page's own lang attribute (null: the default language).
  const HERE = (() => {
    if (!LANGUAGES) return { lang: null, path: location.pathname };
    const prefix = LANGUAGES.all.find(
      (l) => l !== LANGUAGES.default && (location.pathname === `/${l}` || location.pathname.startsWith(`/${l}/`)),
    );
    if (prefix) return { lang: prefix, path: location.pathname.slice(prefix.length + 1) || '/' };
    const own = (document.documentElement.lang || '').toLowerCase().split('-')[0];
    return { lang: LANGUAGES.all.includes(own) && own !== LANGUAGES.default ? own : null, path: location.pathname };
  })();
  /** On a page in another language, a link to one of the site's own addresses stays in that language (as the server does). */
  const inLanguage = (href) => {
    const prefix = HERE.lang ? `/${HERE.lang}` : '';
    if (!prefix || !/^\/(?!\/)/.test(href) || href === prefix || href.startsWith(`${prefix}/`)) return href;
    return href === '/' ? prefix : prefix + href;
  };

  /** Same as the server: a plain YYYY-MM-DD is that calendar day anywhere; an unreadable value is shown as stored. */
  function showDate(v) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(v));
    const d = new Date(day ? `${v}T12:00Z` : v);
    return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { timeZone: day ? 'UTC' : undefined }) : String(v);
  }

  /** Smaller copies for our own uploads, if the server can make them. */
  function picture(img, value) {
    if (!value.src) return;
    const ours = WIDTHS.length && /\/media\/[\w-]+\.(png|jpg|webp)$/.test(value.src);
    img.src = value.src;
    // The focal point stays in view when the page crops the picture to fit (object-fit: cover).
    const f = value.focus;
    const ok = (n) => typeof n === 'number' && n >= 0 && n <= 100;
    img.style.objectPosition = f && ok(f.x) && ok(f.y) ? `${f.x}% ${f.y}%` : '';
    if (ours) {
      img.srcset = WIDTHS.map((w) => `${value.src}?w=${w} ${w}w`).join(', ');
      img.sizes ||= '100vw';
    } else img.removeAttribute('srcset');
  }

  /**
   * Calls the API. Changes (anything but GET, or a GET given busy) show the busy indicator while they run; busy names
   * what is happening ("Publishing…"), else it says "Saving…".
   */
  async function api(path, { method = 'GET', body, raw, withHeaders, busy } = {}) {
    const headers = {};
    if (csrf) headers['x-csrf-token'] = csrf;
    if (body !== undefined && !raw) headers['content-type'] = 'application/json';
    const stop = method !== 'GET' || busy ? working(busy ?? (method === 'DELETE' ? 'Deleting…' : 'Saving…')) : null;
    try {
      const res = await fetch(BASE + '/api' + path, {
        method,
        headers,
        body: raw ? body : body && JSON.stringify(body),
        credentials: 'same-origin',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status });
      return withHeaders ? { data, headers: res.headers } : data;
    } finally {
      stop?.();
    }
  }

  // ---- Busy indicator: a moving line along the top and a small label, while something is being sent ----------
  // Shown only after a moment, so quick saves do not flicker; several at once show the latest label.
  const jobs = [];
  let busyBox = null;
  let busyTimer = 0;
  function working(label) {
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
  function drawBusy(quiet = false) {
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
        el(
          'span',
          { className: 'busy-pill' },
          el('span', { className: 'spin', ariaHidden: 'true' }),
          el('span', { className: 'busy-text' }),
        ),
      );
      busyBox.setAttribute('aria-live', 'polite');
      root().append(busyBox);
    }
    busyBox.hidden = false;
    busyBox.querySelector('.busy-text').textContent = jobs.at(-1).label;
  }
  // The server lists which item fields are rich text (sanitised HTML); every other value is shown as text.
  const richOf = (headers) => new Set((headers.get('x-contentment-rich') || '').split(',').filter(Boolean));

  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.filter((k) => k != null));
    return n;
  };
  const button = (label, onclick, cls = '') => el('button', { type: 'button', textContent: label, onclick, className: cls });

  const UI_CSS = `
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
  let shadow;
  function root() {
    if (shadow) return shadow;
    const host = el('div', { id: 'contentment-root' });
    document.body.append(host);
    shadow = host.attachShadow({ mode: 'open' });
    shadow.append(el('style', { textContent: UI_CSS }));
    return shadow;
  }

  /** The bottom of the screen, where the editing bar (and the screen size bar beside it) sit. */
  let dockEl = null;
  function dock() {
    if (!dockEl?.isConnected) dockEl = root().appendChild(el('div', { className: 'dock' }));
    return dockEl;
  }

  /** A clear confirmation above the editing bar that goes away by itself. */
  let toasts;
  function toast(text) {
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

  let dialogCount = 0;
  function modal(title, build) {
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
  const field = (label, input) => el('label', {}, label, input);
  const confirmBox = (title, ok) =>
    modal(title, (done) => [
      el(
        'div',
        { className: 'row' },
        button('Cancel', () => done(null)),
        button(ok, () => done(true), 'primary'),
      ),
    ]);

  /**
   * Sends a file and reports how much has gone (0 to 1). fetch cannot tell, so this uses XMLHttpRequest.
   * Resolves to { status, text }.
   */
  function sendFile(url, { method = 'POST', headers = {}, body, onProgress }) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open(method, url);
      for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
      x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      x.onload = () => resolve({ status: x.status, text: x.responseText });
      x.onerror = () => reject(new Error('The upload was interrupted. Check your connection and try again'));
      x.send(body);
    });
  }

  /** A card in the corner showing a file's upload, with a bar that fills as it goes. */
  function uploadProgress(name) {
    progressStyle();
    const bar = el('span', { className: 'fill' });
    const label = el('span', { className: 'what', textContent: `Uploading ${name}` });
    const pct = el('span', { className: 'pct', textContent: '0%' });
    const card = el(
      'div',
      { className: 'upload-card', role: 'status' },
      el('div', { className: 'line' }, label, pct),
      el('span', { className: 'track' }, bar),
    );
    card.setAttribute('aria-live', 'polite');
    uploads().append(card);
    return {
      set(f) {
        const n = Math.round(Math.max(0, Math.min(1, f)) * 100);
        bar.style.width = `${n}%`;
        pct.textContent = n === 100 ? 'Checking…' : `${n}%`;
      },
      done() {
        card.remove();
      },
    };
  }
  let uploadBox;
  const uploads = () => {
    if (!uploadBox?.isConnected) {
      uploadBox = el('div', { className: 'uploads' });
      root().append(uploadBox);
    }
    return uploadBox;
  };
  let progressStyled = false;
  function progressStyle() {
    if (progressStyled) return;
    progressStyled = true;
    root().append(
      el('style', {
        textContent: `
      .uploads { position: fixed; z-index: 2147483001; right: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 8px; width: min(320px, 90vw); }
      .upload-card { padding: 10px 12px; border-radius: 10px; background: #1a1d23; color: #fff; font: 13px/1.3 system-ui, sans-serif; box-shadow: 0 12px 34px #0005; }
      .upload-card .line { display: flex; gap: 8px; justify-content: space-between; margin-bottom: 7px; }
      .upload-card .what { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .upload-card .pct { flex: none; color: #b8c0cc; font-variant-numeric: tabular-nums; }
      .upload-card .track { display: block; height: 5px; border-radius: 3px; background: #ffffff2e; overflow: hidden; }
      .upload-card .fill { display: block; height: 100%; width: 0; background: #7ee2b0; transition: width .15s; }`,
      }),
    );
  }

  /** Sends a file to the API (POST or PUT), with a progress card. Resolves to the response's JSON. */
  async function apiUpload(path, file, method = 'POST') {
    const shown = uploadProgress(file.name);
    try {
      const res = await sendFile(BASE + '/api' + path, {
        method,
        headers: csrf ? { 'x-csrf-token': csrf } : {},
        body: file,
        onProgress: shown.set,
      });
      let data = {};
      try {
        data = JSON.parse(res.text);
      } catch {
        /* not JSON: reported below */
      }
      if (res.status < 200 || res.status >= 300) throw Object.assign(new Error(data.error || 'Upload failed'), { status: res.status });
      return data;
    } finally {
      shown.done();
    }
  }

  let direct;
  async function upload(file) {
    direct ??= !!(await api('/me')).direct;
    if (!direct) return apiUpload('/media?name=' + encodeURIComponent(file.name), file);
    // The browser sends the file straight to the bucket, then the server checks and files it.
    const shown = uploadProgress(file.name);
    try {
      const t = await api('/media/direct', { method: 'POST', body: { name: file.name, size: file.size } });
      const put = await sendFile(t.url, { method: 'PUT', headers: t.headers, body: file, onProgress: shown.set });
      if (put.status < 200 || put.status >= 300)
        throw new Error('The storage service refused the upload. Its CORS settings may need to allow this site');
      shown.set(1);
      return await api('/media/direct/' + t.id + '/finish', { method: 'POST', body: {} });
    } finally {
      shown.done();
    }
  }

  // ---- Rich-text toolbar, shared by the page editor and the dashboard ------------------
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  /** A YouTube or Vimeo address as the address of its player, or null. The server checks again. */
  function embedUrl(text) {
    let u;
    try {
      u = new URL(text.trim());
    } catch {
      return null;
    }
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.replace(/^www\./, '');
    if (host === 'youtu.be' && /^\/[\w-]{11}$/.test(u.pathname)) return `https://www.youtube-nocookie.com/embed${u.pathname}`;
    if ((host === 'youtube.com' || host === 'm.youtube.com') && /^[\w-]{11}$/.test(u.searchParams.get('v') || ''))
      return `https://www.youtube-nocookie.com/embed/${u.searchParams.get('v')}`;
    const vimeo = host === 'vimeo.com' && /^\/(\d+)$/.exec(u.pathname);
    return vimeo ? `https://player.vimeo.com/video/${vimeo[1]}` : null;
  }

  /**
   * Buttons that format the rich-text box that has the cursor. getBox() returns that box (or null).
   * embeds: show the "Video" button. say(text, isError): where to report problems.
   */
  function richTools(getBox, { embeds = false, say = () => {} } = {}) {
    const keep = (b) => {
      b.onmousedown = (e) => e.preventDefault();
      return b;
    };
    const run = (command, arg) => () => {
      const box = getBox();
      if (box) {
        box.focus();
        document.execCommand(command, false, arg);
      }
    };
    const format = (label, command, arg, title) => {
      const b = keep(button(label, run(command, arg)));
      if (title) {
        b.title = title;
        b.setAttribute('aria-label', title);
      }
      return b;
    };
    const insert = (html) => {
      const box = getBox();
      if (box) {
        box.focus();
        document.execCommand('insertHTML', false, html);
      }
    };
    const link = keep(
      button('Link', async () => {
        const box = getBox();
        const sel = getSelection();
        if (!box || !sel.rangeCount || sel.isCollapsed) return say('Select some text first', true);
        const range = sel.getRangeAt(0).cloneRange();
        const result = await editLink({ text: String(sel) });
        box.focus();
        if (!result?.href) return;
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand('createLink', false, result.href);
      }),
    );
    const image = keep(
      button('Picture', async () => {
        const box = getBox();
        if (!box) return;
        const range = getSelection().rangeCount ? getSelection().getRangeAt(0).cloneRange() : null;
        const picked = await pickImage({ src: '', alt: '' });
        box.focus();
        if (!picked?.src) return;
        if (range) {
          getSelection().removeAllRanges();
          getSelection().addRange(range);
        }
        const caption = await modal('Caption', (done) => {
          const input = el('input', { placeholder: 'Optional caption' });
          return [
            field('Caption', input),
            el(
              'div',
              { className: 'row' },
              button('Insert', () => done(input.value)),
              button('No caption', () => done('')),
            ),
          ];
        });
        if (caption == null) return;
        insert(
          `<figure><img src="${esc(picked.src)}" alt="${esc(picked.alt || '')}">${caption ? `<figcaption>${esc(caption)}</figcaption>` : ''}</figure><p><br></p>`,
        );
      }),
    );
    const table = keep(
      button('Table', () =>
        insert('<table><tbody><tr><th>Heading</th><th>Heading</th></tr><tr><td>Text</td><td>Text</td></tr></tbody></table><p><br></p>'),
      ),
    );
    const video =
      embeds &&
      keep(
        button('Video', async () => {
          const box = getBox();
          if (!box) return;
          const address = await modal('Video', (done) => {
            const input = el('input', { placeholder: 'A YouTube or Vimeo address' });
            return [
              field('Address', input),
              el(
                'div',
                { className: 'row' },
                button('Insert', () => done(input.value)),
                button('Cancel', () => done(null)),
              ),
            ];
          });
          if (address == null) return;
          const src = embedUrl(address);
          if (!src) return say('Only YouTube and Vimeo addresses can be added', true);
          box.focus();
          // Built with the DOM, because the browser's own insertHTML drops frames.
          const frame = el('iframe', { src });
          const p = el('p', {}, frame);
          const sel = getSelection();
          const range = sel.rangeCount && box.contains(sel.anchorNode) ? sel.getRangeAt(0) : null;
          if (range) {
            range.collapse(false);
            range.insertNode(p);
          } else box.append(p);
        }),
      );
    const wrap = el('span', { className: 'richtools' });
    wrap.append(
      format('B', 'bold', null, 'Bold'),
      format('I', 'italic', null, 'Italic'),
      format('H2', 'formatBlock', 'h2', 'H2 heading'),
      format('H3', 'formatBlock', 'h3', 'H3 subheading'),
      format('¶', 'formatBlock', 'p', 'Normal text'),
      format('• List', 'insertUnorderedList'),
      format('1. List', 'insertOrderedList'),
      format('Quote', 'formatBlock', 'blockquote'),
      format('⇤', 'justifyLeft', null, 'Align left'),
      format('↔', 'justifyCenter', null, 'Centre'),
      format('⇥', 'justifyRight', null, 'Align right'),
      link,
      image,
      table,
      ...(video ? [video] : []),
      format('Clear', 'removeFormat', null, 'Clear formatting'),
    );
    return wrap;
  }

  /**
   * Chooses a picture. With { focus: true }, also its focal point: the part kept in view when the page crops the
   * picture to fit. It is set by clicking the preview, or with the arrow keys.
   */
  function pickImage(current, { focus: withFocus = false } = {}) {
    return modal('Image', (done) => {
      const src = el('input', { value: current.src || '' });
      let focus = current.focus ?? null;
      const preview = el('img', { alt: '' });
      const dot = el('span', { className: 'focus-dot' });
      const spot = el('div', { className: 'focus-spot', tabIndex: 0, role: 'button' }, preview, dot);
      const say = el('p', { className: 'muted focus-say' });
      let focusBox = null; // shown once there is a picture
      const drawFocus = () => {
        preview.src = src.value;
        if (focusBox) focusBox.hidden = !src.value;
        dot.hidden = !focus;
        if (focus) Object.assign(dot.style, { left: `${focus.x}%`, top: `${focus.y}%` });
        const where = focus ? `${Math.round(focus.x)}% across, ${Math.round(focus.y)}% down` : 'not set (the middle)';
        spot.ariaLabel = `Focal point: ${where}. Click the picture or use the arrow keys to move it.`;
        say.textContent = `Focal point: ${where}. Click the part of the picture to keep in view when it is cropped.`;
      };
      spot.addEventListener('click', (e) => {
        const r = preview.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const pct = (v) => Math.round(Math.min(100, Math.max(0, v)) * 10) / 10;
        focus = { x: pct(((e.clientX - r.left) / r.width) * 100), y: pct(((e.clientY - r.top) / r.height) * 100) };
        drawFocus();
      });
      spot.addEventListener('keydown', (e) => {
        const step = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[e.key];
        if (!step) return;
        e.preventDefault();
        const at = focus ?? { x: 50, y: 50 };
        focus = { x: Math.min(100, Math.max(0, at.x + step[0])), y: Math.min(100, Math.max(0, at.y + step[1])) };
        drawFocus();
      });
      const clearFocus = button('Use the middle', () => {
        focus = null;
        drawFocus();
      });
      src.addEventListener('input', () => {
        focus = null; // a new picture has its own subject
        drawFocus();
      });
      const alt = el('input', { value: current.alt || '', placeholder: 'Describe the image' });
      const grid = el('div', { className: 'grid' });
      const msg = el('div', { className: 'msg error' });
      const show = async () => {
        const items = (await api('/media')).filter((m) => m.mime.startsWith('image/'));
        grid.replaceChildren(
          ...items.map((m) => {
            const b = button('', () => {
              if (src.value !== m.url) focus = null;
              src.value = m.url;
              if (withFocus) drawFocus();
            });
            // The name beside it names the button, so the thumbnail itself is decorative.
            b.append(el('img', { src: m.url, alt: '' }), m.name);
            return b;
          }),
        );
      };
      const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp' });
      file.onchange = async () => {
        try {
          msg.textContent = '';
          src.value = (await upload(file.files[0])).url;
          focus = null;
          if (withFocus) drawFocus();
          await show();
        } catch (e) {
          msg.textContent = e.message;
        }
      };
      show().catch((e) => {
        msg.textContent = e.message;
      });
      if (withFocus) drawFocus();
      return [
        field('Upload new', file),
        msg,
        grid,
        field('Image address', src),
        field('Alt text', alt),
        ...(withFocus
          ? [
              (focusBox = el(
                'div',
                { className: 'focus-box', hidden: !src.value },
                spot,
                el('div', { className: 'row start' }, say, clearFocus),
              )),
            ]
          : []),
        el(
          'div',
          { className: 'row' },
          button('Cancel', () => done(null)),
          button('Use image', () => done({ src: src.value, alt: alt.value, ...(withFocus && focus && src.value && { focus }) }), 'primary'),
        ),
      ];
    });
  }

  /** Add, change, reorder and remove the sections of one area. Resolves to the new list, or null if cancelled. */
  // Declared before editSections: the dashboard calls it from a copy of this script that stops before the page code.
  const SECTION_LABELS = {
    text: 'Text',
    image: 'Picture',
    columns: 'Columns',
    button: 'Button',
    quote: 'Quote',
    divider: 'Divider',
    html: 'HTML',
    form: 'Form',
  };
  function editSections(start, { embeds = false, ok = 'Save draft' } = {}) {
    const blocks = structuredClone(start);
    let lastBox = null;
    const tools = richTools(() => lastBox, { embeds });
    return modal('Sections', (done) => {
      const list = el('div', { className: 'sections' });
      const richBox = (get, set, label) => {
        const box = el('div', { className: 'sec-rich', contentEditable: 'true', role: 'textbox', ariaLabel: label });
        box.innerHTML = get(); // sanitised by the server, or typed here
        box.addEventListener('focus', () => (lastBox = box));
        box.addEventListener('input', () => set(box.innerHTML));
        return box;
      };
      const input = (value, placeholder, set, label) => {
        const i = el('input', { value: value ?? '', placeholder, ariaLabel: label });
        i.addEventListener('input', () => set(i.value));
        return i;
      };
      const move = (i, by) => () => {
        const [b] = blocks.splice(i, 1);
        blocks.splice(i + by, 0, b);
        draw();
      };
      const body = (b) => {
        switch (b.type) {
          case 'text':
            return [
              richBox(
                () => b.html,
                (v) => (b.html = v),
                'Text',
              ),
            ];
          case 'columns': {
            const count = el('select', { ariaLabel: 'Number of columns' });
            count.append(
              ...[2, 3, 4].map((n) => el('option', { value: n, textContent: `${n} columns`, selected: n === b.columns.length })),
            );
            count.onchange = () => {
              const n = Number(count.value);
              b.columns = Array.from({ length: n }, (_, i) => b.columns[i] ?? '<p></p>');
              draw();
            };
            const cols = el(
              'div',
              { className: 'sec-cols' },
              ...b.columns.map((_, i) =>
                richBox(
                  () => b.columns[i],
                  (v) => (b.columns[i] = v),
                  `Column ${i + 1}`,
                ),
              ),
            );
            cols.style.gridTemplateColumns = `repeat(${b.columns.length}, minmax(0, 1fr))`;
            return [count, cols];
          }
          case 'image': {
            const shown = b.src
              ? el('img', { src: b.src, alt: b.alt, className: 'sec-img' })
              : el('p', { className: 'muted', textContent: 'No picture yet' });
            return [
              el(
                'div',
                { className: 'row start' },
                shown,
                button(b.src ? 'Change picture' : 'Choose picture', async () => {
                  const picked = await pickImage({ src: b.src, alt: b.alt, focus: b.focus }, { focus: true });
                  if (picked) {
                    delete b.focus;
                    Object.assign(b, picked);
                  }
                  draw();
                }),
              ),
              input(b.caption, 'Caption (optional)', (v) => (b.caption = v), 'Caption'),
            ];
          }
          case 'button':
            return [
              input(b.text, 'Button text', (v) => (b.text = v), 'Button text'),
              input(b.href, 'https://… or /page', (v) => (b.href = v), 'Button address'),
            ];
          case 'quote': {
            const t = el('textarea', { value: b.text ?? '', placeholder: 'Quote', ariaLabel: 'Quote', rows: 3 });
            t.addEventListener('input', () => (b.text = t.value));
            return [t, input(b.cite, 'Who said it (optional)', (v) => (b.cite = v), 'Who said it')];
          }
          case 'html': {
            // Shown as code here; the page shows it after the server has cleaned it (no scripts, forms or positioning).
            const t = el('textarea', {
              value: b.html ?? '',
              placeholder: '<div class="note">…</div>',
              ariaLabel: 'HTML',
              rows: 8,
              spellcheck: false,
              className: 'sec-code',
            });
            t.addEventListener('input', () => (b.html = t.value));
            return [
              t,
              el('p', {
                className: 'muted',
                textContent:
                  'Layout, classes, styles and embeds (YouTube, Vimeo, Google Maps, Spotify, Google Forms). Scripts, forms and anything that could run code are removed when it is saved.',
              }),
            ];
          }
          case 'form': {
            // The forms built on the dashboard's Forms screen.
            const pick = el('select', { ariaLabel: 'Form' });
            pick.append(el('option', { value: '', textContent: 'Loading forms…' }));
            api('/forms')
              .then((forms) => {
                pick.replaceChildren(
                  el('option', {
                    value: '',
                    textContent: forms.length ? 'Choose a form…' : 'No forms yet: build one on the dashboard’s Forms screen',
                  }),
                  ...forms.map((f) => el('option', { value: f.slug, textContent: f.name, selected: f.slug === b.form })),
                );
              })
              .catch(() => pick.replaceChildren(el('option', { value: '', textContent: 'Forms could not be loaded' })));
            pick.onchange = () => (b.form = pick.value);
            return [pick, el('p', { className: 'muted', textContent: 'Change its questions on the dashboard’s Forms screen.' })];
          }
          default:
            return [el('p', { className: 'muted', textContent: 'A line between sections.' })];
        }
      };
      const draw = () => {
        list.replaceChildren(
          ...blocks.map((b, i) => {
            const up = button('↑', move(i, -1));
            const down = button('↓', move(i, 1));
            const remove = button('Remove', () => {
              blocks.splice(i, 1);
              draw();
            });
            up.disabled = i === 0;
            down.disabled = i === blocks.length - 1;
            up.ariaLabel = `Move ${SECTION_LABELS[b.type]} up`;
            down.ariaLabel = `Move ${SECTION_LABELS[b.type]} down`;
            // Which screen sizes the block shows on (all of them unless some are unticked).
            const showOn = el(
              'span',
              { className: 'sec-show', role: 'group', ariaLabel: 'Show on' },
              'Show on',
              ...['phone', 'tablet', 'desktop'].map((size) => {
                const box = el('input', { type: 'checkbox', checked: !b.show || b.show.includes(size) });
                box.onchange = () => {
                  const next = ['phone', 'tablet', 'desktop'].filter((x) => (x === size ? box.checked : !b.show || b.show.includes(x)));
                  if (!next.length) {
                    box.checked = true; // shown nowhere would be the same as removing it
                    return;
                  }
                  if (next.length === 3) delete b.show;
                  else b.show = next;
                };
                return el('label', {}, box, size[0].toUpperCase() + size.slice(1));
              }),
            );
            return el(
              'section',
              { className: 'sec' },
              el(
                'div',
                { className: 'sec-head' },
                el('span', { textContent: `${i + 1}. ${SECTION_LABELS[b.type]}` }),
                showOn,
                el('span', { className: 'row' }, up, down, remove),
              ),
              ...body(b),
            );
          }),
        );
        if (!blocks.length) list.append(el('p', { className: 'muted', textContent: 'No sections yet. Add one below.' }));
      };
      const add = (label, make) =>
        button(label, () => {
          blocks.push(make());
          draw();
          list.lastElementChild?.scrollIntoView({ block: 'nearest' });
        });
      draw();
      const dialogBox = list;
      queueMicrotask(() => dialogBox.closest('dialog')?.classList.add('wide'));
      return [
        tools,
        list,
        el(
          'div',
          { className: 'sec-add' },
          el('strong', { textContent: 'Add:' }),
          add('Text', () => ({ type: 'text', html: '<p></p>' })),
          add('Picture', () => ({ type: 'image', src: '', alt: '', caption: '' })),
          add('2 columns', () => ({ type: 'columns', columns: ['<p></p>', '<p></p>'] })),
          add('3 columns', () => ({ type: 'columns', columns: ['<p></p>', '<p></p>', '<p></p>'] })),
          add('Button', () => ({ type: 'button', text: '', href: '' })),
          add('Quote', () => ({ type: 'quote', text: '', cite: '' })),
          add('Divider', () => ({ type: 'divider' })),
          add('HTML', () => ({ type: 'html', html: '' })),
          add('Form', () => ({ type: 'form', form: '' })),
        ),
        el(
          'div',
          { className: 'row' },
          button('Cancel', () => done(null)),
          button(ok, () => done(blocks), 'primary'),
        ),
      ];
    });
  }

  function editLink(current) {
    return modal('Link', (done) => {
      const text = el('input', { value: current.text || '' });
      const href = el('input', { value: current.href || '', placeholder: 'https://… or /page' });
      return [
        field('Label', text),
        field('Address', href),
        el(
          'div',
          { className: 'row' },
          button('Cancel', () => done(null)),
          button('Save', () => done({ text: text.value, href: href.value }), 'primary'),
        ),
      ];
    });
  }

  function askTime() {
    return modal('Schedule publishing', (done) => {
      const when = el('input', { type: 'datetime-local' });
      return [
        field('Publish at (your local time)', when),
        el(
          'div',
          { className: 'row' },
          button('Cancel', () => done(null)),
          button('Schedule', () => when.value && done(new Date(when.value).getTime()), 'primary'),
        ),
      ];
    });
  }

  const emptySeo = () => ({ title: '', description: '', image: { src: '', alt: '' }, noindex: false });
  function editSeo(current, heading) {
    const v = { ...emptySeo(), ...current };
    let image = v.image;
    return modal(heading, (done) => {
      const counted = (input, ideal) => {
        const count = el('small');
        const show = () => {
          count.textContent = `${input.value.length} characters (aim for under ${ideal})`;
        };
        input.addEventListener('input', show);
        show();
        return el('div', {}, input, count);
      };
      const title = el('input', { value: v.title, maxLength: 200 });
      const description = el('textarea', { value: v.description, rows: 3, maxLength: 500 });
      const noindex = el('input', { type: 'checkbox', checked: v.noindex, style: 'display:inline;width:auto;margin-right:6px' });
      const chosen = el('small', { textContent: ' ' + (image.src || 'none') });
      const choose = button('Choose social image', async () => {
        const next = await pickImage(image);
        if (next) {
          image = next;
          chosen.textContent = ' ' + (next.src || 'none');
        }
      });
      return [
        field('Page title', counted(title, 60)),
        field('Description', counted(description, 160)),
        el('div', {}, choose, chosen),
        el('label', {}, noindex, 'Hide this page from search engines'),
        el(
          'div',
          { className: 'row' },
          button('Cancel', () => done(null)),
          button(
            'Save draft',
            () => done({ title: title.value, description: description.value, image, noindex: noindex.checked }),
            'primary',
          ),
        ),
      ];
    });
  }
  /** Mirrors the server's rule for which paths can hold settings. */
  function seoKey(path) {
    const p = path.length > 1 ? path.replace(/\/+$/, '') || '/' : path;
    const key = `seo:${p.slice(1).replaceAll('/', ':')}`;
    return /^\/[a-zA-Z0-9._/-]*$/.test(p) && key.length <= 128 ? key : null;
  }

  /** Shortens text to at most max characters, ending with … when something was left out. */
  const shorten = (text, max = 120) => {
    const t = String(text ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (t.length <= max) return t;
    const cut = t.slice(0, max - 1);
    const space = cut.lastIndexOf(' ');
    return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, '') + '…';
  };
  const preview = (type, v) =>
    shorten(
      type === 'seo'
        ? `${v.title} · ${v.description}`
        : type === 'text'
          ? v
          : type === 'sections'
            ? `${v.length} ${v.length === 1 ? 'section' : 'sections'}: ${v.map((b) => SECTION_LABELS[b.type] ?? b.type).join(', ')}`
            : type === 'rich'
              ? v.replace(/<[^>]*>/g, ' ')
              : type === 'image'
                ? v.src
                : `${v.text} → ${v.href}`,
    );

  /** History and scheduled versions of one document. Resolves true if something changed. */
  async function history(
    entry,
    path = '/entries/' + encodeURIComponent(entry.key),
    title = entry.key,
    describe = (v) => preview(entry.type, v),
  ) {
    const versions = await api(path + '/versions');
    return modal(`History: ${title}`, (done) => {
      const msg = el('div', { className: 'msg error' });
      const act = (fn) => async () => {
        try {
          await fn();
          done(true);
        } catch (e) {
          msg.textContent = e.message;
        }
      };
      const items = versions.map((v) =>
        el(
          'div',
          { className: 'item' },
          el('span', { textContent: `${v.state.toUpperCase()} · ${new Date(v.at).toLocaleString()} · ${v.by} · ${describe(v.value)}` }),
          v.state === 'scheduled'
            ? button(
                'Cancel',
                act(() => api(`${path}/scheduled/${v.id}`, { method: 'DELETE' })),
              )
            : button(
                'Restore',
                act(() => api(path + '/restore', { method: 'POST', body: { rev: entry.rev, versionId: v.id } })),
              ),
        ),
      );
      return [
        ...(items.length ? items : [el('p', { textContent: 'Nothing published yet.' })]),
        msg,
        el(
          'div',
          { className: 'row' },
          button('Close', () => done(false)),
        ),
      ];
    });
  }

  function signOutButton(me, guard) {
    if (me.external)
      return me.logoutUrl
        ? button('Sign out', () => {
            topWindow().location.href = me.logoutUrl;
          })
        : null;
    return button(
      'Sign out',
      guard(async () => {
        await api('/logout', { method: 'POST' });
        topWindow().location.reload();
      }),
    );
  }

  // ---- Collection lists and item pages ----------------------------------------
  /** item.author.name for "author.name". Own properties only. */
  const lookup = (item, path) => {
    let v = item;
    for (const part of path.split('.')) {
      if (v === null || typeof v !== 'object' || !Object.prototype.hasOwnProperty.call(v, part)) return undefined;
      v = v[part];
    }
    return v;
  };

  function fill(scope, item, rich = new Set(), prefix = '') {
    const inTemplate = (n) => !!n.closest('template');
    const all = (selector) =>
      [...(scope.matches?.(selector) ? [scope] : []), ...scope.querySelectorAll(selector)].filter((n) => !inTemplate(n));
    for (const n of all('[data-field]')) {
      const v = lookup(item, n.dataset.field);
      // A sections field: built as elements from its blocks (text in them was sanitised by the server).
      if (n.dataset.fieldType === 'sections' && Array.isArray(v) && rich.has(prefix + n.dataset.field)) {
        sectionsStyle();
        n.replaceChildren(...sectionNodes(v));
        continue;
      }
      if (Array.isArray(v)) {
        // Repeatable blocks: a <template> inside the element is copied once per block.
        const template = n.querySelector(':scope > template');
        if (!template) continue;
        [...n.children].forEach((c) => c !== template && c.remove());
        for (const entry of v) {
          const copy = template.content.cloneNode(true);
          fill(copy, entry, rich, `${prefix}${n.dataset.field}.`);
          n.append(copy);
        }
        continue;
      }
      if (v === undefined || v === null) n.textContent = '';
      else if (n.tagName === 'IMG') {
        if (v.src) {
          picture(n, v);
          n.alt = v.alt;
        } else n.hidden = true;
      } else if (typeof v === 'object') {
        if (v.src !== undefined) continue;
        n.textContent = v.text || v.href;
        if (v.href) n.setAttribute('href', v.href);
      }
      // Rich text is the only HTML, and the server sanitised it. A text field stays text even if the template says rich.
      else if (n.dataset.fieldType === 'rich' && rich.has(prefix + n.dataset.field)) n.innerHTML = v;
      else if (n.dataset.fieldType === 'date') n.textContent = showDate(v);
      else n.textContent = String(v);
    }
    // e.g. data-cms-href="/post.html?slug={slug}". Values are encoded, so they cannot change the scheme.
    for (const n of all('[data-cms-href]'))
      n.setAttribute('href', inLanguage(n.dataset.cmsHref.replace(/\{(\w+)\}/g, (m, k) => encodeURIComponent(item[k] ?? ''))));
  }

  const rendered = new WeakSet();
  async function renderCollections() {
    const lists = [...document.querySelectorAll('[data-cms-collection]:not([data-cms-rendered])')].filter((n) => !rendered.has(n));
    const singles = [...document.querySelectorAll('[data-cms-item]:not([data-cms-rendered])')].filter((n) => !rendered.has(n));
    [...lists, ...singles].forEach((n) => rendered.add(n));
    await Promise.all([
      ...lists.map(async (n) => {
        const template = n.querySelector('template');
        if (!template) return;
        const query = new URLSearchParams();
        for (const [attr, value] of Object.entries(n.dataset)) {
          if (attr === 'cmsSort') query.set('sort', value);
          if (attr === 'cmsLimit') query.set('limit', value);
          if (attr === 'cmsSearch') query.set('search', value);
          if (attr === 'cmsExpand') query.set('expand', value);
        }
        // data-cms-where="category=news&featured=true"
        for (const [k, v] of new URLSearchParams(n.dataset.cmsWhere || '')) query.set('where.' + k, v);
        if (HERE.lang) query.set('lang', HERE.lang);
        if (PREVIEW) query.set('preview', PREVIEW);
        const {
          data: { items },
          headers,
        } = await api(`/public/${encodeURIComponent(n.dataset.cmsCollection)}?${query}`, { withHeaders: true });
        const rich = richOf(headers);
        for (const item of items) {
          const copy = template.content.cloneNode(true);
          fill(copy, item, rich);
          // Each item says which one it is, so editors can open it in the dashboard.
          for (const c of copy.children) {
            c.dataset.cmsOf = n.dataset.cmsCollection;
            if (/^[\w-]+$/.test(item.id || '')) c.dataset.cmsId = item.id;
          }
          n.append(copy);
        }
      }),
      ...singles.map(async (n) => {
        const slug = n.dataset.cmsSlug || new URLSearchParams(location.search).get('slug');
        try {
          if (!/^[a-z0-9-]+$/.test(slug || '')) throw Object.assign(new Error(), { status: 404 });
          const q = new URLSearchParams();
          if (n.dataset.cmsExpand) q.set('expand', n.dataset.cmsExpand);
          if (HERE.lang) q.set('lang', HERE.lang);
          if (PREVIEW) q.set('preview', PREVIEW);
          const { data: item, headers } = await api(`/public/${encodeURIComponent(n.dataset.cmsItem)}/${slug}?${q}`, { withHeaders: true });
          fill(n, item, richOf(headers));
          if (/^[\w-]+$/.test(item.id || '')) n.dataset.cmsId = item.id; // lets editors jump straight to this item
        } catch (e) {
          if (e.status !== 404) throw e;
          n.setAttribute('data-cms-missing', '');
        }
      }),
    ]);
  }

  window.Contentment = {
    apiUpload,
    richTools,
    editSections,
    editSeo,
    seoKey,
    signOutButton,
    base: BASE,
    api,
    el,
    button,
    field,
    modal,
    confirmBox,
    upload,
    pickImage,
    editLink,
    askTime,
    history,
    preview,
    UI_CSS,
    setCsrf: (t) => {
      csrf = t;
    },
  };
  if (isAdmin) return;

  // ---- Content on the page -------------------------------------------------
  // Which language this page is in (see HERE). Translations of page text are stored as "key@fr".
  const here = HERE;
  const storeKey = (key) => (here.lang ? `${key}@${here.lang}` : key);
  const baseKey = (key) => (here.lang && key.endsWith(`@${here.lang}`) ? key.slice(0, -(here.lang.length + 1)) : key);
  const translated = new Set(); // keys (with their size) that have a translation for this page

  // Screen sizes: "key@phone" and "key@tablet" stand in for "key" on those sizes; desktop is the key itself.
  const sizeQueries = {
    phone: matchMedia(`(max-width: ${BREAKPOINTS.phone - 0.02}px)`),
    tablet: matchMedia(`(min-width: ${BREAKPOINTS.phone}px) and (max-width: ${BREAKPOINTS.tablet - 0.02}px)`),
  };
  const windowSize = () => (sizeQueries.phone.matches ? 'phone' : sizeQueries.tablet.matches ? 'tablet' : 'desktop');
  let chosenSize = null; // the size an editor chose to see and edit; null: the window's own
  const shownSize = () => chosenSize ?? windowSize();
  const sizedKey = (key, size = shownSize()) => (size === 'desktop' ? key : `${key}@${size}`);
  /** The stored key an edit of this element changes: its language and the size being edited. */
  const fieldKey = (key) => sizedKey(storeKey(key));

  /** Puts a record into the page's content, a translation winning over the original. */
  function putContent(key, record) {
    const [, rest, size = ''] = /^(.*?)(@(?:phone|tablet))?$/.exec(key);
    const base = baseKey(rest);
    const k = base + size;
    if (base !== rest) translated.add(k);
    else if (translated.has(k)) return;
    content.set(k, record);
  }
  /** What an element shows on a size: its own version for that size, or the desktop one. */
  function itemFor(key, size = shownSize()) {
    const own = size !== 'desktop' && content.get(`${key}@${size}`);
    // A translated text keeps no phone or tablet version in the default language.
    if (own && !(here.lang && translated.has(key) && !translated.has(`${key}@${size}`))) return own;
    return content.get(key);
  }
  const typeOf = (n) => n.dataset.cmsType || (n.tagName === 'IMG' ? 'image' : n.tagName === 'A' ? 'link' : 'text');
  /** Page sections as elements. Text in them was sanitised by the server when it was saved. */
  function sectionNodes(blocks) {
    const html = (tag, className, h) => {
      const n = el(tag, { className });
      n.innerHTML = h; // sanitised by the server
      return n;
    };
    return (Array.isArray(blocks) ? blocks : [])
      .map((b) => {
        const n = blockNode(b);
        // A block for some screen sizes only: the size rules hide it on the others.
        if (n && Array.isArray(b.show)) n.classList.add('cms-show', ...b.show.map((x) => `cms-on-${x}`));
        return n;
      })
      .filter(Boolean);
    function blockNode(b) {
      switch (b?.type) {
        case 'text':
          return html('div', 'cms-block cms-text', b.html);
        case 'image':
          return b.src
            ? el(
                'figure',
                { className: 'cms-block cms-image' },
                el('img', { src: b.src, alt: b.alt, loading: 'lazy' }),
                b.caption ? el('figcaption', { textContent: b.caption }) : null,
              )
            : null;
        case 'columns':
          return el(
            'div',
            { className: `cms-block cms-columns cms-cols-${b.columns.length}` },
            ...b.columns.map((c) => html('div', 'cms-column', c)),
          );
        case 'button':
          return b.href
            ? el(
                'p',
                { className: 'cms-block cms-button' },
                el('a', { className: 'cms-button-link', href: b.href, textContent: b.text || b.href }),
              )
            : null;
        case 'quote':
          return el(
            'blockquote',
            { className: 'cms-block cms-quote' },
            el('p', { textContent: b.text }),
            b.cite ? el('footer', { textContent: b.cite }) : null,
          );
        case 'divider':
          return el('hr', { className: 'cms-block cms-divider' });
        case 'html':
          return html('div', 'cms-block cms-html', b.html);
        case 'form': {
          const n = el('div', { className: 'cms-block cms-form-block' });
          n.dataset.cmsForm = b.form;
          return n;
        }
        default:
          return null;
      }
    }
  }
  /** The default look for sections, placed first in <head> so the site's own styles win. */
  function sectionsStyle() {
    const href = `${BASE}/sections.css`;
    if ([...document.querySelectorAll('link[rel=stylesheet]')].some((l) => l.getAttribute('href') === href)) return;
    document.head.prepend(el('link', { rel: 'stylesheet', href }));
  }
  const content = new Map(); // key -> {type, value}
  const painted = new WeakMap();
  const unsaved = new Set(); // elements whose text did not save: never repainted, so the editor's typing is kept

  // What the page's own HTML shows for each key, kept before anything is painted over it: visitors see this until the
  // key is first published, so the list of changes can show it as what is live.
  const pageOwn = new Map();
  /** The server drew every size's version (span.cms-size, or <source>s in a <picture>): this script shows one at a time. */
  function unwrapSizes(n) {
    const boxes = [...n.children].filter((c) => c.classList.contains('cms-size'));
    if (boxes.length) n.replaceChildren(...(boxes.find((b) => b.classList.contains('cms-on-desktop'))?.childNodes ?? []));
    const pic = n.parentElement;
    if (n.tagName === 'IMG' && pic?.tagName === 'PICTURE' && pic.hasAttribute('data-cms-picture'))
      pic.querySelectorAll(':scope > source').forEach((x) => x.remove());
  }
  // The page's own HTML as a record (one per key, so painting it twice is noticed), for sizes with nothing saved.
  const ownRecords = new Map();
  const ownRecord = (n) => {
    const k = n.dataset.cms;
    if (!ownRecords.has(k)) ownRecords.set(k, { type: typeOf(n), value: pageOwn.get(k) });
    return ownRecords.get(k);
  };
  function paint(n) {
    const key = n.dataset.cms;
    if (!pageOwn.has(key)) {
      unwrapSizes(n);
      pageOwn.set(key, typeOf(n) === 'sections' ? (n.innerHTML.trim() ? [{ type: 'text', html: n.innerHTML }] : []) : read(n));
    }
    if (n.isContentEditable || unsaved.has(n)) return;
    const found = itemFor(key);
    n.toggleAttribute('data-cms-sized', !!found && found !== content.get(key)); // its own version for the size shown
    // Nothing saved for this size or for desktop: the page's own HTML, put back if another version was showing.
    const item = found ?? (painted.has(n) ? ownRecord(n) : null);
    if (!item || painted.get(n) === item) return;
    painted.set(n, item);
    const { type, value } = item;
    if (type === 'text') n.textContent = value;
    else if (type === 'rich')
      n.innerHTML = value; // sanitised by the server
    else if (type === 'sections') {
      sectionsStyle();
      n.replaceChildren(...sectionNodes(value));
    } else if (type === 'image') {
      picture(n, value);
      n.alt = value.alt;
    } else {
      n.href = value.href;
      n.textContent = value.text;
    }
  }
  const nodes = () => [...document.querySelectorAll('[data-cms]')];
  const paintAll = () => nodes().forEach(paint);
  // Crossing a breakpoint shows that size's versions.
  for (const q of Object.values(sizeQueries)) q.addEventListener('change', () => chosenSize ?? paintAll());

  function read(n) {
    switch (typeOf(n)) {
      case 'sections': {
        const stored = itemFor(n.dataset.cms);
        if (stored?.type === 'sections') return stored.value;
        // Never saved: what the page shows becomes the first text section.
        return n.innerHTML.trim() ? [{ type: 'text', html: n.innerHTML }] : [];
      }
      case 'rich':
        return n.innerHTML;
      case 'image': {
        const src = n.getAttribute('src') || '';
        const stored = itemFor(n.dataset.cms)?.value;
        return { src, alt: n.alt, ...(stored?.src === src && stored.focus && { focus: stored.focus }) };
      }
      case 'link':
        return { href: n.getAttribute('href') || '', text: n.textContent };
      default:
        return n.textContent;
    }
  }

  /** Fetches records for keys on the page that we have not asked about yet. */
  const asked = new Set();
  async function load(path, use) {
    // Each key in this page's language (and the default one), with its phone and tablet versions.
    const keys = [
      ...new Set(
        nodes().flatMap((n) =>
          (here.lang ? [n.dataset.cms, storeKey(n.dataset.cms)] : [n.dataset.cms]).flatMap((k) => [k, `${k}@phone`, `${k}@tablet`]),
        ),
      ),
    ].filter((k) => !asked.has(k) && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}(@[a-z]{2,3})?(@(phone|tablet))?$/.test(k));
    keys.forEach((k) => asked.add(k));
    const extra = PREVIEW && path === '/content' ? `&preview=${PREVIEW}` : '';
    for (let i = 0; i < keys.length; i += 50) use(await api(`${path}?keys=${encodeURIComponent(keys.slice(i, i + 50).join(','))}${extra}`));
  }
  const watch = (run) =>
    new MutationObserver(() => run().catch((e) => console.warn('[contentment]', e.message))).observe(document.body, {
      childList: true,
      subtree: true,
    });

  // ---- Editor ----------------------------------------------------------------
  // A phone or tablet preview: this page in a frame of that width, opened by the editing bar of this same site.
  const framed = (() => {
    try {
      return window.parent !== window && window.name.startsWith('contentment-frame') && window.parent.location.origin === location.origin;
    } catch {
      return false; // a frame on another site: never the editor's preview
    }
  })();
  // Leaving the page (the dashboard, signing out) from a preview frame's bar leaves the whole page, not just the frame.
  const topWindow = () => (framed ? window.parent : window);

  async function startEditor(me) {
    const user = me.user;
    const ADMIN = me.admin || `${BASE}/admin`; // the dashboard's address (adminPath)
    const entries = new Map();
    let syncPublish = () => {}; // set once the bar exists
    let syncField = () => {}; // likewise: shows what the selected field can do
    const loadEntries = async () => {
      await load('/entries', (list) => {
        for (const e of list) {
          entries.set(e.key, e);
          // Nothing live and no draft of your own (only someone else's, shared with you): the page keeps its HTML.
          if (e.value !== null) putContent(e.key, { type: e.type, value: e.value });
        }
      });
      paintAll();
      syncPublish();
    };
    await loadEntries();
    watch(loadEntries);

    document.head.append(
      el('style', {
        textContent: `
      .contentment-editing [data-cms] { outline: 2px dashed #2456d6 !important; outline-offset: 2px; cursor: pointer; }
      .contentment-editing [data-cms][contenteditable] { outline-style: solid !important; cursor: text; }
      .contentment-editing [data-cms-id][data-cms-of], .contentment-editing [data-cms-id][data-cms-item]:not([data-cms-item="site-pages"]) { outline: 2px dashed #0f766e !important; outline-offset: 3px; }
      .contentment-editing [data-cms-item="site-pages"] [data-field="title"], .contentment-editing [data-cms-item="site-pages"] [data-field="body"] { outline: 2px dashed #2456d6 !important; outline-offset: 2px; cursor: pointer; }
      .contentment-editing [data-cms-item="site-pages"] [data-field][contenteditable] { outline-style: solid !important; cursor: text; }
      [data-cms][data-contentment-unsaved] { outline: 2px solid #c62828 !important; outline-offset: 2px; }
      .contentment-editing [data-cms][data-cms-sized] { outline-color: #9333ea !important; }`,
      }),
    );

    let editing = false;
    let current = null;
    let queue = Promise.resolve(); // saves run one at a time, so revisions stay in step
    let failed = false;
    const bar = el('div', { className: 'bar' });
    const msg = el('span', { className: 'msg', role: 'status' });
    msg.setAttribute('aria-live', 'polite');
    const say = (text, error = false) => {
      msg.textContent = text;
      msg.classList.toggle('error', error);
    };
    const guard = (fn) => async () => {
      try {
        await fn();
      } catch (e) {
        say(e.message, true);
      }
    };

    const refresh = (e) => {
      entries.set(e.key, e);
      if (e.value !== null) putContent(e.key, { type: e.type, value: e.value });
      paintAll();
      syncPublish();
    };

    let saving = 0;
    /** Resolves to true once saved (or unchanged), false if the save failed. */
    function save(key, type, value) {
      saving++;
      const done = queue
        .then(async () => {
          const known = entries.get(key);
          if (known && JSON.stringify(known.value) === JSON.stringify(value)) return true;
          say('Saving…');
          try {
            refresh(await api('/entries/' + encodeURIComponent(key), { method: 'PUT', body: { type, value, rev: known?.rev ?? 0 } }));
            say('Draft saved');
            return true;
          } catch (e) {
            failed = true;
            say(
              e.status === 409
                ? 'Someone else changed this meanwhile. Your text is kept on the page: copy it, then reload.'
                : `${e.message}. Your text is kept on the page: click it to try again.`,
              true,
            );
            return false;
          }
        })
        .finally(() => {
          saving--;
          syncPublish();
        });
      queue = done.then(() => {});
      return done;
    }

    // Leaving the page with unsaved or still-saving text asks first.
    const pendingEdits = () => {
      if (unsaved.size || saving) return true;
      if (!current?.isContentEditable) return false;
      const stored = entries.get(fieldKey(current.dataset.cms));
      // Text never saved before is compared with what the page showed when editing started.
      return stored ? JSON.stringify(read(current)) !== JSON.stringify(stored.value) : current.innerHTML !== before.get(current);
    };
    addEventListener('beforeunload', (e) => {
      if (pendingEdits()) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
    // Sites that change pages without reloading (SvelteKit, Next, Astro view transitions) never fire
    // beforeunload, so a link followed with unsaved text asks first here.
    addEventListener(
      'click',
      (e) => {
        const a = e.target.closest?.('a[href]');
        if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if ((a.target && a.target !== '_self') || a.hasAttribute('download') || a.closest('[data-cms]')) return;
        const to = new URL(a.href, location.href);
        if (to.origin === location.origin && to.pathname === location.pathname && to.search === location.search) return; // same page
        if (!pendingEdits()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        // Clicking away usually finishes the edit and saves it: wait for that, and ask only if something is still not saved.
        (async () => {
          await new Promise((r) => setTimeout(r, 0));
          await queue.catch(() => {});
          if (!pendingEdits() || (await confirmBox('You have changes that are not saved. Leave this page without saving them?', 'Leave')))
            location.href = to.href;
        })();
      },
      true,
    );

    // Item pages take their SEO from the item, so page settings are offered elsewhere only.
    const pageSeo = document.querySelector('[data-cms-item]')
      ? null
      : (() => {
          const k = seoKey(here.path);
          return k && storeKey(k);
        })();
    const loadSeo = async () => {
      if (pageSeo) for (const e of await api(`/entries?keys=${encodeURIComponent(pageSeo)}`)) entries.set(e.key, e);
    };
    await loadSeo();

    // A page made on the dashboard's Pages screen (the site-pages collection): its title and sections are edited here
    // too, as the person's own draft of that page, and published with the rest of the page.
    const pageNode = document.querySelector('[data-cms-item="site-pages"][data-cms-id]');
    const baseApi = pageNode && /^[\w-]+$/.test(pageNode.dataset.cmsId) ? `/collections/site-pages/items/${pageNode.dataset.cmsId}` : null;
    // On a page in another language, edits go to that language's translation of the page.
    const itemApi = baseApi && here.lang ? `${baseApi}/translations/${here.lang}` : baseApi;
    let baseValue = {}; // in another language: the page as it reads in the default one, to start translating from
    let pageItem = null; // as the API describes it for this person: their draft, or what is live
    const ITEM_FIELDS = '[data-cms-item="site-pages"] [data-field="title"], [data-cms-item="site-pages"] [data-field="body"]';
    const itemFields = () => (pageItem ? [...pageNode.querySelectorAll('[data-field="title"], [data-field="body"]')] : []);
    const showItem = () => {
      if (!pageItem?.mine) return; // the page already shows what is live
      for (const n of itemFields()) {
        // A translation shows the default language where it has nothing of its own, as visitors see it.
        const own = pageItem.value?.[n.dataset.field];
        const empty = own === undefined || own === null || own === '' || (Array.isArray(own) && !own.length);
        const v = empty ? baseValue[n.dataset.field] : own;
        if (n.dataset.field === 'body') {
          // Sections were sanitised by the server when saved.
          if (Array.isArray(v)) {
            sectionsStyle();
            n.replaceChildren(...sectionNodes(v));
          }
        } else n.textContent = v ?? '';
      }
    };
    const loadItem = async () => {
      if (!itemApi) return;
      try {
        pageItem = await api(itemApi);
        if (itemApi !== baseApi) {
          const base = await api(baseApi);
          baseValue = base.value ?? base.shared?.[0]?.value ?? {};
        }
      } catch {
        pageItem = null; // not theirs to edit (limited access): the page stays as it is
      }
      showItem();
    };
    await loadItem();
    /** The page's own change, as one line in the publish and review lists. */
    const itemChange = () => ({
      item: true,
      key: 'site-page',
      type: 'page',
      value: pageItem.value ?? {},
      live: pageItem.live ?? null,
      status: pageItem.status,
      rev: pageItem.rev,
      scheduled: pageItem.scheduled,
    });
    function saveItem(field, value) {
      saving++;
      const done = queue
        .then(async () => {
          if (JSON.stringify(pageItem.value?.[field]) === JSON.stringify(value)) return true;
          say('Saving…');
          try {
            pageItem = await api(itemApi, { method: 'PUT', body: { value: { ...pageItem.value, [field]: value }, rev: pageItem.rev } });
            showItem();
            say('Draft saved');
            return true;
          } catch (e) {
            failed = true;
            say(e.status === 409 ? 'Someone changed this page meanwhile: reload to see it.' : e.message, true);
            return false;
          }
        })
        .finally(() => {
          saving--;
          syncPublish();
        });
      queue = done.then(() => {});
      return done;
    }
    async function activateItemField(n) {
      current = null;
      syncField();
      if (n.dataset.field === 'body') {
        // A translation not yet made starts from the default language's sections.
        const value = await editSections(pageItem.value?.body ?? baseValue.body ?? [], { embeds: !!me.embeds });
        if (value) await saveItem('body', value);
        return;
      }
      if (n.isContentEditable) return;
      itemBefore.set(n, n.textContent);
      n.setAttribute('contenteditable', 'plaintext-only');
      n.focus();
      syncPublish();
    }
    const itemBefore = new WeakMap();
    async function finishItemField(n) {
      if (!n.isContentEditable) return;
      n.removeAttribute('contenteditable');
      const text = n.textContent.replace(/\s+/g, ' ').trim();
      if (!text) {
        n.textContent = itemBefore.get(n) ?? '';
        return say('A page needs a title', true);
      }
      await saveItem('title', text);
    }
    // Every stored key of this page's fields (each size's version) and its SEO settings.
    const pageKeys = () => [
      ...new Set([
        ...nodes().flatMap((n) => {
          const k = storeKey(n.dataset.cms);
          return [k, `${k}@phone`, `${k}@tablet`];
        }),
        ...(pageSeo ? [pageSeo] : []),
      ]),
    ];

    async function finish(n) {
      if (!n.isContentEditable) return;
      n.removeAttribute('contenteditable');
      rich.hidden = true;
      const value = read(n);
      painted.delete(n);
      // Left as it was (or put back with Escape): nothing to save. Without this, a field that was never saved would
      // save the page's own text as a draft. A field whose last save failed is saved again.
      if (!unsaved.has(n) && started.get(n) === JSON.stringify(value)) {
        paint(n);
        syncPublish();
        return;
      }
      if (await save(fieldKey(n.dataset.cms), typeOf(n), value)) {
        unsaved.delete(n);
        n.removeAttribute('data-contentment-unsaved');
        paint(n);
      } else {
        // Keep what they typed, and show it has not been saved.
        unsaved.add(n);
        n.setAttribute('data-contentment-unsaved', '');
      }
      syncPublish();
    }

    /** Finishes the edit under way and waits for every save, so what is listed is what was typed. */
    async function settle() {
      if (current) await finish(current);
      for (const n of itemFields()) if (n.isContentEditable) await finishItemField(n);
      await queue;
      if (failed) {
        failed = false;
        throw new Error('A change did not save. Reload and check before going on.');
      }
    }
    /** Your own drafts on this page: the page's own title and content first, then each field. */
    const ownChanges = () => {
      const list = pageKeys()
        .map((k) => entries.get(k))
        .filter((e) => e?.mine); // your own drafts; drafts shared with you are handled from the field
      if (pageItem?.mine) list.unshift(itemChange());
      return list;
    };

    const KINDS = { text: 'Text', rich: 'Formatted text', image: 'Picture', link: 'Link', seo: 'Search and sharing', sections: 'Sections' };
    const changes = (n) => (n === 1 ? '1 change' : `${n} changes`);
    const labelOf = (e) =>
      e.item ? 'This page’s title and content' : e.type === 'seo' ? 'Search and sharing' : e.key.replace(/(@[\w-]+)+$/, '');
    const aboutOf = (e) => {
      const lang = e.key?.match(/@([a-z]{2,3})(@(phone|tablet))?$/)?.[1];
      const size = e.key?.match(/@(phone|tablet)$/)?.[1];
      return [
        e.item ? null : (KINDS[e.type] ?? e.type),
        lang && `language: ${lang}`,
        size && `${size} version`,
        e.status === 'unpublished' ? 'new' : null,
      ]
        .filter(Boolean)
        .join(' · ');
    };
    /** One side of a change, as visitors would see it (always as text or a picture, never as HTML). */
    const sideOf = (e, v) => {
      if (v === null || v === undefined) return el('em', { className: 'muted', textContent: 'Not published yet' });
      if (e.item) {
        const body = Array.isArray(v.body) ? preview('sections', v.body) : '';
        return el('span', {}, el('strong', { textContent: v.title || '(no title)' }), body ? el('br') : null, body ? body : null);
      }
      if (e.type === 'image')
        return v.src
          ? el(
              'span',
              {},
              el('img', { src: v.src, alt: v.alt ?? '', className: 'thumb' }),
              v.alt ? el('small', { textContent: v.alt }) : null,
            )
          : el('em', { className: 'muted', textContent: 'No picture' });
      return el('span', { textContent: preview(e.type, v) || '(empty)' });
    };

    /**
     * The changes on this page, before and after. Pick which go, publish them now or at a set time (publishers) or
     * send them for review (editors), or undo one. Opened from the Publish button and from the page status.
     */
    async function openChanges() {
      await settle();
      let todo = ownChanges();
      if (!todo.length) return say(canPublish ? 'Everything on this page is published' : 'Nothing to send for review');
      for (;;) {
        const picked = await modal('Changes on this page', (done) => {
          const picks = new Map();
          const go = el('button', { type: 'button', className: 'primary' });
          const later = canPublish ? el('input', { type: 'checkbox' }) : null;
          const when = canPublish ? el('input', { type: 'datetime-local', ariaLabel: 'Publish at (your local time)' }) : null;
          const note = canPublish ? null : el('textarea', { rows: 3, maxLength: 1000, placeholder: 'What should the reviewer look at?' });
          const chosen = () => todo.filter((e) => picks.get(e).checked);
          const sync = () => {
            const n = chosen().length;
            if (when) when.disabled = !later.checked;
            go.disabled = !n || !!(later?.checked && !(new Date(when.value).getTime() > Date.now()));
            go.textContent = canPublish ? `${later.checked ? 'Schedule' : 'Publish'} ${changes(n)}` : `Ask for review (${changes(n)})`;
          };
          const rows = todo.map((e) => {
            const pick = el('input', { type: 'checkbox', checked: true, ariaLabel: `Include ${labelOf(e)}` });
            pick.onchange = sync;
            picks.set(e, pick);
            // Undoing throws your draft away: the second click does it, so one slip changes nothing.
            const undo = button('Undo change', null, 'small danger');
            let armed = 0;
            undo.onclick = () => {
              if (armed) return done({ undo: e });
              undo.textContent = 'Click again to undo';
              armed = setTimeout(() => {
                armed = 0;
                undo.textContent = 'Undo change';
              }, 4000);
            };
            const scheduledAt = e.scheduled?.length ? e.scheduled[0].at : null;
            return el(
              'div',
              { className: 'change' },
              el('label', { className: 'pick' }, pick),
              el(
                'div',
                { className: 'body' },
                el(
                  'div',
                  { className: 'title' },
                  el('strong', { textContent: labelOf(e) }),
                  el('small', {
                    textContent: [aboutOf(e), scheduledAt && `already scheduled ${new Date(scheduledAt).toLocaleString()}`]
                      .filter(Boolean)
                      .join(' · '),
                  }),
                ),
                el(
                  'div',
                  { className: 'diff' },
                  el(
                    'div',
                    { className: 'side before' },
                    el('small', { textContent: 'Live now' }),
                    // Never published: visitors see the page's own text.
                    e.live === null && !e.item && pageOwn.has(baseKey(e.key)) ? sideOf(e, pageOwn.get(baseKey(e.key))) : sideOf(e, e.live),
                  ),
                  el('div', { className: 'side after' }, el('small', { textContent: 'Your change' }), sideOf(e, e.value)),
                ),
              ),
              undo,
            );
          });
          if (later) later.onchange = sync;
          if (when) when.oninput = sync;
          go.onclick = () => {
            const list = chosen();
            if (!list.length) return;
            if (!canPublish) return done({ review: list, note: note.value });
            done({ publish: list, at: later.checked ? new Date(when.value).getTime() : undefined });
          };
          sync();
          return [
            el('p', {
              className: 'muted',
              textContent: canPublish
                ? 'Untick anything that should stay a draft. Only you see your drafts until you publish or share them.'
                : 'Untick anything that is not ready. A publisher will look at the rest.',
            }),
            el('div', { className: 'changes' }, ...rows),
            canPublish
              ? el('div', { className: 'when' }, el('label', { className: 'choice' }, later, ' Publish later, at'), when)
              : field('Note for the reviewer (optional)', note),
            el(
              'div',
              { className: 'row' },
              button('Close', () => done(null)),
              go,
            ),
          ];
        });
        if (!picked) return;
        if (picked.undo) {
          await undoChange(picked.undo);
          todo = ownChanges();
          if (!todo.length) return;
          continue;
        }
        if (picked.review) return sendForReview(picked.review, picked.note);
        return publishChanges(picked.publish, picked.at);
      }
    }

    async function undoChange(e) {
      if (e.item) {
        const r = await api(`${itemApi}/discard`, { method: 'POST', body: { rev: e.rev }, busy: 'Undoing…' });
        if (r?.removed) return location.reload();
        await loadItem();
        // The page shows your draft: back to what is live.
        location.reload();
        return;
      }
      const r = await api(`/entries/${encodeURIComponent(e.key)}/discard`, { method: 'POST', body: { rev: e.rev }, busy: 'Undoing…' });
      if (r.removed) return location.reload(); // never published: the page's own HTML is what is left
      refresh(r);
      say('');
      toast('Change undone');
    }

    async function sendForReview(todo, note) {
      for (const e of todo)
        if (e.item) await api(`${itemApi}/review`, { method: 'POST', body: { rev: e.rev, note }, busy: 'Sending…' });
        else
          refresh(
            await api(`/entries/${encodeURIComponent(e.key)}/review`, { method: 'POST', body: { rev: e.rev, note }, busy: 'Sending…' }),
          );
      await loadItem();
      syncPublish();
      say('');
      toast(`Sent ${changes(todo.length)} for review`);
    }

    async function publishChanges(todo, at) {
      for (const e of todo)
        if (e.item) await api(`${itemApi}/publish`, { method: 'POST', body: { rev: e.rev, at }, busy: at ? 'Scheduling…' : 'Publishing…' });
        else
          refresh(
            await api(`/entries/${encodeURIComponent(e.key)}/publish`, {
              method: 'POST',
              body: { rev: e.rev, at },
              busy: at ? 'Scheduling…' : 'Publishing…',
            }),
          );
      await loadItem();
      syncPublish();
      say('');
      // Done: back to viewing the page as visitors will.
      await setEditing(false);
      toast(at ? `Scheduled ${changes(todo.length)} for ${new Date(at).toLocaleString()}` : `Published ${changes(todo.length)}`);
    }

    const rich = richTools(() => (current?.isContentEditable ? current : null), { embeds: !!me.embeds, say });
    rich.hidden = true;

    async function activate(n) {
      current = n;
      syncField();
      const key = fieldKey(n.dataset.cms);
      // A phone or tablet version is the same kind of content as the desktop one.
      const type = entries.get(key)?.type ?? entries.get(storeKey(n.dataset.cms))?.type ?? entries.get(n.dataset.cms)?.type ?? typeOf(n);
      if (type === 'image' || type === 'link') {
        const value = await (type === 'image' ? pickImage(read(n), { focus: true }) : editLink(read(n)));
        if (value) await save(key, type, value);
        return;
      }
      if (type === 'sections') {
        const value = await editSections(read(n), { embeds: !!me.embeds });
        if (value) await save(key, type, value);
        return;
      }
      if (n.isContentEditable) return;
      before.set(n, n.innerHTML);
      started.set(n, JSON.stringify(read(n)));
      n.setAttribute('contenteditable', type === 'text' ? 'plaintext-only' : 'true');
      rich.hidden = type !== 'rich';
      n.focus();
      syncPublish();
    }

    addEventListener(
      'click',
      (e) => {
        if (!editing) return;
        const f = pageItem && e.target.closest?.(ITEM_FIELDS);
        if (f) {
          if (f.isContentEditable) return;
          e.preventDefault();
          e.stopPropagation();
          guard(() => activateItemField(f))();
          return;
        }
        const n = e.target.closest?.('[data-cms]');
        if (!n) {
          // A click on the page away from any field (not on the bar or a dialog) lets go of the selected one.
          if (current && !current.isContentEditable && e.target.id !== 'contentment-root') {
            current = null;
            syncField();
          }
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        guard(() => activate(n))();
      },
      true,
    );
    // Keyboard: Tab reaches each editable part, Enter or Space starts editing it. While editing, Escape puts the
    // text back as it was and Enter ends a one-line text (Shift+Enter is a new line in formatted text).
    const before = new WeakMap();
    const started = new WeakMap(); // what a field held when its edit began
    addEventListener(
      'keydown',
      (e) => {
        if (!editing) return;
        const f = pageItem && e.target.closest?.(ITEM_FIELDS);
        if (f) {
          if (!f.isContentEditable && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            guard(() => activateItemField(f))();
          } else if (f.isContentEditable && e.key === 'Escape') {
            e.preventDefault();
            f.textContent = itemBefore.get(f) ?? f.textContent;
            f.blur();
          } else if (f.isContentEditable && e.key === 'Enter') {
            e.preventDefault();
            f.blur();
          }
          return;
        }
        const n = e.target.closest?.('[data-cms]');
        if (!n) return;
        if (!n.isContentEditable) {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            guard(() => activate(n))();
          }
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          if (before.has(n)) n.innerHTML = before.get(n);
          n.blur();
        } else if (e.key === 'Enter' && typeOf(n) === 'text' && n.getAttribute('contenteditable') === 'plaintext-only') {
          e.preventDefault();
          n.blur();
        }
      },
      true,
    );
    const focusable = (on) => {
      for (const n of [...nodes(), ...itemFields()]) {
        if (on && !n.hasAttribute('tabindex')) {
          n.tabIndex = 0;
          n.dataset.contentmentTab = '';
        }
        if (!on && n.hasAttribute('data-contentment-tab')) {
          n.removeAttribute('tabindex');
          n.removeAttribute('data-contentment-tab');
        }
      }
    };
    addEventListener('focusout', (e) => {
      const f = e.target.closest?.('[data-cms-item="site-pages"] [data-field][contenteditable]');
      if (f) guard(() => finishItemField(f))();
      const n = e.target.closest?.('[data-cms][contenteditable]');
      // Focus moving into the toolbar or a dialog is still the same edit.
      if (n && !n.contains(e.relatedTarget) && e.relatedTarget?.id !== 'contentment-root') guard(() => finish(n))();
    });

    // Edit or View: editing outlines what can be changed; viewing shows the page as visitors will see it.
    const viewMode = button(
      'View',
      guard(() => setEditing(false)),
      'seg',
    );
    const editMode = button(
      'Edit',
      guard(() => setEditing(true)),
      'seg',
    );
    const modes = el('span', { className: 'modes', role: 'group', ariaLabel: 'Mode' }, viewMode, editMode);
    // Which screen size's version to see and edit. Desktop is what every size shows until a size has a version of its
    // own. The sizes have a bar of their own beside the main one, shown or hidden with the main bar's Screen sizes button.
    const SIZE_NAMES = { desktop: 'Desktop', tablet: 'Tablet', phone: 'Phone' };
    const sizeButtons = Object.entries(SIZE_NAMES).map(([size, label]) => {
      const b = button(
        label,
        guard(async () => {
          if (current) await finish(current);
          if (size !== 'desktop') return openDevice(size);
          if (device) return closeDevice();
          chooseSize(deskSize());
          if (editing) say('Editing what every size shows, unless a size has its own version');
        }),
        'seg',
      );
      b.dataset.size = size;
      b.title = size === 'desktop' ? 'What every screen size shows' : `See and edit the page as on a ${label.toLowerCase()}`;
      return b;
    });
    const widthInput = el('input', { type: 'number', step: 1, ariaLabel: 'Width in pixels' });
    widthInput.onchange = () => device && setWidth(Number(widthInput.value) || widths[device.size]);
    const widthBox = el('label', { title: 'Or drag the handles beside the page', hidden: true }, 'Width', widthInput, 'px');
    const rangeNote = el('span', { className: 'muted', hidden: true });
    const sizeBar = el(
      'div',
      { className: 'bar sizebar', role: 'group', ariaLabel: 'Screen size', hidden: true },
      el('span', { className: 'modes' }, ...sizeButtons),
      widthBox,
      rangeNote,
    );
    sizeBar.onmousedown = (e) => {
      if (e.target !== widthInput) e.preventDefault(); // keeps an edit under way going
    };
    // The main bar's button for the size bar. In a preview frame it closes the preview (the frame's bar is docked
    // beside the size bar outside, in the main bar's place).
    const sizesToggle = button('Screen sizes', () => (framed ? outside()?.off() : guard(() => showSizes(sizeBar.hidden))()), 'ghost');
    sizesToggle.title = 'Show or hide the Desktop, Tablet and Phone bar';
    sizesToggle.setAttribute('aria-pressed', String(framed));
    let hiddenSize = null; // the preview showing when the size bar was hidden, reopened when it is shown again
    async function showSizes(on) {
      if (!on && device) {
        const size = device.size;
        await closeDevice();
        if (device) return; // still open: the person chose to keep unsaved changes
        hiddenSize = size;
      }
      sizeBar.hidden = !on;
      sizesToggle.setAttribute('aria-pressed', String(on));
      try {
        localStorage.setItem('contentment-sizes', on ? '1' : '0');
      } catch {
        // storage refused: only this visit remembers it
      }
      if (!on) chooseSize(editing ? windowSize() : null);
      else if (hiddenSize) {
        const size = hiddenSize;
        hiddenSize = null;
        await openDevice(size); // at the width it had
      }
    }
    // Desktop: in View on a desktop window, simply the window's own size; otherwise the desktop version, chosen.
    const deskSize = () => (editing || windowSize() !== 'desktop' ? 'desktop' : null);
    function chooseSize(size) {
      chosenSize = size;
      markSize(size ?? windowSize());
      paintAll();
      syncField();
    }
    function markSize(size) {
      for (const b of sizeButtons) b.setAttribute('aria-pressed', String(b.dataset.size === size));
    }

    // Tablet and Phone show the page in a frame of that width, so the site's own layout for that size applies. Its width
    // can be dragged, or typed, within the size's range. The editor runs inside the frame, and its bar is docked here.
    const RANGES = { phone: [320, BREAKPOINTS.phone - 1], tablet: [BREAKPOINTS.phone, BREAKPOINTS.tablet - 1] };
    const widths = { phone: 390, tablet: 820 }; // what each size starts at (kept while the page is open)
    let device = null; // { size, box, overlay, frame, handles, docked }
    const clampTo = (size, w) => Math.round(Math.min(RANGES[size][1], Math.max(RANGES[size][0], w)));
    function setWidth(w) {
      if (!device) return;
      const width = (widths[device.size] = clampTo(device.size, w));
      device.box.style.width = `${width}px`;
      widthInput.value = String(width);
      for (const h of device.handles) h.setAttribute('aria-valuenow', String(width));
    }
    // What the frame's editor calls to put its bar here, beside the size bar (same site, so it may).
    const DOCK = Symbol.for('contentment.dock');
    if (!framed)
      window[DOCK] = {
        take(childBar) {
          if (!device) return false;
          device.docked?.remove();
          device.docked = document.adoptNode(childBar);
          dock().insertBefore(device.docked, sizeBar);
          // Only now, so the bars never move: this page's bar stays until the frame's is there to replace it.
          bar.hidden = true;
          return true;
        },
        off: () => guard(() => showSizes(false))(),
      };
    const outside = () => {
      try {
        return window.parent[DOCK] ?? null;
      } catch {
        return null;
      }
    };
    async function openDevice(size) {
      const label = SIZE_NAMES[size];
      if (!device) {
        const frame = el('iframe', {
          // The frame opens in the same mode (View or Edit) as this page.
          name: `contentment-frame:${size}:${editing ? 'edit' : 'view'}`,
          src: location.href.split('#')[0],
          title: `${label} preview of this page`,
        });
        const handle = (side) => {
          const h = el('div', {
            className: `device-handle ${side}`,
            tabIndex: 0,
            role: 'slider',
            ariaLabel: 'Width',
            title: 'Drag to change the width',
          });
          h.setAttribute('aria-orientation', 'horizontal');
          let start = null;
          h.addEventListener('pointerdown', (e) => {
            h.setPointerCapture(e.pointerId);
            h.classList.add('dragging');
            frame.style.pointerEvents = 'none';
            start = { x: e.clientX, w: widths[device.size] };
          });
          h.addEventListener('pointermove', (e) => {
            // The page stays centred, so each side moves by half the change.
            if (start) setWidth(start.w + (e.clientX - start.x) * 2 * (side === 'left' ? -1 : 1));
          });
          const stop = () => {
            start = null;
            h.classList.remove('dragging');
            frame.style.pointerEvents = '';
          };
          h.addEventListener('pointerup', stop);
          h.addEventListener('pointercancel', stop);
          h.addEventListener('keydown', (e) => {
            const step = e.shiftKey ? 10 : 1;
            const by = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step }[e.key];
            if (e.key === 'Home' || e.key === 'End') setWidth(RANGES[device.size][e.key === 'Home' ? 0 : 1]);
            else if (by) setWidth(widths[device.size] + by);
            else return;
            e.preventDefault();
          });
          return h;
        };
        const handles = [handle('left'), handle('right')];
        const box = el('div', { className: 'device-box' }, handles[0], frame, handles[1]);
        const stage = el('div', { className: 'device-stage' }, box);
        const overlay = el('div', { className: 'device', role: 'dialog', ariaLabel: 'Screen size preview' }, stage);
        // A page that refuses to be shown in a frame (its own X-Frame-Options or frame-ancestors) cannot be previewed this way.
        frame.addEventListener('load', () => {
          let ok;
          try {
            ok = frame.contentWindow.location.href !== 'about:blank';
          } catch {
            ok = false;
          }
          if (!ok) {
            stage.replaceChildren(
              el('p', {
                className: 'device-note',
                textContent:
                  'This page cannot be shown in a frame (the site’s own security headers refuse it). Make the browser window narrower instead: the editor follows its width.',
              }),
            );
            bar.hidden = false;
          }
        });
        overlay.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') guard(closeDevice)();
        });
        device = { size, box, overlay, frame, handles, docked: null };
        document.documentElement.style.setProperty('overflow', 'hidden');
        root().append(overlay);
      }
      // Showing one already: only the width changes (the page in the frame follows it).
      device.size = size;
      widthInput.min = String(RANGES[size][0]);
      widthInput.max = String(RANGES[size][1]);
      // Short, so the size bar fits beside the editing bar; the tooltip says it in full.
      rangeNote.textContent = `${RANGES[size][0]}–${RANGES[size][1]} px`;
      rangeNote.title = `${label}s: ${RANGES[size][0]} to ${RANGES[size][1]} pixels wide`;
      widthBox.hidden = rangeNote.hidden = false;
      for (const h of device.handles) {
        h.setAttribute('aria-valuemin', String(RANGES[size][0]));
        h.setAttribute('aria-valuemax', String(RANGES[size][1]));
      }
      markSize(size);
      setWidth(widths[size]);
    }
    /** Back to the page itself: the frame finishes its edit first, then this page shows what was saved there. */
    async function closeDevice() {
      if (!device) return;
      const child = device.frame.contentWindow;
      const answer = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve({ pending: false }), 4000);
        const listen = (e) => {
          if (e.source !== child || e.origin !== location.origin || e.data?.contentment !== 'finished') return;
          clearTimeout(timer);
          removeEventListener('message', listen);
          resolve(e.data);
        };
        addEventListener('message', listen);
        try {
          child.postMessage({ contentment: 'finish' }, location.origin);
        } catch {
          clearTimeout(timer);
          resolve({ pending: false });
        }
      });
      if (answer.pending && !(await confirmBox('Some changes in the preview are not saved. Leave it without saving them?', 'Leave')))
        return;
      device.docked?.remove();
      device.overlay.remove();
      device = null;
      bar.hidden = false;
      widthBox.hidden = rangeNote.hidden = true;
      document.documentElement.style.removeProperty('overflow');
      await reload();
      // Carry on in the mode the preview was left in.
      if (typeof answer.editing === 'boolean') await setEditing(answer.editing);
      chooseSize(deskSize());
      say(editing ? 'Back to desktop: what every size shows, unless a size has its own version' : '');
    }
    async function setEditing(on) {
      if (on === editing) return;
      if (!on) {
        if (current) await finish(current);
        for (const n of itemFields()) if (n.isContentEditable) await finishItemField(n);
        current = null;
      }
      editing = on;
      viewMode.setAttribute('aria-pressed', String(!on));
      editMode.setAttribute('aria-pressed', String(on));
      document.documentElement.classList.toggle('contentment-editing', editing);
      // In a preview frame the size is the frame's own, and follows its width. Here: editing keeps to one size (the one
      // chosen, else the window's) even if the window is resized; viewing follows the window unless Desktop was chosen
      // on a narrower one.
      if (framed) {
        chooseSize(null);
        // Remembered across pages opened inside the frame.
        window.name = window.name.replace(/:(edit|view)$/, '') + (on ? ':edit' : ':view');
      } else chooseSize(on ? (chosenSize ?? windowSize()) : windowSize() === 'desktop' ? null : chosenSize);
      placeItemButtons();
      focusable(editing);
      syncField();
      say(editing ? 'Click anything outlined, or Tab to it and press Enter' : '');
    }
    viewMode.setAttribute('aria-pressed', 'true');
    editMode.setAttribute('aria-pressed', 'false');
    const selected = () => {
      const e = current && entries.get(fieldKey(current.dataset.cms));
      if (!e) say('Click an edited item first', true);
      return e;
    };
    const reload = async () => {
      // Discarding or restoring replaces the page's text on purpose, including text that had not saved.
      for (const n of unsaved) {
        n.removeAttribute('data-contentment-unsaved');
        painted.delete(n);
      }
      unsaved.clear();
      asked.clear();
      await loadEntries();
      await loadSeo();
      await loadItem();
      [...entries.values()].forEach(refresh);
    };
    const canPublish = user.role !== 'editor';
    const mainButton = button(canPublish ? 'Publish…' : 'Ask for review…', guard(openChanges), 'primary');
    // Nothing to publish (or send for review) when everything on this page is live and no edit is under way.
    // A short status for the whole page: what is live, what is waiting, what is scheduled.
    // Clicking the status lists the changes, to compare, undo or publish them.
    const state = el('button', { type: 'button', className: 'state' });
    state.setAttribute('aria-haspopup', 'dialog');
    state.onclick = guard(openChanges);
    syncPublish = () => {
      const pending = current?.isContentEditable || itemFields().some((n) => n.isContentEditable) || saving > 0 || unsaved.size > 0;
      const docs = [
        ...pageKeys()
          .map((k) => entries.get(k))
          .filter(Boolean),
        ...(pageItem ? [pageItem] : []),
      ];
      const waiting = docs.filter((e) => e.mine);
      const sharedHere = docs.filter((e) => e.shared?.length).length;
      mainButton.disabled = !pending && !waiting.length;
      state.disabled = !pending && !waiting.length;
      mainButton.title = mainButton.disabled ? 'Everything on this page is already published' : '';
      const times = docs.flatMap((e) => e.scheduled ?? []).map((v) => v.at);
      const reviews = docs.filter((e) => e.review?.state === 'requested').length;
      const parts = [
        unsaved.size ? `${unsaved.size} not saved` : null,
        waiting.length ? `${waiting.length === 1 ? '1 unpublished change' : `${waiting.length} unpublished changes`}` : null,
        times.length ? `scheduled ${new Date(Math.min(...times)).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : null,
        reviews ? `${reviews} awaiting review` : null,
        sharedHere ? `${sharedHere} shared with you` : null,
      ].filter(Boolean);
      state.textContent = parts.length ? parts.join(' · ') : 'All published';
      state.className = `state ${unsaved.size ? 'bad' : waiting.length || times.length ? 'draft' : 'live'}`;
      state.title = waiting.length
        ? 'Your drafts are saved, and only you see them until you share or publish them. Click to see them.'
        : sharedHere
          ? 'Other people shared drafts with you: select a field to see them.'
          : '';
      syncField();
    };
    syncPublish();

    // The bar, in groups: page status | editing mode | what the selected field can do (only while one is selected)
    // | publishing | other tools | leaving. Buttons a role does not get are null and left out.
    const group = (cls, ...kids) => el('span', { className: `group ${cls}` }, ...kids.filter((k) => k != null));
    const sep = () => el('span', { className: 'sep', ariaHidden: 'true' });
    const what = el('span', { className: 'what' });
    const historyButton = button(
      'History',
      guard(async () => {
        if (current) await finish(current);
        const e = selected();
        if (e && (await history(e))) {
          await reload();
          say('Updated');
        }
      }),
    );
    // Drafts are personal: share yours with everyone or with chosen people, or keep it to yourself.
    const shareButton = button(
      'Share…',
      guard(async () => {
        if (current) await finish(current);
        const e = selected();
        if (!e?.mine) return;
        const chosen = await modal(`Share your draft of "${e.key}"`, (done) => {
          const now = e.share === 'all' ? 'all' : Array.isArray(e.share) ? 'some' : 'none';
          const radio = (value, label) =>
            el('label', { className: 'choice' }, el('input', { type: 'radio', name: 'share', value, checked: now === value }), ` ${label}`);
          const emails = el('textarea', {
            rows: 2,
            placeholder: 'name@example.com, other@example.com',
            value: Array.isArray(e.share) ? e.share.join(', ') : '',
          });
          return [
            el('p', { className: 'muted', textContent: 'Only you see your draft until you share or publish it.' }),
            radio('none', 'Only me'),
            radio('all', 'Everyone who edits this site'),
            radio('some', 'These people:'),
            emails,
            el(
              'div',
              { className: 'row' },
              button('Cancel', () => done(null)),
              button(
                'Save',
                () => {
                  const pick = emails.closest('dialog').querySelector('input[name=share]:checked')?.value;
                  const list = emails.value.split(/[\s,;]+/).filter(Boolean);
                  done(pick === 'all' ? 'all' : pick === 'some' && list.length ? list : 'none');
                },
                'primary',
              ),
            ),
          ];
        });
        if (!chosen) return;
        refresh(await api(`/entries/${encodeURIComponent(e.key)}/share`, { method: 'POST', body: { with: chosen } }));
        toast(chosen === 'none' ? 'Only you see this draft' : chosen === 'all' ? 'Shared with everyone' : `Shared with ${chosen.length}`);
      }),
    );
    // Other people's drafts shared with you: look at them, take one as your own draft, or (publishers) publish it.
    const sharedButton = button(
      'Shared drafts',
      guard(async () => {
        if (current) await finish(current);
        const e = selected();
        if (!e?.shared?.length) return;
        const picked = await modal(`Drafts of "${e.key}" shared with you`, (done) => [
          el(
            'div',
            { className: 'changes' },
            ...e.shared.map((d) =>
              el(
                'div',
                { className: 'item' },
                el(
                  'span',
                  {},
                  e.type === 'image' && d.value?.src
                    ? el('img', { src: d.value.src, alt: d.value.alt ?? '', className: 'thumb' })
                    : el('strong', { textContent: preview(e.type, d.value) || '(empty)' }),
                  el('br'),
                  el('small', { textContent: `${d.by} · ${new Date(d.at).toLocaleString()}${d.review ? ' · asked for a review' : ''}` }),
                ),
                el(
                  'span',
                  { className: 'row start' },
                  button('Use as my draft', () => done({ use: d })),
                  canPublish ? button('Publish', () => done({ publish: d }), 'primary') : null,
                ),
              ),
            ),
          ),
          el(
            'div',
            { className: 'row' },
            button('Close', () => done(null)),
          ),
        ]);
        if (picked?.use) {
          await save(e.key, e.type, picked.use.value);
          await reload();
          toast(`Copied ${picked.use.by}'s draft into yours`);
        } else if (picked?.publish) {
          const d = picked.publish;
          if (!(await confirmBox(`Publish ${d.by}'s draft of "${e.key}"?`, 'Publish'))) return;
          await api(`/entries/${encodeURIComponent(e.key)}/publish`, { method: 'POST', body: { rev: d.rev, from: d.by } });
          await reload();
          toast('Published');
        }
      }),
    );
    const discardButton = button(
      'Discard draft',
      guard(async () => {
        if (current) await finish(current);
        const e = selected();
        if (!e?.mine || !(await confirmBox(`Discard your draft of "${e.key}"?`, 'Discard'))) return;
        const r = await api(`/entries/${encodeURIComponent(e.key)}/discard`, { method: 'POST', body: { rev: e.rev } });
        if (r.removed) return location.reload();
        refresh(r);
        say('');
        toast('Draft discarded');
      }),
      'danger',
    );
    // Takes a phone or tablet version away: that size shows the desktop one again (live at once, so publishers only).
    const sameButton = button(
      'Use the desktop version',
      guard(async () => {
        if (current) await finish(current);
        const e = selected();
        if (!e) return;
        const size = SIZE_NAMES[shownSize()].toLowerCase();
        if (
          !(await confirmBox(
            `Remove the ${size} version of "${labelOf(e)}"? ${size[0].toUpperCase() + size.slice(1)}s will show the desktop version again, at once.`,
            'Remove',
          ))
        )
          return;
        await api(`/entries/${encodeURIComponent(e.key)}`, { method: 'DELETE' });
        entries.delete(e.key);
        content.delete(sizedKey(current.dataset.cms));
        translated.delete(sizedKey(current.dataset.cms));
        painted.delete(current);
        paint(current);
        syncField();
        syncPublish();
        toast(`The ${size} version was removed`);
      }),
    );
    const fieldTools = group('field', what, historyButton, sharedButton, shareButton, sameButton, discardButton);
    fieldTools.setAttribute('role', 'group');
    fieldTools.setAttribute('aria-label', 'Selected field');
    rich.classList.add('group', 'field');
    syncField = () => {
      const e = current && entries.get(fieldKey(current.dataset.cms));
      // These only mean something for a field with saved content.
      fieldTools.hidden = !(editing && current && current.isConnected && e);
      what.textContent = current ? current.dataset.cms + (shownSize() === 'desktop' ? '' : ` · ${shownSize()}`) : '';
      sameButton.hidden = !e || shownSize() === 'desktop' || user.role === 'editor' || e.status === 'unpublished';
      what.title = what.textContent;
      historyButton.hidden = !e || (e.value === null && !e.mine);
      shareButton.hidden = !e?.mine;
      shareButton.textContent = e?.share ? (e.share === 'all' ? 'Shared with everyone' : `Shared with ${e.share.length}`) : 'Share…';
      sharedButton.hidden = !e?.shared?.length;
      sharedButton.textContent =
        e?.shared?.length === 1 ? `${e.shared[0].by.split('@')[0]}'s draft` : `${e?.shared?.length ?? 0} shared drafts`;
      discardButton.hidden = !e?.mine;
    };
    mainButton.classList.add('primary');
    const ghost = (b) => {
      b?.classList.add('ghost');
      return b;
    };
    const signOut = signOutButton(me, guard);
    signOut?.classList.add('ghost', 'quiet');
    const tools = group(
      'tools',
      pageSeo
        ? ghost(
            button(
              'SEO',
              guard(async () => {
                if (current) await finish(current);
                const value = await editSeo(entries.get(pageSeo)?.value, 'SEO for this page');
                if (value) await save(pageSeo, 'seo', value);
              }),
            ),
          )
        : null,
    );
    const leave = group(
      'leave',
      ghost(
        button('Dashboard', () => {
          topWindow().location.href = ADMIN;
        }),
      ),
      signOut,
    );
    // Screen sizes sits at the right-hand end, next to the size bar it shows.
    bar.append(state, sep(), modes, fieldTools, rich, sep(), group('publish', mainButton), tools, sep(), leave, sep(), sizesToggle, msg);
    syncField();
    chooseSize(chosenSize); // marks the size shown, before editing starts
    const names = new Set(
      [...document.querySelectorAll('[data-cms-collection], [data-cms-item]')].map((n) => n.dataset.cmsCollection || n.dataset.cmsItem),
    );
    for (const name of names)
      tools.append(
        ghost(
          // Pages made in the dashboard live on its Pages screen.
          name === 'site-pages'
            ? button('Manage pages', () => {
                topWindow().location.href = `${ADMIN}/pages`;
              })
            : button(`Manage ${name}`, () => {
                topWindow().location.href = `${ADMIN}/${encodeURIComponent(name)}`;
              }),
        ),
      );
    // On an item page, editors can open that very item in the dashboard.
    const itemLink = el('span', { hidden: true, className: 'group' });
    tools.append(itemLink);
    const showHere = () => {
      const n = document.querySelector('[data-cms-item][data-cms-id]');
      itemLink.replaceChildren(
        ...(n
          ? [
              ghost(
                button(n.dataset.cmsItem === 'site-pages' ? 'Page settings' : 'Edit this item', () => {
                  location.href = `${ADMIN}/${encodeURIComponent(n.dataset.cmsItem)}/${encodeURIComponent(n.dataset.cmsId)}`;
                }),
              ),
            ]
          : []),
      );
      itemLink.hidden = !n;
    };
    new MutationObserver(showHere).observe(document.body, { attributes: true, attributeFilter: ['data-cms-id'], subtree: true });
    showHere();

    // Collection items (in lists, cards or item pages) are edited in the dashboard. In editing mode each one on the page
    // gets a button that opens it there. Sites mark their own markup with data-cms-of="name" (or data-cms-item) and data-cms-id.
    const itemButtons = el('div');
    root().append(itemButtons);
    let placed = [];
    let frame = 0;
    const placeItemButtons = () => {
      frame = 0;
      const nodes = editing
        ? [...document.querySelectorAll('[data-cms-id][data-cms-of], [data-cms-id][data-cms-item]')].filter(
            (n) => /^[\w-]+$/.test(n.dataset.cmsId) && !(n === pageNode && pageItem), // edited right here instead
          )
        : [];
      if (nodes.length !== placed.length || nodes.some((n, i) => placed[i].node !== n)) {
        placed = nodes.map((node) => {
          const name = node.dataset.cmsOf || node.dataset.cmsItem;
          const b = button(
            'Edit in dashboard',
            () => {
              location.href = `${ADMIN}/${encodeURIComponent(name)}/${encodeURIComponent(node.dataset.cmsId)}`;
            },
            'item-link',
          );
          // The name starts with the words on the button (for voice control) and says which item it opens.
          const title = node.querySelector('[data-field="title"]')?.textContent.trim();
          b.ariaLabel = `Edit in dashboard: ${title ? title.slice(0, 80) : `${name} item`}`;
          return { node, b };
        });
        itemButtons.replaceChildren(...placed.map((p) => p.b));
      }
      for (const { node, b } of placed) {
        const r = node.getBoundingClientRect();
        b.hidden = !r.width || r.bottom < 70 || r.top > innerHeight - 30;
        b.style.top = `${Math.max(6, r.top + 8)}px`;
        b.style.left = `${Math.max(140, Math.min(innerWidth - 8, r.right - 8))}px`;
      }
    };
    const placeSoon = () => {
      if (editing && !frame) frame = requestAnimationFrame(placeItemButtons);
    };
    addEventListener('scroll', placeSoon, { passive: true });
    addEventListener('resize', placeSoon);
    new MutationObserver(placeSoon).observe(document.body, { childList: true, subtree: true });
    bar.onmousedown = (e) => e.preventDefault();
    if (!(framed && outside()?.take(bar))) dock().append(bar);
    if (!framed) {
      dock().append(sizeBar);
      let wanted = false;
      try {
        wanted = localStorage.getItem('contentment-sizes') === '1';
      } catch {
        // storage refused
      }
      if (wanted) await showSizes(true);
    }
    if (framed) {
      // The bar outside asks for the edit under way to be finished before it closes this preview.
      addEventListener('message', async (e) => {
        if (e.source !== window.parent || e.origin !== location.origin || e.data?.contentment !== 'finish') return;
        if (current?.isContentEditable) await finish(current);
        for (const n of itemFields()) if (n.isContentEditable) await finishItemField(n);
        await queue.catch(() => {});
        e.source.postMessage({ contentment: 'finished', pending: pendingEdits(), editing }, location.origin);
      });
      if (window.name.endsWith(':edit')) await setEditing(true);
      // The size follows the frame's width (Tablet and Phone outside change it).
      const sayWhich = () => {
        const size = windowSize();
        if (editing)
          say(size === 'desktop' ? 'Editing what every size shows' : `Editing the ${size} version: what you change shows on ${size}s only`);
        syncField();
      };
      sayWhich();
      for (const q of Object.values(sizeQueries)) q.addEventListener('change', sayWhich);
    }
    // The dashboard's Pages screen links here with #cms-edit to start editing straight away.
    if (location.hash === '#cms-edit') {
      window.history.replaceState(window.history.state, '', location.pathname + location.search);
      guard(() => setEditing(true))();
    }
  }

  // ---- Forms built on the dashboard's Forms screen: <form data-cms-form="contact"> ----------------------------------
  const formsDone = new WeakSet();
  async function showForms() {
    for (const box of document.querySelectorAll('[data-cms-form]')) {
      if (formsDone.has(box)) continue;
      formsDone.add(box);
      const slug = box.dataset.cmsForm;
      if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(slug ?? '')) continue;
      let form = box.matches('form.cms-form') ? box : box.querySelector(':scope > form.cms-form');
      if (form) formsDone.add(form);
      // A fresh start time for the spam check (the page may have been cached), and the form itself if the server did not draw it.
      const got = await fetch(`${BASE}/api/form/${slug}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (!got) continue;
      sectionsStyle();
      if (!form) {
        // Built by the server's formHtml, which escapes every value: the same HTML the server puts in pages.
        const t = document.createElement('template');
        t.innerHTML = got.html;
        form = t.content.firstElementChild;
        if (!form) continue;
        formsDone.add(form);
        if (box.tagName === 'FORM') {
          for (const a of ['id', 'aria-label', 'aria-labelledby']) if (box.hasAttribute(a)) form.setAttribute(a, box.getAttribute(a));
          box.replaceWith(form);
        } else box.replaceChildren(form);
      }
      const started = form.querySelector('input[name="cms_t"]');
      if (started) started.value = got.started;
      form.addEventListener('submit', (e) => sendForm(e, form, slug));
    }
  }
  async function sendForm(e, form, slug) {
    e.preventDefault();
    const submit = form.querySelector('.cms-form-submit');
    const status = form.querySelector('.cms-form-status');
    if (submit?.disabled) return;
    const body = {};
    for (const [k, v] of new FormData(form)) body[k] = Object.hasOwn(body, k) ? [].concat(body[k], v) : v;
    body.cms_page = location.pathname + location.search;
    for (const p of form.querySelectorAll('.cms-error')) {
      p.hidden = true;
      p.textContent = '';
    }
    for (const x of form.querySelectorAll('[aria-invalid]')) x.removeAttribute('aria-invalid');
    if (submit) submit.disabled = true;
    if (status) status.textContent = 'Sending…';
    try {
      const r = await fetch(form.getAttribute('action'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const out = await r.json().catch(() => ({}));
      if (r.ok) {
        const done = el('p', { className: 'cms-form-done', textContent: out.message ?? 'Thank you.' });
        done.tabIndex = -1;
        form.classList.add('cms-form-sent');
        form.replaceChildren(done);
        done.focus();
        return;
      }
      let firstBad = null;
      for (const [name, message] of Object.entries(out.errors ?? {})) {
        const p = document.getElementById(`cms-${slug}-${name}-error`);
        if (p) {
          p.textContent = message;
          p.hidden = false;
        }
        for (const x of form.querySelectorAll(`[name="${CSS.escape(name)}"]`)) {
          x.setAttribute('aria-invalid', 'true');
          if (p) x.setAttribute('aria-errormessage', p.id);
          firstBad ??= x;
        }
      }
      if (status) status.textContent = out.error ?? 'It could not be sent. Please try again.';
      firstBad?.focus();
    } catch {
      if (status) status.textContent = 'It could not be sent. Check your connection and try again.';
    } finally {
      if (submit) submit.disabled = false;
    }
  }

  async function init() {
    let me = {};
    if (ALWAYS_CHECK || /(?:^|; )contentment_editor=1/.test(document.cookie)) {
      me = await api('/me').catch(() => ({}));
      csrf = me.csrf ?? null;
    }
    const showCollections = () => renderCollections().catch((e) => console.warn('[contentment]', e.message));
    const forms = () => showForms().catch((e) => console.warn('[contentment]', e.message));
    await showCollections();
    forms();
    // Lists, and forms in sections, that are drawn after load.
    new MutationObserver(() => (showCollections(), forms())).observe(document.body, { childList: true, subtree: true });
    if (me.user) return startEditor(me);
    const visit = async () => {
      await load('/content', (found) => {
        for (const [k, v] of Object.entries(found)) putContent(k, v);
      });
      paintAll();
    };
    await visit();
    // Catch elements that frameworks render after load.
    watch(visit);
  }
  const start = () => init().catch((e) => console.warn('[contentment]', e.message));
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', start);
  else start();
})();
