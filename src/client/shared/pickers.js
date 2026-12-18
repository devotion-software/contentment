// Dialogs for choosing a picture (and its focal point), editing sections and links, and picking a time.
import { api } from './api.js';
import { thumbnail } from './env.js';
import { richTools } from './rich.js';
import { button, el, field, modal } from './ui.js';
import { upload } from './upload.js';

// The media library's list, shared by every picker opened within a short while (and changing folders), so it is not
// fetched again each time. An upload from a picker asks again.
let mediaCache = null;
function mediaList(fresh = false) {
  if (fresh || !mediaCache || Date.now() - mediaCache.at > 30000) {
    const list = api('/media');
    mediaCache = { at: Date.now(), list };
    list.catch(() => {
      if (mediaCache?.list === list) mediaCache = null;
    });
  }
  return mediaCache.list;
}

/**
 * Chooses a picture. With { focus: true }, also its focal point: the part kept in view when the page crops the
 * picture to fit. It is set by clicking the preview, or with the arrow keys.
 */
export function pickImage(current, { focus: withFocus = false } = {}) {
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
    // Pictures can be narrowed to one folder of the media library.
    const folderPick = el('select', { ariaLabel: 'Folder', hidden: true });
    let wanted = 'all';
    folderPick.onchange = () => {
      wanted = folderPick.value;
      show().catch((e) => (msg.textContent = e.message));
    };
    const show = async ({ fresh = false } = {}) => {
      const all = (await mediaList(fresh)).filter((m) => m.mime.startsWith('image/'));
      const folders = [...new Set(all.map((m) => m.folder).filter(Boolean))].sort();
      folderPick.hidden = !folders.length;
      folderPick.replaceChildren(
        el('option', { value: 'all', textContent: 'All folders' }),
        el('option', { value: '', textContent: 'Not in a folder' }),
        ...folders.map((f) => el('option', { value: f, textContent: f })),
      );
      if (wanted !== 'all' && wanted !== '' && !folders.includes(wanted)) wanted = 'all';
      folderPick.value = wanted;
      const items = all.filter((m) => wanted === 'all' || (m.folder ?? '') === wanted);
      grid.replaceChildren(
        ...items.map((m) => {
          const b = button('', () => {
            if (src.value !== m.url) focus = null;
            src.value = m.url;
            if (withFocus) drawFocus();
          });
          // The name beside it names the button, so the thumbnail itself is decorative.
          // A small copy, loaded once it scrolls into view: a library can hold hundreds of large pictures.
          b.append(el('img', { src: thumbnail(m), alt: '', loading: 'lazy', decoding: 'async' }), m.name);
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
        await show({ fresh: true });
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
      folderPick,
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
export const SECTION_LABELS = {
  text: 'Text',
  image: 'Picture',
  columns: 'Columns',
  button: 'Button',
  quote: 'Quote',
  divider: 'Divider',
  html: 'HTML',
  form: 'Form',
  gallery: 'Gallery',
  table: 'Table',
  accordion: 'Questions and answers',
  file: 'File download',
  embed: 'Embed',
  synced: 'Synced block',
};
const EMBED_HELP =
  'Paste the address of a YouTube or Vimeo video, a Spotify or SoundCloud page, a Loom video, or a Google Maps “Embed a map” link.';
const SYNCED_NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;
/**
 * Saves sections as a new synced block (the page key block:<name>) and publishes it where this person may: it shows
 * nowhere until a page that places it is published. Resolves to the name, or null if cancelled.
 */
export async function makeSynced(blocks) {
  const name = await modal('Make a synced block', (done) => {
    const box = el('input', { placeholder: 'e.g. opening-hours', maxLength: 60, spellcheck: false });
    const msg = el('p', { className: 'msg error' });
    const ok = () => {
      const v = box.value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      if (!SYNCED_NAME.test(v)) return (msg.textContent = 'Use letters, digits and dashes.');
      done(v);
    };
    setTimeout(() => box.focus());
    return [
      el('p', {
        className: 'muted',
        textContent: 'A synced block is saved once and placed on many pages. Changing it changes every page that shows it.',
      }),
      field('Name', box),
      msg,
      el(
        'div',
        { className: 'row' },
        button('Cancel', () => done(null)),
        button('Make synced block', ok, 'primary'),
      ),
    ];
  });
  if (!name) return null;
  const key = `block:${name}`;
  const saved = await api(`/entries/${encodeURIComponent(key)}`, { method: 'PUT', body: { type: 'sections', value: blocks, rev: 0 } });
  await api(`/entries/${encodeURIComponent(key)}/publish`, { method: 'POST', body: { rev: saved.rev } }).catch(() => {
    /* editors cannot publish: it waits for a publisher on the Blocks screen */
  });
  return name;
}
export function editSections(start, { embeds = false, ok = 'Save draft' } = {}) {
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
          count.append(...[2, 3, 4].map((n) => el('option', { value: n, textContent: `${n} columns`, selected: n === b.columns.length })));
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
        case 'gallery': {
          const layout = el('select', { ariaLabel: 'Layout' });
          layout.append(
            el('option', { value: 'grid', textContent: 'Grid', selected: b.layout !== 'slider' }),
            el('option', { value: 'slider', textContent: 'Slider (scrolls sideways)', selected: b.layout === 'slider' }),
          );
          layout.onchange = () => (b.layout = layout.value);
          const cols = el('select', { ariaLabel: 'Columns' });
          cols.append(...[2, 3, 4, 5].map((n) => el('option', { value: n, textContent: `${n} across`, selected: n === (b.columns ?? 3) })));
          cols.onchange = () => (b.columns = Number(cols.value));
          const pics = el(
            'div',
            { className: 'sec-gallery' },
            ...b.images.map((img, j) =>
              el(
                'div',
                { className: 'sec-gallery-item' },
                img.src
                  ? el('img', { src: img.src, alt: img.alt, className: 'sec-img' })
                  : el('span', { className: 'muted', textContent: 'No picture' }),
                input(img.caption, 'Caption (optional)', (v) => (img.caption = v), `Caption ${j + 1}`),
                el(
                  'span',
                  { className: 'row start' },
                  button('Change', async () => {
                    const picked = await pickImage({ src: img.src, alt: img.alt, focus: img.focus }, { focus: true });
                    if (picked) Object.assign(img, picked);
                    draw();
                  }),
                  button('Remove', () => {
                    b.images.splice(j, 1);
                    draw();
                  }),
                ),
              ),
            ),
          );
          return [
            el('div', { className: 'row start' }, layout, cols),
            pics,
            button('Add a picture', async () => {
              const picked = await pickImage({ src: '', alt: '' }, { focus: true });
              if (picked?.src) b.images.push({ caption: '', ...picked });
              draw();
            }),
          ];
        }
        case 'table': {
          const width = Math.max(1, ...b.rows.map((r) => r.length));
          const grid = el('table', { className: 'sec-table' });
          grid.append(
            ...b.rows.map((r, y) =>
              el(
                'tr',
                {},
                ...Array.from({ length: width }, (_, x) => {
                  const cell = input(r[x], y === 0 && b.header ? 'Heading' : '', (v) => (r[x] = v), `Row ${y + 1}, column ${x + 1}`);
                  // Pasting rows from a spreadsheet (tabs between cells) fills the table from here.
                  cell.addEventListener('paste', (e) => {
                    const text = e.clipboardData?.getData('text/plain') ?? '';
                    if (!/[\t\n]/.test(text.trim())) return;
                    e.preventDefault();
                    text
                      .replace(/\r/g, '')
                      .replace(/\n$/, '')
                      .split('\n')
                      .forEach((line, dy) => {
                        const target = (b.rows[y + dy] ??= []);
                        line.split('\t').forEach((v, dx) => (target[x + dx] = v));
                      });
                    draw();
                  });
                  return el('td', {}, cell);
                }),
              ),
            ),
          );
          const header = el('input', {
            type: 'checkbox',
            checked: b.header !== false,
            style: 'display:inline;width:auto;margin:0 6px 0 0',
          });
          header.onchange = () => {
            b.header = header.checked;
            draw();
          };
          return [
            input(b.caption, 'Caption (optional)', (v) => (b.caption = v), 'Table caption'),
            el('label', {}, header, 'The first row is headings'),
            el('div', { className: 'sec-table-wrap' }, grid),
            el(
              'div',
              { className: 'row start' },
              button('Add row', () => {
                b.rows.push(Array(width).fill(''));
                draw();
              }),
              button('Add column', () => {
                for (const r of b.rows) r[width] = '';
                draw();
              }),
              b.rows.length > 1
                ? button('Remove last row', () => {
                    b.rows.pop();
                    draw();
                  })
                : null,
              width > 1
                ? button('Remove last column', () => {
                    for (const r of b.rows) r.length = width - 1;
                    draw();
                  })
                : null,
            ),
            el('p', { className: 'muted', textContent: 'Tip: paste cells copied from a spreadsheet into any box.' }),
          ];
        }
        case 'accordion': {
          const faq = el('input', { type: 'checkbox', checked: !!b.faq, style: 'display:inline;width:auto;margin:0 6px 0 0' });
          faq.onchange = () => (b.faq = faq.checked);
          return [
            el('label', {}, faq, 'These are frequently asked questions (tells search engines)'),
            ...b.items.map((x, j) =>
              el(
                'div',
                { className: 'sec-qa' },
                input(x.question, 'Question or heading', (v) => (x.question = v), `Question ${j + 1}`),
                richBox(
                  () => x.answer,
                  (v) => (x.answer = v),
                  `Answer ${j + 1}`,
                ),
                b.items.length > 1
                  ? button('Remove', () => {
                      b.items.splice(j, 1);
                      draw();
                    })
                  : null,
              ),
            ),
            button('Add a question', () => {
              b.items.push({ question: '', answer: '<p></p>' });
              draw();
            }),
          ];
        }
        case 'file': {
          // Any file in the media library, or a new upload.
          const pick = el('select', { ariaLabel: 'File' });
          pick.append(el('option', { value: '', textContent: b.href ? b.label || b.href : 'Loading files…' }));
          let files = [];
          api('/media')
            .then((list) => {
              files = list;
              pick.replaceChildren(
                el('option', { value: '', textContent: list.length ? 'Choose a file…' : 'Nothing uploaded yet' }),
                ...list.map((m) => el('option', { value: m.url, textContent: m.name, selected: m.url === b.href })),
              );
            })
            .catch(() => {});
          const use = (m) =>
            Object.assign(b, {
              href: m.url,
              label: b.label || m.name,
              kind: m.file.split('.').pop().toUpperCase().slice(0, 10),
              size: m.size,
            });
          pick.onchange = () => {
            const m = files.find((f) => f.url === pick.value);
            if (m) use(m);
            draw();
          };
          const file = el('input', { type: 'file', ariaLabel: 'Upload a file' });
          file.onchange = async () => {
            if (!file.files[0]) return;
            try {
              use(await upload(file.files[0]));
            } catch (e) {
              alert(e.message);
            }
            draw();
          };
          return [pick, field('Or upload one', file), input(b.label, 'Link text, e.g. Price list', (v) => (b.label = v), 'Link text')];
        }
        case 'embed':
          return [
            input(b.url, 'https://www.youtube.com/watch?v=…', (v) => (b.url = v), 'Address to embed'),
            input(b.title, 'What it is, for screen readers', (v) => (b.title = v), 'Title'),
            el('p', { className: 'muted', textContent: EMBED_HELP }),
          ];
        case 'synced': {
          const pick = el('select', { ariaLabel: 'Synced block' });
          pick.append(el('option', { value: b.block ?? '', textContent: b.block || 'Loading…' }));
          api('/synced-blocks')
            .then((list) => {
              pick.replaceChildren(
                el('option', { value: '', textContent: list.length ? 'Choose a synced block…' : 'No synced blocks yet' }),
                ...list.map((x) =>
                  el('option', {
                    value: x.name,
                    textContent: `${x.name}${x.status === 'unpublished' ? ' (not published)' : ''}`,
                    selected: x.name === b.block,
                  }),
                ),
              );
            })
            .catch(() => {});
          pick.onchange = () => (b.block = pick.value);
          return [
            pick,
            el('p', {
              className: 'muted',
              textContent: 'The same content everywhere it is placed. Change it on the dashboard’s Blocks screen.',
            }),
          ];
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
          // Saving a block once to place it on other pages too.
          const reuse =
            b.type === 'synced'
              ? null
              : button('Make synced…', async () => {
                  try {
                    const name = await makeSynced([b]);
                    if (name) blocks.splice(i, 1, { type: 'synced', block: name });
                  } catch (e) {
                    alert(e.message);
                  }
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
              el('span', { className: 'row' }, up, down, reuse, remove),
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
        add('Gallery', () => ({ type: 'gallery', layout: 'grid', columns: 3, images: [] })),
        add('Table', () => ({
          type: 'table',
          header: true,
          caption: '',
          rows: [
            ['', ''],
            ['', ''],
          ],
        })),
        add('Questions', () => ({ type: 'accordion', faq: false, items: [{ question: '', answer: '<p></p>' }] })),
        add('File', () => ({ type: 'file', href: '', label: '', kind: '' })),
        add('Embed', () => ({ type: 'embed', url: '', title: '' })),
        add('Synced block', () => ({ type: 'synced', block: '' })),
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

export function editLink(current) {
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

export function askTime() {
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
