// The search and sharing settings of a page.
import { pickImage } from './pickers.js';
import { checkPage, grade, readPage } from './seocheck.js';
import { button, el, field, modal } from './ui.js';

/** A page's facts for the checklist, read as visitors get it. null when it cannot be read. */
export async function pageFacts(path) {
  try {
    const r = await fetch(path, { headers: { accept: 'text/html' }, cache: 'no-cache' });
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('text/html')) return null;
    return readPage(new DOMParser().parseFromString(await r.text(), 'text/html'), path);
  } catch {
    return null;
  }
}

const MARK = { good: '✓', warn: '!', bad: '✕' };
/** The checklist as a list, worst first. */
export function checklist(checks) {
  const order = { bad: 0, warn: 1, good: 2 };
  return el(
    'ul',
    { className: 'seo-checks' },
    ...[...checks]
      .sort((a, b) => order[a.level] - order[b.level])
      .map((c) =>
        el(
          'li',
          { className: `seo-check ${c.level}` },
          el('span', { className: 'mark', ariaHidden: 'true', textContent: MARK[c.level] }),
          el('span', { textContent: c.text }),
        ),
      ),
  );
}
export const gradeLabel = (checks) => ({ good: 'Good', warn: 'Could be better', bad: 'Needs work' })[grade(checks)];

/** The address a settings key is for, or null for the site defaults. */
export const pathOfSeoKey = (key) => (key.startsWith('seo:') ? `/${key.slice(4).replaceAll(':', '/')}` : null);

export const emptySeo = () => ({ title: '', description: '', image: { src: '', alt: '' }, noindex: false });
/** path: the page these settings are for, to show its checklist as the settings are typed. */
export function editSeo(current, heading, { path } = {}) {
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
    const keyword = el('input', { value: v.keyword ?? '', maxLength: 100, placeholder: 'e.g. rye bread' });
    // The checklist: the page as visitors see it now, with what is typed here in place of its title and description.
    const report = el('div', { className: 'seo-report', ariaLive: 'polite' });
    let facts;
    const recheck = () => {
      if (!facts) return;
      const checks = checkPage(
        {
          ...facts,
          title: title.value.trim() || facts.title,
          description: description.value.trim() || facts.description,
          noindex: noindex.checked || facts.noindex,
        },
        { keyword: keyword.value },
      );
      report.replaceChildren(el('h3', { className: 'sub', textContent: `Checklist: ${gradeLabel(checks)}` }), checklist(checks));
    };
    if (path) {
      report.textContent = 'Checking the page…';
      pageFacts(path).then((f) => {
        facts = f;
        if (f) recheck();
        else report.textContent = 'The page could not be read, so it cannot be checked.';
      });
      for (const i of [title, description, keyword]) i.addEventListener('input', recheck);
      noindex.addEventListener('change', recheck);
    }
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
      field('Focus keyword (optional: the words people should find this page by)', keyword),
      path ? report : null,
      el(
        'div',
        { className: 'row' },
        button('Cancel', () => done(null)),
        button(
          'Save draft',
          () =>
            done({
              title: title.value,
              description: description.value,
              image,
              noindex: noindex.checked,
              ...(keyword.value.trim() && { keyword: keyword.value.trim() }),
            }),
          'primary',
        ),
      ),
    ];
  });
}
/** Mirrors the server's rule for which paths can hold settings. */
export function seoKey(path) {
  const p = path.length > 1 ? path.replace(/\/+$/, '') || '/' : path;
  const key = `seo:${p.slice(1).replaceAll('/', ':')}`;
  return /^\/[a-zA-Z0-9._/-]*$/.test(p) && key.length <= 128 ? key : null;
}
