// Site search on pages that do not pass through renderPage: a data-cms-search element gets a search box and, when
// the address has ?q=, the results (from /site-search). Everything shown is text, never HTML from the server.
import { api } from '../shared/api.js';
import { HERE } from '../shared/env.js';
import { el } from '../shared/dom.js';

const done = new WeakSet();
export async function showSearch() {
  for (const box of document.querySelectorAll('[data-cms-search]:not([data-cms-rendered])')) {
    if (done.has(box)) continue;
    done.add(box);
    const params = new URLSearchParams(location.search);
    const q = (params.get('q') ?? '').slice(0, 100);
    const query = new URLSearchParams({ q, page: params.get('page') ?? '1' });
    if (HERE.lang) query.set('lang', HERE.lang);
    let found;
    try {
      found = await api(`/site-search?${query}`);
    } catch (e) {
      if (e.status === 404) continue; // search is off
      box.replaceChildren(el('p', { textContent: e.status === 429 ? 'Too many searches. Wait a minute and try again.' : e.message }));
      continue;
    }
    const input = el('input', { type: 'search', name: 'q', value: found.query, ariaLabel: 'Search', maxLength: 100 });
    const form = el(
      'form',
      { className: 'cms-search-form', role: 'search', method: 'get' },
      input,
      el('button', { type: 'submit', textContent: 'Search' }),
    );
    // A search box on another page sends visitors to this page's own address only when it shows results itself.
    form.action = box.dataset.cmsSearch || location.pathname;
    const parts = [form];
    if (found.query) {
      parts.push(
        el('p', {
          className: 'cms-search-count',
          role: 'status',
          textContent: `${found.total === 1 ? '1 result' : `${found.total} results`} for “${found.query}”`,
        }),
        found.total
          ? el(
              'ol',
              { className: 'cms-search-results' },
              ...found.results.map((r) =>
                el('li', {}, el('a', { href: r.url, textContent: r.title }), el('p', { textContent: r.snippet })),
              ),
            )
          : el('p', { textContent: 'Nothing matched. Try other words.' }),
      );
      if (found.pages > 1)
        parts.push(
          el(
            'nav',
            { className: 'cms-pager', ariaLabel: 'Pages' },
            found.prev
              ? el('a', {
                  href: `${location.pathname}?${new URL(found.prev, location.origin).search.slice(1)}`,
                  rel: 'prev',
                  textContent: 'Previous',
                })
              : '',
            el('span', { textContent: `Page ${found.page} of ${found.pages}` }),
            found.next
              ? el('a', {
                  href: `${location.pathname}?${new URL(found.next, location.origin).search.slice(1)}`,
                  rel: 'next',
                  textContent: 'Next',
                })
              : '',
          ),
        );
    }
    box.replaceChildren(...parts);
  }
}
