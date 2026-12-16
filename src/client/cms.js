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
  const ALWAYS_CHECK = false; // the server flips this when the host site handles logins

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
    if (ours) {
      img.srcset = WIDTHS.map((w) => `${value.src}?w=${w} ${w}w`).join(', ');
      img.sizes ||= '100vw';
    } else img.removeAttribute('srcset');
  }

  async function api(path, { method = 'GET', body, raw, withHeaders } = {}) {
    const headers = {};
    if (csrf) headers['x-csrf-token'] = csrf;
    if (body !== undefined && !raw) headers['content-type'] = 'application/json';
    const res = await fetch(BASE + '/api' + path, {
      method,
      headers,
      body: raw ? body : body && JSON.stringify(body),
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status });
    return withHeaders ? { data, headers: res.headers } : data;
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
    .bar { position: fixed; z-index: 2147483000; left: 50%; bottom: 16px; transform: translateX(-50%); display: flex; flex-wrap: wrap; gap: 4px; align-items: center; justify-content: center; width: max-content; max-width: 94vw; padding: 6px; box-sizing: border-box; background: rgba(255, 255, 255, .78); -webkit-backdrop-filter: blur(16px) saturate(1.6); backdrop-filter: blur(16px) saturate(1.6); border: 1px solid rgba(23, 32, 42, .12); border-radius: 14px; box-shadow: 0 10px 34px rgba(16, 24, 40, .22), 0 1px 2px rgba(16, 24, 40, .08); }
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
    .sec-img { max-height: 90px; max-width: 160px; border-radius: 6px; object-fit: cover; }
    .sec-add { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 10px; }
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
      d.append(el('h2', { textContent: title }), ...build(done));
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
      format('H2', 'formatBlock', 'h2', 'Heading'),
      format('H3', 'formatBlock', 'h3', 'Subheading'),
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
      format('Clear', 'removeFormat', null, 'Remove formatting'),
    );
    return wrap;
  }

  function pickImage(current) {
    return modal('Image', (done) => {
      const src = el('input', { value: current.src || '' });
      const alt = el('input', { value: current.alt || '', placeholder: 'Describe the image' });
      const grid = el('div', { className: 'grid' });
      const msg = el('div', { className: 'msg error' });
      const show = async () => {
        const items = (await api('/media')).filter((m) => m.mime.startsWith('image/'));
        grid.replaceChildren(
          ...items.map((m) => {
            const b = button('', () => {
              src.value = m.url;
            });
            b.append(el('img', { src: m.url, alt: m.name }), m.name);
            return b;
          }),
        );
      };
      const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp' });
      file.onchange = async () => {
        try {
          msg.textContent = '';
          src.value = (await upload(file.files[0])).url;
          await show();
        } catch (e) {
          msg.textContent = e.message;
        }
      };
      show().catch((e) => {
        msg.textContent = e.message;
      });
      return [
        field('Upload new', file),
        msg,
        grid,
        field('Image address', src),
        field('Alt text', alt),
        el(
          'div',
          { className: 'row' },
          button('Cancel', () => done(null)),
          button('Use image', () => done({ src: src.value, alt: alt.value }), 'primary'),
        ),
      ];
    });
  }

  /** Add, change, reorder and remove the sections of one area. Resolves to the new list, or null if cancelled. */
  // Declared before editSections: the dashboard calls it from a copy of this script that stops before the page code.
  const SECTION_LABELS = { text: 'Text', image: 'Picture', columns: 'Columns', button: 'Button', quote: 'Quote', divider: 'Divider' };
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
                  const picked = await pickImage({ src: b.src, alt: b.alt });
                  if (picked) Object.assign(b, picked);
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
            return el(
              'section',
              { className: 'sec' },
              el(
                'div',
                { className: 'sec-head' },
                el('span', { textContent: `${i + 1}. ${SECTION_LABELS[b.type]}` }),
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
            location.href = me.logoutUrl;
          })
        : null;
    return button(
      'Sign out',
      guard(async () => {
        await api('/logout', { method: 'POST' });
        location.reload();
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
      n.setAttribute(
        'href',
        n.dataset.cmsHref.replace(/\{(\w+)\}/g, (m, k) => encodeURIComponent(item[k] ?? '')),
      );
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
  // Which language this page is in: a /fr/ prefix, else the page's own lang attribute. Translations are stored as "key@fr".
  const here = (() => {
    if (!LANGUAGES) return { lang: null, path: location.pathname };
    const prefix = LANGUAGES.all.find(
      (l) => l !== LANGUAGES.default && (location.pathname === `/${l}` || location.pathname.startsWith(`/${l}/`)),
    );
    if (prefix) return { lang: prefix, path: location.pathname.slice(prefix.length + 1) || '/' };
    const own = (document.documentElement.lang || '').toLowerCase().split('-')[0];
    return { lang: LANGUAGES.all.includes(own) && own !== LANGUAGES.default ? own : null, path: location.pathname };
  })();
  const storeKey = (key) => (here.lang ? `${key}@${here.lang}` : key);
  const baseKey = (key) => (here.lang && key.endsWith(`@${here.lang}`) ? key.slice(0, -(here.lang.length + 1)) : key);
  const translated = new Set(); // base keys that have a translation for this page
  /** Puts a record into the page's content, a translation winning over the original. */
  function putContent(key, record) {
    const base = baseKey(key);
    if (base !== key) translated.add(base);
    else if (translated.has(base)) return;
    content.set(base, record);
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
          default:
            return null;
        }
      })
      .filter(Boolean);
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

  function paint(n) {
    const item = content.get(n.dataset.cms);
    if (!item || painted.get(n) === item || n.isContentEditable || unsaved.has(n)) return;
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

  function read(n) {
    switch (typeOf(n)) {
      case 'sections': {
        const stored = content.get(n.dataset.cms);
        if (stored?.type === 'sections') return stored.value;
        // Never saved: what the page shows becomes the first text section.
        return n.innerHTML.trim() ? [{ type: 'text', html: n.innerHTML }] : [];
      }
      case 'rich':
        return n.innerHTML;
      case 'image':
        return { src: n.getAttribute('src') || '', alt: n.alt };
      case 'link':
        return { href: n.getAttribute('href') || '', text: n.textContent };
      default:
        return n.textContent;
    }
  }

  /** Fetches records for keys on the page that we have not asked about yet. */
  const asked = new Set();
  async function load(path, use) {
    const keys = [...new Set(nodes().flatMap((n) => (here.lang ? [n.dataset.cms, storeKey(n.dataset.cms)] : [n.dataset.cms])))].filter(
      (k) => !asked.has(k) && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}(@[a-z]{2,3})?$/.test(k),
    );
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
      [data-cms][data-contentment-unsaved] { outline: 2px solid #c62828 !important; outline-offset: 2px; }`,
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
      const stored = entries.get(storeKey(current.dataset.cms));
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
    const itemApi = pageNode && /^[\w-]+$/.test(pageNode.dataset.cmsId) ? `/collections/site-pages/items/${pageNode.dataset.cmsId}` : null;
    let pageItem = null; // as the API describes it for this person: their draft, or what is live
    const ITEM_FIELDS = '[data-cms-item="site-pages"] [data-field="title"], [data-cms-item="site-pages"] [data-field="body"]';
    const itemFields = () => (pageItem ? [...pageNode.querySelectorAll('[data-field="title"], [data-field="body"]')] : []);
    const showItem = () => {
      if (!pageItem?.mine) return; // the page already shows what is live
      for (const n of itemFields()) {
        const v = pageItem.value?.[n.dataset.field];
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
      } catch {
        pageItem = null; // not theirs to edit (limited access): the page stays as it is
      }
      showItem();
    };
    await loadItem();
    /** The page's own change, as one line in the publish and review lists. */
    const itemChange = () => ({
      item: true,
      key: 'This page’s title and content',
      type: 'text',
      value: pageItem.value?.title ?? '',
      status: pageItem.status,
      rev: pageItem.rev,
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
        const value = await editSections(pageItem.value?.body ?? [], { embeds: !!me.embeds });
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
    const pageKeys = () => [...new Set([...nodes().map((n) => storeKey(n.dataset.cms)), ...(pageSeo ? [pageSeo] : [])])];

    async function finish(n) {
      if (!n.isContentEditable) return;
      n.removeAttribute('contenteditable');
      rich.hidden = true;
      const value = read(n);
      painted.delete(n);
      if (await save(storeKey(n.dataset.cms), typeOf(n), value)) {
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

    /** Editors cannot publish: they ask a publisher to look at what changed on this page. */
    async function askReview() {
      if (current) await finish(current);
      await queue;
      if (failed) {
        failed = false;
        throw new Error('A change did not save. Reload and check before asking.');
      }
      const todo = pageKeys()
        .map((k) => entries.get(k))
        .filter((e) => e?.mine); // your own drafts: other people's are theirs to send
      if (pageItem?.mine) todo.unshift(itemChange());
      if (!todo.length) return say('Nothing to review');
      const note = await modal('Ask for a review', (done) => {
        const text = el('textarea', { rows: 4, maxLength: 1000, placeholder: 'What should the reviewer look at?' });
        return [
          el('p', { textContent: `These ${changes(todo.length)} will be sent to a publisher:` }),
          changeList(todo),
          field('Note (optional)', text),
          el(
            'div',
            { className: 'row' },
            button('Cancel', () => done(null)),
            button('Send', () => done(text.value), 'primary'),
          ),
        ];
      });
      if (note === null) return;
      for (const e of todo)
        if (e.item) await api(`${itemApi}/review`, { method: 'POST', body: { rev: e.rev, note } });
        else refresh(await api(`/entries/${encodeURIComponent(e.key)}/review`, { method: 'POST', body: { rev: e.rev, note } }));
      await loadItem();
      syncPublish();
      say('');
      toast('Sent for review');
    }

    const KINDS = { text: 'Text', rich: 'Formatted text', image: 'Image', link: 'Link', seo: 'Search and sharing' };
    const changes = (n) => (n === 1 ? '1 change' : `${n} changes`);
    /** The changes about to be published or reviewed, one line each, so people know what they are agreeing to. */
    const changeList = (todo) =>
      el(
        'div',
        { className: 'changes' },
        ...todo.map((e) => {
          const lang = e.key.match(/@([\w-]+)$/)?.[1];
          return el(
            'div',
            { className: 'item' },
            el(
              'span',
              {},
              el('strong', { textContent: preview(e.type, e.value) || '(empty)' }),
              el('br'),
              el('small', {
                textContent: [KINDS[e.type] ?? e.type, e.type === 'seo' ? null : e.key, lang && `language: ${lang}`]
                  .filter(Boolean)
                  .join(' · '),
              }),
            ),
            el('small', { className: 'tag', textContent: e.status === 'unpublished' ? 'New' : e.status === 'changed' ? 'Edited' : 'Live' }),
          );
        }),
      );

    async function publish(at) {
      if (current) await finish(current);
      await queue;
      if (failed) {
        failed = false;
        throw new Error('A change did not save. Reload and check before publishing.');
      }
      const todo = pageKeys()
        .map((k) => entries.get(k))
        .filter((e) => e?.mine); // your own drafts; drafts shared with you are published from the field
      if (pageItem?.mine) todo.unshift(itemChange());
      if (!todo.length) return say('Nothing to publish');
      const ok = await modal(
        at ? `Schedule ${changes(todo.length)} for ${new Date(at).toLocaleString()}?` : `Publish ${changes(todo.length)} on this page?`,
        (done) => [
          changeList(todo),
          el(
            'div',
            { className: 'row' },
            button('Cancel', () => done(null)),
            button(at ? 'Schedule' : 'Publish', () => done(true), 'primary'),
          ),
        ],
      );
      if (!ok) return;
      for (const e of todo)
        if (e.item) await api(`${itemApi}/publish`, { method: 'POST', body: { rev: e.rev, at } });
        else refresh(await api(`/entries/${encodeURIComponent(e.key)}/publish`, { method: 'POST', body: { rev: e.rev, at } }));
      await loadItem();
      syncPublish();
      say('');
      toast(
        at
          ? `Scheduled ${todo.length === 1 ? '1 change' : `${todo.length} changes`}`
          : `Published ${todo.length === 1 ? '1 change' : `${todo.length} changes`}`,
      );
    }

    const rich = richTools(() => (current?.isContentEditable ? current : null), { embeds: !!me.embeds, say });
    rich.hidden = true;

    async function activate(n) {
      current = n;
      syncField();
      const key = storeKey(n.dataset.cms);
      const type = entries.get(key)?.type ?? entries.get(n.dataset.cms)?.type ?? typeOf(n);
      if (type === 'image' || type === 'link') {
        const value = await (type === 'image' ? pickImage : editLink)(read(n));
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

    const scheduleButton =
      user.role !== 'editor'
        ? button(
            'Schedule',
            guard(async () => {
              const at = await askTime();
              if (at) await publish(at);
            }),
            'outline',
          )
        : null;
    const toggle = button(
      'Edit page',
      guard(async () => {
        if (editing && current) await finish(current);
        editing = !editing;
        toggle.classList.toggle('on', editing);
        toggle.textContent = editing ? 'Done editing' : 'Edit page';
        document.documentElement.classList.toggle('contentment-editing', editing);
        placeItemButtons();
        focusable(editing);
        syncField();
        say(editing ? 'Click anything outlined, or Tab to it and press Enter' : '');
      }),
    );
    const selected = () => {
      const e = current && entries.get(storeKey(current.dataset.cms));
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
    const mainButton = canPublish
      ? button(
          'Publish',
          guard(() => publish()),
          'primary',
        )
      : button(
          'Ask for review',
          guard(() => askReview()),
          'primary',
        );
    // Nothing to publish (or send for review) when everything on this page is live and no edit is under way.
    // A short status for the whole page: what is live, what is waiting, what is scheduled.
    const state = el('span', { className: 'state' });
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
      if (scheduleButton) scheduleButton.disabled = mainButton.disabled;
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
        ? 'Your drafts are saved, and only you see them until you share or publish them.'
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
    const fieldTools = group('field', what, historyButton, sharedButton, shareButton, discardButton);
    fieldTools.setAttribute('role', 'group');
    fieldTools.setAttribute('aria-label', 'Selected field');
    rich.classList.add('group', 'field');
    syncField = () => {
      const e = current && entries.get(storeKey(current.dataset.cms));
      // These only mean something for a field with saved content.
      fieldTools.hidden = !(editing && current && current.isConnected && e);
      what.textContent = current?.dataset.cms ?? '';
      what.title = what.textContent;
      historyButton.hidden = !e || (e.value === null && !e.mine);
      shareButton.hidden = !e?.mine;
      shareButton.textContent = e?.share ? (e.share === 'all' ? 'Shared with everyone' : `Shared with ${e.share.length}`) : 'Share…';
      sharedButton.hidden = !e?.shared?.length;
      sharedButton.textContent =
        e?.shared?.length === 1 ? `${e.shared[0].by.split('@')[0]}'s draft` : `${e?.shared?.length ?? 0} shared drafts`;
      discardButton.hidden = !e?.mine;
    };
    toggle.classList.add('mode');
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
    bar.append(
      state,
      sep(),
      toggle,
      fieldTools,
      rich,
      sep(),
      group('publish', mainButton, scheduleButton),
      tools,
      sep(),
      group(
        'leave',
        ghost(
          button('Dashboard', () => {
            location.href = ADMIN;
          }),
        ),
        signOut,
      ),
      msg,
    );
    syncField();
    const names = new Set(
      [...document.querySelectorAll('[data-cms-collection], [data-cms-item]')].map((n) => n.dataset.cmsCollection || n.dataset.cmsItem),
    );
    for (const name of names)
      tools.append(
        ghost(
          // Pages made in the dashboard live on its Pages screen.
          name === 'site-pages'
            ? button('Manage pages', () => {
                location.href = `${ADMIN}/pages`;
              })
            : button(`Manage ${name}`, () => {
                location.href = `${ADMIN}/${encodeURIComponent(name)}`;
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
          b.ariaLabel = `Edit this ${name} item in the dashboard`;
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
    root().append(bar);
    // The dashboard's Pages screen links here with #cms-edit to start editing straight away.
    if (location.hash === '#cms-edit') {
      window.history.replaceState(window.history.state, '', location.pathname + location.search);
      toggle.click();
    }
  }

  async function init() {
    let me = {};
    if (ALWAYS_CHECK || /(?:^|; )contentment_editor=1/.test(document.cookie)) {
      me = await api('/me').catch(() => ({}));
      csrf = me.csrf ?? null;
    }
    const showCollections = () => renderCollections().catch((e) => console.warn('[contentment]', e.message));
    await showCollections();
    new MutationObserver(showCollections).observe(document.body, { childList: true, subtree: true });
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
