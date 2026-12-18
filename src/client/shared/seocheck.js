// The SEO checklist: what a page shows search engines, checked the way SEO plugins do. readPage takes the facts from a
// page's HTML (as visitors get it); checkPage turns them into findings, without needing a browser, so it is tested alone.

/** The facts of a parsed page (a Document) that the checklist looks at. */
export function readPage(doc, path) {
  const meta = (name) => doc.querySelector(`meta[name="${name}"]`)?.getAttribute('content')?.trim() ?? '';
  const main = doc.querySelector('main') ?? doc.body;
  const text = (main?.textContent ?? '').replace(/\s+/g, ' ').trim();
  return {
    path,
    title: doc.title.trim(),
    description: meta('description'),
    noindex: /noindex/i.test(meta('robots')),
    canonical: doc.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? '',
    headings: [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => ({
      level: Number(h.tagName[1]),
      text: h.textContent.replace(/\s+/g, ' ').trim(),
    })),
    images: [...(main ?? doc).querySelectorAll('img')].map((i) => ({ src: i.getAttribute('src') ?? '', alt: i.getAttribute('alt') })),
    firstParagraph: (main?.querySelector('p')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    words: text ? text.split(' ').length : 0,
  };
}

/** Lengths search results show in full (Google trims longer ones). */
export const LIMITS = { title: [30, 60], description: [70, 160] };

/**
 * Findings for one page: [{ id, level: 'good' | 'warn' | 'bad', text }]. `keyword` is the phrase the page should be
 * found by (optional); `others` are the other pages' facts, to spot titles and descriptions used twice.
 */
export function checkPage(page, { keyword = '', others = [] } = {}) {
  const out = [];
  const add = (id, level, text) => out.push({ id, level, text });
  const length = (id, label, value, [min, max]) => {
    if (!value) add(id, 'bad', `No ${label}. Search engines make one up from the page.`);
    else if (value.length < min) add(id, 'warn', `The ${label} is short (${value.length} characters). Aim for ${min} to ${max}.`);
    else if (value.length > max)
      add(id, 'warn', `The ${label} is long (${value.length} characters) and will be cut off. Aim for ${min} to ${max}.`);
    else add(id, 'good', `The ${label} is a good length (${value.length} characters).`);
  };
  if (page.noindex) add('noindex', 'bad', 'This page is hidden from search engines (noindex), so it will not be found.');
  length('title', 'title', page.title, LIMITS.title);
  length('description', 'description', page.description, LIMITS.description);
  const same = (k) => page[k] && others.filter((o) => o.path !== page.path && o[k] === page[k]).map((o) => o.path);
  const twinTitle = same('title');
  if (twinTitle?.length) add('title-twice', 'warn', `Another page has the same title: ${twinTitle.slice(0, 3).join(', ')}.`);
  const twinDescription = same('description');
  if (twinDescription?.length)
    add('description-twice', 'warn', `Another page has the same description: ${twinDescription.slice(0, 3).join(', ')}.`);

  const h1 = page.headings.filter((h) => h.level === 1);
  if (!h1.length) add('h1', 'bad', 'The page has no main heading (h1).');
  else if (h1.length > 1) add('h1', 'warn', `The page has ${h1.length} main headings (h1). Use one, and h2 for sections.`);
  else add('h1', 'good', 'The page has one main heading.');
  const empty = page.headings.filter((h) => !h.text).length;
  if (empty) add('headings-empty', 'warn', `${empty} ${empty === 1 ? 'heading is' : 'headings are'} empty.`);
  const skip = page.headings.find((h, i) => i > 0 && h.level > page.headings[i - 1].level + 1);
  if (skip)
    add(
      'headings-order',
      'warn',
      `A heading skips a level (h${skip.level} “${skip.text.slice(0, 40)}” follows a higher one). Screen readers and search engines read headings as an outline.`,
    );
  const twice = [...new Set(page.headings.map((h) => h.text.toLowerCase()).filter((t, i, all) => t && all.indexOf(t) !== i))];
  if (twice.length)
    add(
      'headings-twice',
      'warn',
      `Headings used twice: ${twice
        .slice(0, 3)
        .map((t) => `“${t}”`)
        .join(', ')}.`,
    );

  const noAlt = page.images.filter((i) => i.alt === null || i.alt === undefined).length;
  const blank = page.images.filter((i) => i.alt === '').length;
  if (noAlt) add('alt', 'bad', `${noAlt} ${noAlt === 1 ? 'picture has' : 'pictures have'} no description (alt text).`);
  else if (page.images.length) add('alt', 'good', 'Every picture has a description.');
  if (blank)
    add(
      'alt-empty',
      'warn',
      `${blank} ${blank === 1 ? 'picture is' : 'pictures are'} marked as decoration (empty alt text). Describe any that carry meaning.`,
    );
  if (page.words < 150) add('words', 'warn', `The page has little text (${page.words} words). Search engines favour pages that say more.`);

  const k = keyword.trim().toLowerCase();
  if (k) {
    const has = (s) => (s ?? '').toLowerCase().includes(k);
    const slugged = k.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const places = [
      ['the title', has(page.title)],
      ['the description', has(page.description)],
      ['the main heading', h1.some((h) => has(h.text))],
      ['the first paragraph', has(page.firstParagraph)],
      ['the address', !!slugged && page.path.toLowerCase().includes(slugged)],
    ];
    const missing = places.filter(([, ok]) => !ok).map(([where]) => where);
    if (!missing.length)
      add('keyword', 'good', `“${keyword.trim()}” is in the title, description, main heading, first paragraph and address.`);
    else add('keyword', missing.length > 2 ? 'bad' : 'warn', `“${keyword.trim()}” is missing from ${missing.join(', ')}.`);
  }
  return out;
}

/** bad and warn findings, worst first; and a one-word summary. */
export const problems = (checks) =>
  checks.filter((c) => c.level !== 'good').sort((a, b) => (a.level === 'bad' ? -1 : 0) - (b.level === 'bad' ? -1 : 0));
export const grade = (checks) => (checks.some((c) => c.level === 'bad') ? 'bad' : checks.some((c) => c.level === 'warn') ? 'warn' : 'good');
