// The Media screen: uploading, finding, viewing, editing and removing files.
import { canPublish } from './access.js';
import { open } from './app.js';
import { ago, guard, head, input, toast } from './base.js';
import { when } from './drafts.js';
import { mediaUi } from './pages.js';
import { me } from './session.js';
import { viewMedia } from './viewer.js';
import { api, inTurns } from '../shared/api.js';
import { BASE, thumbnail } from '../shared/env.js';
import { button, confirmBox, el, field, modal } from '../shared/ui.js';
import { apiUpload, upload } from '../shared/upload.js';

export const mediaViews = {
  async Media() {
    const ui = mediaUi;
    // After a change this screen made itself, the list it already has is changed to match instead of read again.
    let items = ui.kept ?? (await api('/media'));
    ui.kept = null;
    for (const id of [...ui.selected]) if (!items.some((m) => m.id === id)) ui.selected.delete(id);
    if (ui.open && !items.some((m) => m.id === ui.open)) ui.open = null;
    /** Draws the screen again: patch(items) gives the list as it now is, or with no patch the list is read again. */
    const redraw = (patch) => {
      ui.kept = patch ? patch(items) : null;
      return open('Media', { push: false });
    };
    const added = (...rows) => redraw((xs) => [...rows.filter((r) => r?.id), ...xs.filter((x) => !rows.some((r) => r?.id === x.id))]);
    // Folders only group files here: a file keeps its address wherever it is filed.
    const folders = [...new Set(items.map((m) => m.folder).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true }),
    );
    if (ui.folder !== 'all' && ui.folder !== '' && !folders.includes(ui.folder)) ui.folder = 'all';
    // New uploads go into the folder being looked at.
    const fileHere = async (m) =>
      ui.folder && ui.folder !== 'all' && m?.id ? api(`/media/${m.id}`, { method: 'PATCH', body: { folder: ui.folder } }) : m;
    /** Asks which folder: resolves to a name, null (no folder), or undefined when cancelled. */
    const askFolder = (title, now) =>
      modal(title, (done) => {
        const fresh = el('option', { value: '', textContent: 'New folder…' });
        fresh.dataset.fresh = '';
        const pick = el(
          'select',
          {},
          el('option', { value: '', textContent: 'No folder' }),
          ...folders.map((f) => el('option', { value: f, textContent: f })),
          fresh,
        );
        pick.value = now ?? '';
        const isNew = () => pick.selectedOptions[0] === fresh;
        const name = input({ maxLength: 60, placeholder: 'Folder name' });
        const named = field('New folder', name);
        named.style.display = 'none';
        pick.onchange = () => {
          named.style.display = isNew() ? '' : 'none';
          if (isNew()) name.focus();
        };
        return [
          field('Folder', pick),
          named,
          el(
            'div',
            { className: 'row' },
            button('Cancel', () => done(undefined)),
            button('Move', () => done(isNew() ? name.value.trim() || null : pick.value || null), 'primary'),
          ),
        ];
      });

    const file = input({
      type: 'file',
      accept:
        'image/png,image/jpeg,image/gif,image/webp,application/pdf,.txt,.csv,.md,text/plain,text/csv,text/markdown,video/mp4,video/webm',
      multiple: true,
    });
    file.onchange = guard(async () => {
      const n = file.files.length;
      const rows = [];
      for (const f of file.files) rows.unshift(await fileHere(await upload(f)));
      if (n === 1 && rows[0]?.id) ui.open = rows[0].id;
      await added(...rows);
      toast(n === 1 ? 'Uploaded.' : `Uploaded ${n} files.`);
    });
    const fromUrl = button(
      'From a web address…',
      guard(async () => {
        const got = await modal('Upload from a web address', (done) => {
          const url = input({ type: 'url', placeholder: 'https://example.com/picture.jpg', required: true });
          const name = input({ placeholder: 'Optional' });
          setTimeout(() => url.focus());
          return [
            el('p', { className: 'muted', textContent: 'The server downloads the file and checks it like any upload.' }),
            field('Address', url),
            field('Name', name),
            el(
              'div',
              { className: 'row' },
              button('Cancel', () => done(null)),
              button('Upload', () => done({ url: url.value.trim(), name: name.value.trim() || undefined }), 'primary'),
            ),
          ];
        });
        if (!got?.url) return;
        const m = await fileHere(await api('/media/from-url', { method: 'POST', body: got }));
        ui.open = m.id;
        await added(m);
        toast('Uploaded.');
      }),
    );

    // Search, sort and the grid.
    const SORTS = {
      new: ['Newest uploads', (a, b) => b.createdAt - a.createdAt],
      old: ['Oldest uploads', (a, b) => a.createdAt - b.createdAt],
      edited: ['Recently edited', (a, b) => b.updatedAt - a.updatedAt],
      name: ['Name A–Z', (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })],
      size: ['Largest first', (a, b) => b.size - a.size],
    };
    const search = input({ type: 'search', placeholder: 'Search by name or description', value: ui.search, ariaLabel: 'Search media' });
    const sort = el(
      'select',
      { ariaLabel: 'Sort' },
      ...Object.entries(SORTS).map(([k, [label]]) => el('option', { value: k, textContent: label })),
    );
    sort.value = ui.sort;
    const kinds = el(
      'select',
      { ariaLabel: 'Type' },
      ...[
        ['all', 'All types'],
        ['image', 'Pictures'],
        ['video', 'Videos'],
        ['text', 'Text and data'],
        ['pdf', 'PDFs'],
      ].map(([v, t]) => el('option', { value: v, textContent: t })),
    );
    kinds.value = ui.kind;
    const inFolder = (f) => items.filter((m) => (m.folder ?? '') === f).length;
    const folderPick = el(
      'select',
      { ariaLabel: 'Folder' },
      el('option', { value: 'all', textContent: 'All folders' }),
      el('option', { value: '', textContent: `Not in a folder (${inFolder('')})` }),
      ...folders.map((f) => el('option', { value: f, textContent: `${f} (${inFolder(f)})` })),
    );
    folderPick.value = ui.folder;
    const grid = el('div', { className: 'tiles media-grid' });
    const count = el('span', { className: 'muted' });
    const selBar = el('div', { className: 'sel-bar', role: 'region', ariaLabel: 'Selected files' });
    const detail = el('aside', { className: 'card media-detail' });
    const size = (m) => (m.size >= 1048576 ? `${(m.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(m.size / 1024))} KB`);
    const dims = (m) => (m.width ? `${m.width} × ${m.height}` : null);
    const isPic = (m) => m.mime.startsWith('image/');
    const isVideo = (m) => m.mime.startsWith('video/');
    const kindOf = (m) => (isPic(m) ? 'image' : isVideo(m) ? 'video' : m.mime.startsWith('text/') ? 'text' : 'pdf');
    const typeLabel = (m) => m.file.split('.').pop().toUpperCase();
    // Video tiles fetch their first frame only once they come near the screen, not all at once on opening.
    const seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting) {
            seen.unobserve(e.target);
            e.target.src = e.target.dataset.src;
          }
      },
      { rootMargin: '200px' },
    );
    const lazyVideo = (m) => {
      const v = el('video', { preload: 'metadata', muted: true, ariaHidden: 'true' });
      v.dataset.src = `${m.url}#t=0.1`;
      seen.observe(v);
      return v;
    };
    // A tile's picture: the picture itself, a video's first frame, or the file's type.
    const thumb = (m) =>
      isPic(m)
        ? el('img', { src: thumbnail(m), alt: m.alt || m.name, loading: 'lazy', decoding: 'async' })
        : isVideo(m)
          ? lazyVideo(m)
          : el('span', { textContent: typeLabel(m) });
    const shown = () => {
      const q = ui.search.trim().toLowerCase();
      return items
        .filter((m) => ui.kind === 'all' || kindOf(m) === ui.kind)
        .filter((m) => ui.folder === 'all' || (m.folder ?? '') === ui.folder)
        .filter((m) => !q || `${m.name} ${m.alt} ${m.path ?? ''}`.toLowerCase().includes(q))
        .sort(SORTS[ui.sort][1]);
    };
    const drawGrid = () => {
      const list = shown();
      const files = (n) => `${n} ${n === 1 ? 'file' : 'files'}`;
      count.textContent = list.length === items.length ? files(items.length) : `${list.length} of ${files(items.length)}`;
      grid.replaceChildren(
        ...list.map((m) => {
          const pick = el('input', { type: 'checkbox', checked: ui.selected.has(m.id), ariaLabel: `Select ${m.name}` });
          pick.onclick = (e) => e.stopPropagation();
          pick.onchange = () => {
            if (pick.checked) ui.selected.add(m.id);
            else ui.selected.delete(m.id);
            tile.classList.toggle('picked', pick.checked);
            drawSel();
          };
          // The name is the button that opens the details (the checkbox beside it selects); a click anywhere on the
          // tile opens them too.
          const open = el('button', {
            type: 'button',
            className: 'name',
            textContent: m.name,
            title: m.name,
            ariaLabel: `${m.name}: details`,
          });
          const tile = el(
            'div',
            { className: `tile${ui.selected.has(m.id) ? ' picked' : ''}${ui.open === m.id ? ' current' : ''}` },
            el('label', { className: 'pick' }, pick),
            el('div', { className: 'pic' }, thumb(m)),
            el(
              'div',
              { className: 'body' },
              open,
              el('div', {
                className: 'hint',
                textContent: [ui.folder === 'all' && m.folder ? `📁 ${m.folder}` : null, dims(m), size(m)].filter(Boolean).join(' · '),
              }),
              el('div', {
                className: 'hint',
                textContent: m.updatedAt > m.createdAt + 1000 ? `Edited ${ago(m.updatedAt)}` : `Uploaded ${ago(m.createdAt)}`,
                title: `Uploaded ${when(m.createdAt)}`,
              }),
            ),
          );
          const choose = () => {
            ui.open = m.id;
            for (const t of grid.children) t.classList.toggle('current', t === tile);
            drawDetail();
          };
          tile.onclick = choose;
          return tile;
        }),
      );
      if (!list.length)
        grid.append(el('div', { className: 'list empty', textContent: items.length ? 'No files match.' : 'Nothing uploaded yet.' }));
    };
    // Drawn once typing pauses, not on every key (a big library redraws hundreds of tiles).
    let typing;
    search.oninput = () => {
      clearTimeout(typing);
      typing = setTimeout(() => {
        ui.search = search.value;
        drawGrid();
      }, 150);
    };
    sort.onchange = () => {
      ui.sort = sort.value;
      drawGrid();
    };
    kinds.onchange = () => {
      ui.kind = kinds.value;
      drawGrid();
    };
    folderPick.onchange = () => {
      ui.folder = folderPick.value;
      drawGrid();
      drawSel();
    };

    // Several files at once.
    const drawSel = () => {
      const picked = items.filter((m) => ui.selected.has(m.id));
      // Runs a change on every chosen file, a few at a time; those that worked are unselected and the screen drawn
      // again, then any failures are reported.
      const settle = async (list, fn) => {
        const out = await inTurns(list, fn);
        for (const r of out) if (r.ok) ui.selected.delete(r.item.id);
        await redraw();
        const failed = out.filter((r) => !r.ok);
        if (failed.length)
          throw new Error(
            `${out.length - failed.length} done. Not done: ${failed.map((r) => `${r.item.name} (${r.error.message})`).join(', ')}`,
          );
      };
      selBar.hidden = !picked.length;
      if (!picked.length) return selBar.replaceChildren();
      const all = shown();
      selBar.replaceChildren(
        el('strong', { textContent: `${picked.length} selected` }),
        button(all.every((m) => ui.selected.has(m.id)) ? 'Select none' : `Select all ${all.length}`, () => {
          if (all.every((m) => ui.selected.has(m.id))) ui.selected.clear();
          else for (const m of all) ui.selected.add(m.id);
          drawGrid();
          drawSel();
        }),
        button(
          'Copy addresses',
          guard(async () => {
            await navigator.clipboard.writeText(picked.map((m) => location.origin + m.url).join('\n'));
            toast(`Copied ${picked.length} addresses.`);
          }),
        ),
        button(
          'Move to folder…',
          guard(async () => {
            const to = await askFolder(`Move ${picked.length === 1 ? picked[0].name : `${picked.length} files`}`, picked[0].folder);
            if (to === undefined) return;
            await settle(picked, (m) => api(`/media/${m.id}`, { method: 'PATCH', body: { folder: to } }));
            toast(`Moved ${picked.length === 1 ? '1 file' : `${picked.length} files`} ${to ? `to ${to}` : 'out of its folder'}.`);
          }),
        ),
        button(
          'Duplicate',
          guard(async () => {
            await settle(picked, (m) => api(`/media/${m.id}/duplicate`, { method: 'POST' }));
            toast(`Duplicated ${picked.length} files.`);
          }),
        ),
        canPublish
          ? button(
              'Delete',
              guard(async () => {
                if (
                  !(await confirmBox(
                    me.bin
                      ? `Delete ${picked.length} files? They go to the bin for ${me.bin} days; pages using them show broken files until they are restored.`
                      : `Delete ${picked.length} files? Pages using them will show broken files. This cannot be undone.`,
                    'Delete',
                  ))
                )
                  return;
                await settle(picked, (m) => api('/media/' + m.id, { method: 'DELETE' }));
                toast(me.bin ? `Moved ${picked.length} files to the bin.` : `Deleted ${picked.length} files.`);
              }),
              'danger',
            )
          : null,
        button('Clear', () => {
          ui.selected.clear();
          drawGrid();
          drawSel();
        }),
      );
    };

    // The chosen file: its details, and what can be done to it.
    const replaceIn = (m, row) => {
      items = items.map((x) => (x.id === m.id ? row : x));
    };
    const drawDetail = () => {
      const m = items.find((x) => x.id === ui.open);
      detail.hidden = !m;
      if (!m) return detail.replaceChildren();
      const name = input({ value: m.name, maxLength: 200 });
      const alt = el('textarea', { value: m.alt ?? '', rows: 2, maxLength: 500 });
      const ext = m.url.split('?')[0].split('.').pop();
      const path = input({ value: m.path ?? '', placeholder: `e.g. animals/biscuit.${ext}`, spellcheck: false });
      const folderList = el('datalist', { id: 'cms-folders' }, ...folders.map((f) => el('option', { value: f })));
      const folder = input({ value: m.folder ?? '', maxLength: 60, placeholder: 'No folder' });
      folder.setAttribute('list', 'cms-folders');
      const facts = el('dl', { className: 'facts' });
      const fact = (k, v) => v && facts.append(el('dt', { textContent: k }), el('dd', { textContent: v, title: v }));
      fact('Type', m.mime.split('/')[1].toUpperCase());
      fact('Size', size(m));
      fact('Dimensions', dims(m) && `${dims(m)} px`);
      fact('Uploaded', when(m.createdAt));
      if (m.updatedAt > m.createdAt + 1000) fact('Edited', when(m.updatedAt));
      const save = button(
        'Save details',
        guard(async () => {
          const row = await api(`/media/${m.id}`, {
            method: 'PATCH',
            body: { name: name.value, alt: alt.value, path: path.value.trim() || null, folder: folder.value.trim() || null },
          });
          replaceIn(m, row);
          drawGrid();
          drawDetail();
          toast('Saved.');
        }),
        'primary',
      );
      const replace = input({ type: 'file', accept: `${m.mime},.${m.file.split('.').pop()}`, hidden: true });
      replace.onchange = guard(async () => {
        const f = replace.files[0];
        if (!f) return;
        replaceIn(m, await apiUpload(`/media/${m.id}/file`, f, 'PUT'));
        drawGrid();
        drawDetail();
        toast('Replaced.');
      });
      // Replace with a file from this computer or from a web address; either way it must be the same type.
      const replaceFrom = async () => {
        const got = await modal(`Replace ${m.name}`, (done) => {
          const url = input({ type: 'url', placeholder: `https://example.com/picture.${ext}` });
          return [
            el('p', {
              className: 'muted',
              textContent: `Every page using it will show the new file. It must be another ${ext.toUpperCase()} file.`,
            }),
            el(
              'div',
              { className: 'row start' },
              button('Choose a file…', () => done({ file: true }), 'primary'),
            ),
            field('Or from a web address', url),
            el(
              'div',
              { className: 'row' },
              button('Cancel', () => done(null)),
              button('Replace from address', () => url.value.trim() && done({ url: url.value.trim() })),
            ),
          ];
        });
        if (!got) return;
        if (got.file) return replace.click();
        const shown = el('p', { className: 'muted', textContent: 'Downloading…' });
        detail.prepend(shown);
        try {
          replaceIn(m, await api(`/media/${m.id}/from-url`, { method: 'PUT', body: { url: got.url } }));
        } finally {
          shown.remove();
        }
        drawGrid();
        drawDetail();
        toast('Replaced.');
      };
      const resize = async () => {
        const got = await modal(`Resize ${m.name}`, (done) => {
          const width = input({ type: 'number', min: 16, max: m.width - 1, value: Math.round(m.width / 2) });
          const height = el('p', { className: 'muted' });
          const show = () =>
            (height.textContent = `New size: ${width.value} × ${Math.round((m.height * Number(width.value)) / m.width) || 0} px (now ${m.width} × ${m.height}).`);
          width.oninput = show;
          show();
          return [
            field('Width in pixels', width),
            height,
            el(
              'div',
              { className: 'row' },
              button('Cancel', () => done(null)),
              canPublish ? button('Replace this file', () => done({ width: Number(width.value), copy: false })) : null,
              button('Save as a copy', () => done({ width: Number(width.value), copy: true }), 'primary'),
            ),
          ];
        });
        if (!got) return;
        const row = await api(`/media/${m.id}/resize`, { method: 'POST', body: got });
        if (got.copy) {
          ui.open = row.id;
          await added(row);
          toast('Copy made.');
        } else {
          replaceIn(m, row);
          drawGrid();
          drawDetail();
          toast('Resized.');
        }
      };
      // Crop, turn and mirror: drawn here as the server will make it (turned, then mirrored, then cropped).
      const cropRotate = async () => {
        const pic = new Image();
        pic.src = m.url;
        await pic.decode();
        const got = await modal(`Crop and rotate ${m.name}`, (done) => {
          let rotate = 0;
          let flip = false;
          let ratio = 0; // 0: free
          let W = 0;
          let H = 0;
          let box = { x: 0, y: 0, w: 0, h: 0 };
          const canvas = el('canvas');
          const crop = el('div', { className: 'crop', tabIndex: 0, ariaLabel: 'Crop area: drag to move, or use the arrow keys' });
          const HANDLES = { nw: [0, 0], n: [50, 0], ne: [100, 0], e: [100, 50], se: [100, 100], s: [50, 100], sw: [0, 100], w: [0, 50] };
          const handles = Object.entries(HANDLES).map(([name, [x, y]]) => {
            const h = el('span', { className: 'h' });
            h.dataset.h = name;
            Object.assign(h.style, { left: `${x}%`, top: `${y}%`, cursor: `${name}-resize` });
            return h;
          });
          crop.append(...handles);
          const stage = el('div', { className: 'stage' }, canvas, crop);
          const size = el('span', { className: 'size', ariaLive: 'polite' });
          let k = 1; // screen pixels per picture pixel
          const place = () => {
            Object.assign(crop.style, {
              left: `${box.x * k}px`,
              top: `${box.y * k}px`,
              width: `${box.w * k}px`,
              height: `${box.h * k}px`,
            });
            size.textContent = `${Math.round(box.w)} × ${Math.round(box.h)} px`;
            // With a fixed shape, only the corners change the size.
            for (const h of handles) h.hidden = !!ratio && h.dataset.h.length === 1;
          };
          // The largest box of the chosen shape, in the middle.
          const fill = () => {
            let w = W;
            let h = H;
            if (ratio) {
              if (W / H > ratio) w = H * ratio;
              else h = W / ratio;
            }
            box = { x: (W - w) / 2, y: (H - h) / 2, w, h };
          };
          const draw = () => {
            const side = rotate % 180 !== 0;
            [W, H] = side ? [m.height, m.width] : [m.width, m.height];
            const maxW = Math.min(760, innerWidth * 0.96 - 36);
            const maxH = Math.max(200, Math.min(520, innerHeight * 0.94 - 210));
            k = Math.min(maxW / W, maxH / H, 1);
            const cw = Math.round(W * k);
            const ch = Math.round(H * k);
            Object.assign(stage.style, { width: `${cw}px`, height: `${ch}px` });
            const dpr = devicePixelRatio || 1;
            canvas.width = Math.round(cw * dpr);
            canvas.height = Math.round(ch * dpr);
            const c = canvas.getContext('2d');
            c.setTransform(dpr, 0, 0, dpr, 0, 0);
            c.translate(cw / 2, ch / 2);
            if (flip) c.scale(-1, 1);
            c.rotate((rotate * Math.PI) / 180);
            c.drawImage(pic, (-m.width * k) / 2, (-m.height * k) / 2, m.width * k, m.height * k);
            place();
          };
          const reset = () => {
            draw();
            fill();
            place();
          };
          // Turning a mirrored picture turns the other way underneath, so it looks right on screen.
          const turn = (deg) => {
            rotate = (rotate + (flip ? -deg : deg) + 360) % 360;
            draw();
            fill();
            place();
          };
          const MIN = 8;
          const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
          let drag = null;
          crop.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            crop.focus();
            crop.setPointerCapture(e.pointerId);
            drag = { h: e.target.dataset.h ?? 'move', x: e.clientX, y: e.clientY, start: { ...box } };
          });
          crop.addEventListener('pointermove', (e) => {
            if (!drag) return;
            const dx = (e.clientX - drag.x) / k;
            const dy = (e.clientY - drag.y) / k;
            const s = drag.start;
            if (drag.h === 'move') {
              box = { ...s, x: clamp(s.x + dx, 0, W - s.w), y: clamp(s.y + dy, 0, H - s.h) };
            } else if (ratio && drag.h.length === 2) {
              // A corner with a fixed shape: the opposite corner stays put.
              const ax = drag.h.includes('w') ? s.x + s.w : s.x;
              const ay = drag.h.includes('n') ? s.y + s.h : s.y;
              const px = clamp((drag.h.includes('w') ? s.x : s.x + s.w) + dx, 0, W);
              const py = clamp((drag.h.includes('n') ? s.y : s.y + s.h) + dy, 0, H);
              let w = Math.max(Math.abs(px - ax), MIN);
              let h = Math.max(Math.abs(py - ay), MIN);
              if (w / h > ratio) w = h * ratio;
              else h = w / ratio;
              w = Math.min(w, drag.h.includes('w') ? ax : W - ax);
              h = Math.min(h, drag.h.includes('n') ? ay : H - ay);
              if (w / h > ratio) w = h * ratio;
              else h = w / ratio;
              box = { x: drag.h.includes('w') ? ax - w : ax, y: drag.h.includes('n') ? ay - h : ay, w, h };
            } else {
              let { x, y, w, h } = s;
              if (drag.h.includes('w')) {
                x = clamp(s.x + dx, 0, s.x + s.w - MIN);
                w = s.x + s.w - x;
              }
              if (drag.h.includes('e')) w = clamp(s.w + dx, MIN, W - s.x);
              if (drag.h.includes('n')) {
                y = clamp(s.y + dy, 0, s.y + s.h - MIN);
                h = s.y + s.h - y;
              }
              if (drag.h.includes('s')) h = clamp(s.h + dy, MIN, H - s.y);
              box = { x, y, w, h };
            }
            place();
          });
          const stop = () => (drag = null);
          crop.addEventListener('pointerup', stop);
          crop.addEventListener('pointercancel', stop);
          crop.addEventListener('keydown', (e) => {
            const step = e.shiftKey ? 10 : 1;
            const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
            if (!d) return;
            e.preventDefault();
            box = { ...box, x: clamp(box.x + d[0], 0, W - box.w), y: clamp(box.y + d[1], 0, H - box.h) };
            place();
          });
          const shape = el(
            'select',
            { ariaLabel: 'Shape' },
            ...[
              ['0', 'Free shape'],
              ['orig', 'Original shape'],
              ['1', 'Square'],
              ['1.3333', '4:3'],
              ['1.5', '3:2'],
              ['1.7778', '16:9'],
              ['0.8', '4:5 (tall)'],
            ].map(([value, textContent]) => el('option', { value, textContent })),
          );
          shape.onchange = () => {
            ratio = shape.value === 'orig' ? W / H : Number(shape.value);
            fill();
            place();
          };
          const result = (copy) => {
            const r = { x: Math.round(box.x), y: Math.round(box.y) };
            const crop = {
              left: r.x,
              top: r.y,
              width: Math.min(Math.round(box.w), W - r.x),
              height: Math.min(Math.round(box.h), H - r.y),
            };
            const whole = crop.width === W && crop.height === H;
            if (!rotate && !flip && whole) return toast('Nothing to change yet: crop, turn or mirror the picture first.');
            done({ rotate, flip, crop: whole ? null : crop, copy });
          };
          reset();
          return [
            el(
              'div',
              { className: 'cropper' },
              el(
                'div',
                { className: 'tools' },
                button('↺ Turn left', () => turn(270)),
                button('↻ Turn right', () => turn(90)),
                button('⇋ Mirror', () => {
                  flip = !flip;
                  box.x = W - box.x - box.w;
                  draw();
                }),
                shape,
                button('Reset', () => {
                  rotate = 0;
                  flip = false;
                  shape.value = '0';
                  ratio = 0;
                  draw();
                  reset();
                }),
                size,
              ),
              stage,
            ),
            el(
              'div',
              { className: 'row' },
              button('Cancel', () => done(null)),
              canPublish ? button('Replace this file', () => result(false)) : null,
              button('Save as a copy', () => result(true), 'primary'),
            ),
          ];
        });
        if (!got) return;
        const row = await api(`/media/${m.id}/edit`, { method: 'POST', body: got });
        if (got.copy) {
          ui.open = row.id;
          await added(row);
          toast('Copy made.');
        } else {
          replaceIn(m, row);
          drawGrid();
          drawDetail();
          toast('Saved.');
        }
      };
      detail.replaceChildren(
        isVideo(m)
          ? el('video', { className: 'media-video', src: m.url, controls: true, preload: 'metadata', ariaLabel: m.name })
          : (() => {
              // Pictures: the box fits the picture, and clicking it opens the viewer. Other files: a tile with their type.
              const box = el(
                'button',
                { type: 'button', className: `media-preview${isPic(m) ? ' pic' : ''}`, title: 'View', ariaLabel: `View ${m.name}` },
                isPic(m) ? el('img', { src: m.url, alt: m.alt || m.name }) : el('span', { textContent: typeLabel(m) }),
              );
              box.onclick = () => viewMedia(items, m);
              return box;
            })(),
        el('h2', { textContent: m.name }),
        facts,
        field('Name', name),
        isPic(m) ? field('Description for people who cannot see it (alt text)', alt) : null,
        field('Folder', folder),
        folderList,
        el(
          'label',
          {},
          'Address',
          el('div', { className: 'addr' }, el('span', { textContent: `${BASE}/media/` }), path),
          el('span', {
            className: 'hint',
            textContent: 'Optional. Earlier addresses keep working, so pages using this file never break.',
          }),
        ),
        el('div', { className: 'actions' }, save),
        el('h3', { textContent: 'More' }),
        el(
          'div',
          { className: 'actions' },
          button(
            'Copy address',
            guard(async () => {
              await navigator.clipboard.writeText(location.origin + m.url);
              toast('Address copied.');
            }),
          ),
          button('View', () => viewMedia(items, m)),
          el('a', { className: 'button', href: m.url, target: '_blank', rel: 'noopener', textContent: 'Open ↗' }),
          canPublish ? button('Replace…', guard(replaceFrom)) : null,
          replace,
          isPic(m) && m.mime !== 'image/gif' ? button('Crop and rotate…', guard(cropRotate)) : null,
          isPic(m) && m.width > 16 && m.mime !== 'image/gif' ? button('Resize…', guard(resize)) : null,
          button(
            'Duplicate',
            guard(async () => {
              const row = await api(`/media/${m.id}/duplicate`, { method: 'POST' });
              ui.open = row.id;
              await added(row);
              toast('Duplicated.');
            }),
          ),
          canPublish
            ? button(
                'Delete',
                guard(async () => {
                  const ask = me.bin
                    ? `Delete ${m.name}? It goes to the bin for ${me.bin} days; pages using it show a broken file until it is restored.`
                    : `Delete ${m.name}? Pages using it will show a broken file. This cannot be undone.`;
                  if (!(await confirmBox(ask, 'Delete'))) return;
                  await api('/media/' + m.id, { method: 'DELETE' });
                  ui.selected.delete(m.id);
                  await redraw((xs) => xs.filter((x) => x.id !== m.id));
                  toast(me.bin ? 'Moved to the bin.' : 'Deleted.');
                }),
                'danger',
              )
            : null,
        ),
      );
    };
    drawGrid();
    drawSel();
    drawDetail();
    const uploadButton = el('label', { className: 'button primary upload-button' }, 'Upload files', file);
    return [
      head(
        'Media',
        'Pictures, videos, PDFs and text files you can use on your pages. Choose one to view, rename, replace or copy it, or give it an address.',
        uploadButton,
        fromUrl,
      ),
      el('div', { className: 'media-bar' }, search, folderPick, kinds, sort, count),
      selBar,
      el('div', { className: 'media-body' }, grid, detail),
    ];
  },
};
