// The rich-text toolbar, shared by the page editor and the dashboard.
import { editLink, pickImage } from './pickers.js';
import { button, el, field, modal } from './ui.js';

// ---- Rich-text toolbar, shared by the page editor and the dashboard ------------------
export const esc = (t) =>
  String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** A YouTube or Vimeo address as the address of its player, or null. The server checks again. */
export function embedUrl(text) {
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
export function richTools(getBox, { embeds = false, say = () => {} } = {}) {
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
