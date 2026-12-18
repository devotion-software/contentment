/*
 * Values worked out from an item's content rather than stored: an excerpt (the first words of its body, or a summary
 * field when it has one) and the reading time in minutes. Collections with rich text or sections get them unless
 * derived: false. They are plain text and numbers, so they are always shown as text.
 */
import { plainText } from './collections.js';
import { escapeHtml } from './seo.js';

const BODY = ['rich', 'sections'];

/** derived: false or { excerptWords, excerptField, wordsPerMinute }, checked against the collection's fields. */
export function defineDerived(name, option, fields) {
  if (option === false) return null;
  const say = (m) => {
    throw new TypeError(`Collection "${name}": derived${m}`);
  };
  if (option !== undefined && option !== true && (typeof option !== 'object' || option === null || Array.isArray(option)))
    say(' must be false or { excerptWords, excerptField, wordsPerMinute }');
  const o = option === true || option === undefined ? {} : option;
  const body = [...fields.values()].filter((f) => BODY.includes(f.type)).map((f) => f.name);
  if (!body.length) {
    if (option) say(' needs a rich or sections field to work from');
    return null;
  }
  const excerptWords = o.excerptWords ?? 40;
  if (!Number.isInteger(excerptWords) || excerptWords < 5 || excerptWords > 200) say('.excerptWords must be a whole number from 5 to 200');
  const wordsPerMinute = o.wordsPerMinute ?? 220;
  if (!Number.isInteger(wordsPerMinute) || wordsPerMinute < 50 || wordsPerMinute > 1000)
    say('.wordsPerMinute must be a whole number from 50 to 1000');
  const summaryOk = (f) => f && (f.type === 'text' || f.type === 'rich');
  let excerptField = o.excerptField;
  if (excerptField !== undefined && !summaryOk(fields.get(excerptField))) say('.excerptField must name a text or rich field');
  excerptField ??= ['excerpt', 'summary'].find((n) => summaryOk(fields.get(n)));
  return { body, excerptWords, excerptField: excerptField ?? null, wordsPerMinute };
}

/** The words of a body field (rich text, or the text of sections blocks). */
function words(type, v, out) {
  if (v === undefined || v === null) return;
  if (type === 'rich') out.push(plainText(String(v)));
  else if (Array.isArray(v))
    for (const b of v) {
      if (!b || typeof b !== 'object' || b.type === 'synced') continue;
      if (b.html) out.push(plainText(String(b.html)));
      if (b.text) out.push(String(b.text));
      if (Array.isArray(b.columns)) for (const col of b.columns) out.push(plainText(String(col ?? '')));
      if (Array.isArray(b.items)) for (const x of b.items) out.push(String(x?.question ?? ''), plainText(String(x?.answer ?? '')));
      if (Array.isArray(b.rows)) for (const r of b.rows) if (Array.isArray(r)) out.push(r.join(' '));
    }
}

const split = (text) => text.split(/\s+/).filter(Boolean);
const cut = (list, n) =>
  list.length <= n
    ? list.join(' ')
    : `${list
        .slice(0, n)
        .join(' ')
        .replace(/[,;:.!?–—-]+$/, '')}…`;

// Worked out once per value: stored values are never changed in place (the record cache hands out the same objects),
// so the value itself is the key. Callers copy the result, never change it.
const known = new WeakMap();

/** Adds excerpt and readingTime to a published value (fields of the item's own with those names win). */
export function withDerived(c, value) {
  const d = c?.derived;
  if (!d || !value || typeof value !== 'object') return value;
  const hit = known.get(value);
  if (hit?.c === c) return hit.out;
  const out = derive(c, d, value);
  known.set(value, { c, out });
  return out;
}

function derive(c, d, value) {
  const text = [];
  for (const name of d.body) words(c.fields.get(name).type, value[name], text);
  const all = split(text.join(' '));
  const out = { ...value };
  const own = c.fields.get('excerpt');
  if (!own || isEmpty(value.excerpt)) {
    const summary = d.excerptField && d.excerptField !== 'excerpt' ? value[d.excerptField] : undefined;
    const from = isEmpty(summary)
      ? all
      : split(c.fields.get(d.excerptField).type === 'rich' ? plainText(String(summary)) : String(summary));
    const plain = cut(from, d.excerptWords);
    // A field of the item's own named excerpt keeps its type: rich text gets a paragraph of escaped text.
    out.excerpt = own?.type === 'rich' ? (plain ? `<p>${escapeHtml(plain)}</p>` : '') : plain;
  }
  if (!c.fields.has('readingTime')) out.readingTime = all.length ? Math.max(1, Math.round(all.length / d.wordsPerMinute)) : 0;
  return out;
}

const isEmpty = (v) => v === undefined || v === null || (typeof v === 'string' && !v.replace(/<[^>]*>/g, '').trim());
