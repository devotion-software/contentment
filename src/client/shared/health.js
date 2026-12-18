// The content health check: things on a page that make it harder to read or use, the kind people miss. readContent
// takes the facts from a page's HTML (as visitors get it); contentProblems turns them into findings, without needing a
// browser, so it is tested alone.

/** Paragraphs longer than this many words are hard to read on a screen. */
export const LONG_PARAGRAPH = 150;

const words = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The facts of a parsed page (a Document) the check looks at. Templates and hidden boxes are left out. */
export function readContent(doc) {
  const shown = (n) => !n.closest('template, [hidden], [aria-hidden="true"], noscript');
  const all = (sel) => [...(doc.body?.querySelectorAll(sel) ?? [])].filter(shown);
  return {
    images: all('img').map((i) => ({
      src: (i.getAttribute('src') ?? '').slice(0, 300),
      alt: i.getAttribute('alt'),
      key: i.dataset.cms ?? null,
    })),
    headings: all('h1,h2,h3,h4,h5,h6').map((h) => ({ level: Number(h.tagName[1]), text: clip(words(h.textContent)) })),
    links: all('a[href]').map((a) => ({
      href: (a.getAttribute('href') ?? '').slice(0, 300),
      text:
        words(a.textContent) ||
        words(a.getAttribute('aria-label')) ||
        words(a.getAttribute('title')) ||
        [...a.querySelectorAll('img')]
          .map((i) => words(i.getAttribute('alt')))
          .join(' ')
          .trim(),
    })),
    paragraphs: all('p')
      .map((p) => words(p.textContent))
      .filter(Boolean)
      .map((t) => ({ words: t.split(' ').length, start: clip(t, 50) })),
  };
}

/** Findings for one page: [{ id, text }], most important first. An empty list means nothing was found. */
export function contentProblems(facts) {
  const out = [];
  const missing = (facts.images ?? []).filter((i) => i.alt === null);
  for (const i of missing.slice(0, 10))
    out.push({
      id: 'alt',
      text: `A picture has no description (alt text)${i.key ? ` (${i.key})` : ''}: ${i.src.split('/').pop() || 'no address'}. Say what it shows, or leave it empty on purpose if it is only decoration.`,
    });
  if (missing.length > 10) out.push({ id: 'alt', text: `${missing.length - 10} more pictures have no description.` });
  for (const l of (facts.links ?? []).filter((x) => !x.text).slice(0, 10))
    out.push({ id: 'link', text: `A link to ${l.href || 'nowhere'} has no words, so screen readers cannot say where it goes.` });
  let last = 0;
  for (const h of facts.headings ?? []) {
    if (last && h.level > last + 1)
      out.push({
        id: 'heading',
        text: `Heading “${h.text || '(empty)'}” is a level ${h.level} heading straight after level ${last}: level ${last + 1} is skipped.`,
      });
    if (!h.text) out.push({ id: 'heading', text: `An empty level ${h.level} heading.` });
    last = h.level;
  }
  for (const p of (facts.paragraphs ?? []).filter((x) => x.words > LONG_PARAGRAPH).slice(0, 5))
    out.push({ id: 'paragraph', text: `A paragraph of ${p.words} words (“${p.start}”) is hard to read on a screen. Split it up.` });
  return out;
}
