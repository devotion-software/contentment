// What changed between two versions: words added and removed in text, field by field for items and settings, block by
// block for sections. Everything is shown as text (never as HTML), so a version cannot run anything here.
import { SECTION_LABELS } from './pickers.js';
import { el } from './ui.js';

const INS = 'background:#dcfce7;color:#14532d;text-decoration:none;border-radius:3px;padding:0 1px';
const DEL = 'background:#fee2e2;color:#7f1d1d;text-decoration:line-through;border-radius:3px;padding:0 1px';
const MAX_TOKENS = 3000; // longer texts are compared paragraph by paragraph

/** Plain text of rich text or a block's HTML, with a line break after each paragraph, heading and list item. */
export function textOfHtml(html) {
  const marked = String(html ?? '').replace(/<\/(p|h[1-6]|li|blockquote|div)>|<br\s*\/?>/gi, '$&\n');
  // A parsed document is never shown or run: only its text is read.
  const doc = new DOMParser().parseFromString(marked, 'text/html');
  return (doc.body.textContent ?? '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

/** Longest common subsequence of two lists, as [op, item] with op '=', '-' or '+'. */
function lcs(a, b, same = (x, y) => x === y) {
  const n = a.length;
  const m = b.length;
  // Common start and end are taken off first: most edits change a little in the middle.
  let start = 0;
  while (start < n && start < m && same(a[start], b[start])) start++;
  let end = 0;
  while (end < n - start && end < m - start && same(a[n - 1 - end], b[m - 1 - end])) end++;
  const A = a.slice(start, n - end);
  const B = b.slice(start, m - end);
  const out = a.slice(0, start).map((x) => ['=', x]);
  if (A.length * B.length > MAX_TOKENS * MAX_TOKENS) {
    out.push(...A.map((x) => ['-', x]), ...B.map((x) => ['+', x]));
  } else {
    const t = Array.from({ length: A.length + 1 }, () => new Uint32Array(B.length + 1));
    for (let i = A.length - 1; i >= 0; i--)
      for (let j = B.length - 1; j >= 0; j--) t[i][j] = same(A[i], B[j]) ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    let i = 0;
    let j = 0;
    while (i < A.length && j < B.length) {
      if (same(A[i], B[j])) out.push(['=', A[i++]]) && j++;
      else if (t[i + 1][j] >= t[i][j + 1]) out.push(['-', A[i++]]);
      else out.push(['+', B[j++]]);
    }
    while (i < A.length) out.push(['-', A[i++]]);
    while (j < B.length) out.push(['+', B[j++]]);
  }
  out.push(...a.slice(n - end).map((x) => ['=', x]));
  return out;
}

/**
 * Word-level changes between two texts: [[op, text], ...] with op '=', '-' or '+'. Each change is one removed piece
 * followed by one added piece, so "old words" → "new text" reads as one change rather than word by word.
 */
export function wordDiff(before, after) {
  const words = (s) => String(s ?? '').match(/\s+|[^\s]+/g) ?? [];
  let a = words(before);
  let b = words(after);
  if (a.length > MAX_TOKENS || b.length > MAX_TOKENS) {
    // Very long: compare whole lines, so it stays quick.
    a = String(before ?? '').split(/(?<=\n)/);
    b = String(after ?? '').split(/(?<=\n)/);
  }
  const parts = lcs(a, b);
  const out = [];
  let del = '';
  let ins = '';
  const flush = () => {
    if (del) out.push(['-', del]);
    if (ins) out.push(['+', ins]);
    del = ins = '';
  };
  for (let i = 0; i < parts.length; i++) {
    const [op, text] = parts[i];
    const changing = del || ins;
    // Spaces between two changes are part of the change.
    const between = op === '=' && /^\s+$/.test(text) && changing && parts[i + 1] && parts[i + 1][0] !== '=';
    if (op === '-' || between) del += text;
    if (op === '+' || between) ins += text;
    if (op === '=' && !between) {
      flush();
      if (out.at(-1)?.[0] === '=') out.at(-1)[1] += text;
      else out.push(['=', text]);
    }
  }
  flush();
  return out;
}

/** The changes in a text as elements: removed words struck through, added words highlighted. */
export function wordDiffView(before, after) {
  const box = el('div', { className: 'diff-text', style: 'white-space:pre-wrap;line-height:1.6' });
  for (const [op, text] of wordDiff(before, after)) {
    if (op === '=') box.append(text);
    else {
      const n = el(op === '+' ? 'ins' : 'del', { textContent: text });
      n.style.cssText = op === '+' ? INS : DEL;
      n.title = op === '+' ? 'Added' : 'Removed';
      box.append(n);
    }
  }
  return box;
}

/** A block's words, for comparing sections. */
const blockText = (b) => {
  if (!b || typeof b !== 'object') return '';
  const parts = [];
  for (const [k, v] of Object.entries(b)) {
    if (k === 'type' || k === 'id') continue;
    if (typeof v === 'string') parts.push(/html$/i.test(k) || /<[a-z]/i.test(v) ? textOfHtml(v) : v);
    else if (Array.isArray(v)) parts.push(...v.map(blockText));
    else if (v && typeof v === 'object') parts.push(v.alt ?? '', v.text ?? '', v.src ?? '', v.href ?? '', blockText(v));
  }
  return parts.filter(Boolean).join('\n');
};
const blockName = (b) => SECTION_LABELS[b?.type] ?? b?.type ?? 'Block';

/** Sections compared block by block: unchanged blocks are counted, changed ones show their words. */
function sectionsView(before = [], after = []) {
  const a = Array.isArray(before) ? before : [];
  const b = Array.isArray(after) ? after : [];
  const parts = lcs(a, b, (x, y) => JSON.stringify(x) === JSON.stringify(y));
  const box = el('div', { className: 'diff-sections' });
  let same = 0;
  const flush = () => {
    if (same)
      box.append(el('p', { className: 'muted small', textContent: same === 1 ? '1 section unchanged' : `${same} sections unchanged` }));
    same = 0;
  };
  for (let i = 0; i < parts.length; i++) {
    const [op, block] = parts[i];
    if (op === '=') {
      same++;
      continue;
    }
    flush();
    // A block taken out where one of the same kind was put in: shown as one changed block.
    const next = parts[i + 1];
    if (op === '-' && next?.[0] === '+' && next[1]?.type === block?.type) {
      box.append(row(`${blockName(block)}: changed`, wordDiffView(blockText(block), blockText(next[1]))));
      i++;
    } else if (op === '-') box.append(row(`${blockName(block)}: removed`, wordDiffView(blockText(block), '')));
    else box.append(row(`${blockName(block)}: added`, wordDiffView('', blockText(block))));
  }
  flush();
  if (!box.childElementCount) box.append(el('p', { className: 'muted', textContent: 'No changes' }));
  return box;
}

const row = (label, body) => el('div', { className: 'diff-row', style: 'margin:0 0 12px' }, el('strong', { textContent: label }), body);

/** A value as a few words, for kinds compared as a whole (numbers, dates, choices, pictures, links). */
function plain(type, v) {
  if (v === undefined || v === null || v === '') return '';
  if (type === 'boolean') return v ? 'Yes' : 'No';
  if (type === 'image') return [v.src, v.alt && `“${v.alt}”`].filter(Boolean).join(' ');
  if (type === 'link') return [v.text, v.href && `→ ${v.href}`].filter(Boolean).join(' ');
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** One value's changes, by its kind. */
export function valueDiff(type, before, after) {
  if (type === 'text') return wordDiffView(before ?? '', after ?? '');
  if (type === 'rich') return wordDiffView(textOfHtml(before), textOfHtml(after));
  if (type === 'sections') return sectionsView(before, after);
  if (type === 'seo') {
    const fields = [
      ['title', 'Title', 'text'],
      ['description', 'Description', 'text'],
      ['image', 'Sharing picture', 'image'],
      ['noindex', 'Hidden from search engines', 'boolean'],
    ];
    return fieldsView(
      fields.map(([name, label, t]) => ({ name, label, type: t })),
      before ?? {},
      after ?? {},
    );
  }
  return wordDiffView(plain(type, before), plain(type, after));
}

/** Field by field, only the fields that changed. fields: [{ name, label, type }]. */
export function fieldsView(fields, before, after) {
  const box = el('div', { className: 'diff-fields' });
  for (const f of fields) {
    const a = before?.[f.name];
    const b = after?.[f.name];
    if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null)) continue;
    box.append(row(f.label ?? f.name, valueDiff(f.type, a, b)));
  }
  if (!box.childElementCount) box.append(el('p', { className: 'muted', textContent: 'No changes' }));
  return box;
}

/** What changed from one version to another. kind: an entry's type, or 'item' with its fields. */
export const diffView = (kind, before, after, fields) =>
  kind === 'item' ? fieldsView(fields ?? [], before ?? {}, after ?? {}) : valueDiff(kind, before, after);
