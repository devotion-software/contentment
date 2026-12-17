// The media viewer: pictures, videos, PDFs and text files (shown as text, a table or Markdown).
import { el } from '../shared/ui.js';

/**
 * Media viewer: the file at full size over the dashboard. Pictures fit the window, or show at their real size
 * (click or Z); the arrow keys step through the other files; Escape closes. PDFs are served as downloads for safety,
 * so they get their details and a download button.
 */
export function viewMedia(list, start) {
  let at = Math.max(0, list.indexOf(start));
  let actual = false;
  const d = el('dialog', { className: 'viewer', ariaLabel: 'File viewer' });
  const stage = el('div', { className: 'stage' });
  const caption = el('div', { className: 'caption' });
  const close = () => {
    d.close();
    d.remove();
  };
  const step = (by) => {
    at = (at + by + list.length) % list.length;
    actual = false;
    draw();
  };
  const tool = (label, fn, text) => {
    const b = el('button', { type: 'button', ariaLabel: label, title: label, textContent: text });
    b.onclick = fn;
    return b;
  };
  const sizeTool = tool('Fit / real size (Z)', () => ((actual = !actual), draw()), '⤢');
  const draw = () => {
    const m = list[at];
    sizeTool.hidden = !m.mime.startsWith('image/');
    stage.classList.toggle('actual', actual);
    if (m.mime.startsWith('image/')) {
      const img = el('img', { src: m.url, alt: m.alt || m.name });
      img.onclick = () => {
        actual = !actual;
        draw();
      };
      stage.replaceChildren(img);
    } else if (m.mime.startsWith('video/')) {
      stage.replaceChildren(el('video', { src: m.url, controls: true, preload: 'metadata', ariaLabel: m.name }));
    } else if (m.mime.startsWith('text/')) {
      stage.replaceChildren(el('p', { className: 'muted', textContent: 'Opening…' }));
      showText(m, stage, () => list[at] === m).catch((e) => stage.replaceChildren(el('p', { textContent: e.message })));
    } else
      stage.replaceChildren(
        el(
          'div',
          { className: 'file' },
          el('strong', { textContent: 'PDF' }),
          el('p', { textContent: 'PDFs open as a download, so nothing in them can run inside your site.' }),
          el('a', { className: 'button primary', href: m.url, download: m.name, textContent: 'Download' }),
        ),
      );
    caption.replaceChildren(
      el('strong', { textContent: m.name }),
      el('span', {
        textContent: [
          m.width && `${m.width} × ${m.height} px`,
          `${Math.max(1, Math.round(m.size / 1024))} KB`,
          list.length > 1 && `${at + 1} of ${list.length}`,
        ]
          .filter(Boolean)
          .join(' · '),
      }),
    );
  };
  d.append(
    stage,
    el(
      'div',
      { className: 'viewer-bar' },
      caption,
      el(
        'span',
        { className: 'tools' },
        list.length > 1 ? tool('Previous (←)', () => step(-1), '←') : null,
        list.length > 1 ? tool('Next (→)', () => step(1), '→') : null,
        sizeTool,
        tool('Close (Esc)', close, '✕'),
      ),
    ),
  );
  d.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  d.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
    else if ((e.key === 'z' || e.key === 'Z') && list[at].mime.startsWith('image/')) ((actual = !actual), draw());
    else return;
    e.preventDefault();
  });
  // A click on the dark area around the file closes it.
  d.addEventListener('click', (e) => e.target === d && close());
  draw();
  document.body.append(d);
  d.showModal();
}

// ---- Text files in the viewer: shown as text, a table or formatted Markdown, always built from text nodes ------
export const TEXT_LIMIT = 2 * 1024 * 1024; // characters shown; longer files say they were cut

/** Shows a text file in the viewer. still() says whether the viewer still shows this file. */
export async function showText(m, stage, still) {
  const r = await fetch(m.url, { credentials: 'same-origin' });
  if (!r.ok) throw new Error('Could not open this file');
  let text = await r.text();
  const cut = text.length > TEXT_LIMIT;
  if (cut) text = text.slice(0, TEXT_LIMIT);
  if (!still()) return;
  const doc = el('div', { className: 'doc' });
  const note = (t) => el('p', { className: 'doc-note', textContent: t });
  if (m.mime === 'text/csv') {
    const { rows, more } = parseCsv(text, 1000);
    const width = Math.max(0, ...rows.map((r) => r.length));
    const [first = [], ...rest] = rows;
    doc.append(
      el(
        'div',
        { className: 'doc-table' },
        el(
          'table',
          {},
          el('thead', {}, el('tr', {}, ...Array.from({ length: width }, (_, i) => el('th', { textContent: first[i] ?? '' })))),
          el(
            'tbody',
            {},
            ...rest.map((r) => el('tr', {}, ...Array.from({ length: width }, (_, i) => el('td', { textContent: r[i] ?? '' })))),
          ),
        ),
      ),
    );
    if (more || cut) doc.append(note('Only the first 1,000 rows are shown. Download the file to see all of it.'));
  } else if (m.mime === 'text/markdown') {
    const formatted = el('div', { className: 'md' }, ...markdownNodes(text));
    const plain = el('pre', { textContent: text, hidden: true });
    const toggle = el('button', { type: 'button', className: 'doc-toggle', textContent: 'Show as plain text' });
    toggle.onclick = () => {
      plain.hidden = !plain.hidden;
      formatted.hidden = !plain.hidden;
      toggle.textContent = plain.hidden ? 'Show as plain text' : 'Show formatted';
    };
    doc.append(toggle, formatted, plain);
    if (cut) doc.append(note('The file is long: only its start is shown.'));
  } else {
    doc.append(el('pre', { textContent: text }));
    if (cut) doc.append(note('The file is long: only its start is shown.'));
  }
  stage.replaceChildren(doc);
}

/** CSV (comma, semicolon or tab separated, with "quoted" cells) as rows of cells, at most max rows. */
export function parseCsv(text, max) {
  const head = text.split('\n', 1)[0];
  const sep = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= max) return { rows, more: i < text.length - 1 };
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return { rows, more: false };
}

/**
 * Markdown as page elements: headings, paragraphs, lists, quotes, code, rules, **bold**, *italic*, `code` and
 * [links](https://…). Everything is made with text nodes, so HTML in the file shows as text and never runs; links
 * are kept only for web, mail, page and #anchor addresses.
 */
export function markdownNodes(text) {
  const inline = (s) => {
    const nodes = [];
    const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(\[([^\]]+)\]\(([^)\s]+)\))/g;
    let last = 0;
    for (let m; (m = re.exec(s)); last = re.lastIndex) {
      if (m.index > last) nodes.push(document.createTextNode(s.slice(last, m.index)));
      if (m[1]) nodes.push(el('code', { textContent: m[1].slice(1, -1) }));
      else if (m[2]) nodes.push(el('strong', { textContent: m[2].slice(2, -2) }));
      else if (m[3]) nodes.push(el('em', { textContent: m[3].slice(1, -1) }));
      else if (/^(https?:|mailto:|\/(?!\/)|#)/i.test(m[6]))
        nodes.push(el('a', { textContent: m[5], href: m[6], target: '_blank', rel: 'noopener noreferrer' }));
      else nodes.push(document.createTextNode(m[0]));
    }
    if (last < s.length) nodes.push(document.createTextNode(s.slice(last)));
    return nodes;
  };
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const LIST = /^\s*(?:[-*+]|\d+[.)])\s+/;
  const BLOCK = /^(?:#{1,6}\s|```|>|\s*(?:[-*+]|\d+[.)])\s)/;
  const out = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (/^```/.test(line)) {
      const code = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
      i++;
      out.push(el('pre', {}, el('code', { textContent: code.join('\n') })));
    } else if (heading) {
      out.push(el(`h${Math.min(6, heading[1].length + 1)}`, {}, ...inline(heading[2])));
      i++;
    } else if (LIST.test(line)) {
      const list = el(/^\s*\d/.test(line) ? 'ol' : 'ul');
      for (; i < lines.length && LIST.test(lines[i]); i++) list.append(el('li', {}, ...inline(lines[i].replace(LIST, ''))));
      out.push(list);
    } else if (/^>/.test(line)) {
      const quote = [];
      for (; i < lines.length && /^>/.test(lines[i]); i++) quote.push(lines[i].replace(/^>\s?/, ''));
      out.push(el('blockquote', {}, ...inline(quote.join(' '))));
    } else if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push(el('hr'));
      i++;
    } else if (!line.trim()) i++;
    else {
      const para = [];
      for (; i < lines.length && lines[i].trim() && !BLOCK.test(lines[i]); i++) para.push(lines[i]);
      if (!para.length) para.push(lines[i++]);
      out.push(el('p', {}, ...inline(para.join(' '))));
    }
  }
  return out;
}
