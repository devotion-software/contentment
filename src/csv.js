/*
 * Collection items as CSV, for spreadsheets: one row per item, one column per field. Simple values are written as they
 * are; pictures, links, lists and sections as JSON, so a file exported and imported again loses nothing. Cells that a
 * spreadsheet would run as a formula start with an apostrophe, which importing takes off again.
 */
const RISKY = /^[=+\-@\t\r]/;

/** One cell, quoted when needed and made safe from formulas. */
export function csvCell(v) {
  let s = String(v ?? '');
  if (RISKY.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows (arrays of cells) as a CSV file that spreadsheets open as UTF-8. */
export const toCsv = (rows) => '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

/** A CSV file as rows of cells (RFC 4180: quoted cells may hold commas, quotes and line breaks). */
export function parseCsv(text) {
  const s = String(text).replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') ((cell += '"'), i++);
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') (row.push(cell), (cell = ''));
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (quoted) throw new Error('A quoted cell is never closed');
  if (cell !== '' || row.length) (row.push(cell), rows.push(row));
  return rows.filter((r) => r.some((c) => c !== ''));
}

/** A cell as it was before csvCell protected it from formulas. */
const unprotect = (s) => (s.startsWith("'") && RISKY.test(s.slice(1)) ? s.slice(1) : s);

const JSON_TYPES = new Set(['image', 'link', 'list', 'sections']);

/** A field's value as cell text. */
export function cellOf(f, v) {
  if (v === undefined || v === null) return '';
  if (JSON_TYPES.has(f.type)) return JSON.stringify(v);
  if (f.type === 'relation') return Array.isArray(v) ? v.join(' ') : v;
  if (f.type === 'boolean') return v ? 'true' : 'false';
  return String(v);
}

/** Cell text as a field's value, before cleaning (which checks it like any saved value). */
export function valueOf(f, cell) {
  const s = unprotect(cell ?? '').trim() === '' ? '' : unprotect(cell);
  if (s === '') return f.type === 'relation' && f.many ? [] : f.type === 'list' || f.type === 'sections' ? [] : null;
  if (JSON_TYPES.has(f.type)) {
    try {
      return JSON.parse(s);
    } catch {
      if (f.type === 'image') return { src: s.trim(), alt: '' };
      if (f.type === 'link') return { href: s.trim(), text: '' };
      throw new Error(`${f.label} is not valid JSON`);
    }
  }
  if (f.type === 'relation') return f.many ? s.split(/[\s,]+/).filter(Boolean) : s.trim();
  if (f.type === 'boolean') return /^(true|yes|1|x)$/i.test(s.trim());
  if (f.type === 'number' || f.type === 'date' || f.type === 'select') return s.trim();
  return s;
}
