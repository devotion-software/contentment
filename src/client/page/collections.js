// Collection lists and item pages the site did not render on the server, filled in the browser.
import { sectionNodes, sectionsStyle } from './content.js';
import { api } from '../shared/api.js';
import { HERE, PREVIEW, inLanguage, picture, showDate } from '../shared/env.js';

// The server lists which item fields are rich text (sanitised HTML); every other value is shown as text.
export const richOf = (headers) => new Set((headers.get('x-contentment-rich') || '').split(',').filter(Boolean));
// ---- Collection lists and item pages ----------------------------------------
/** item.author.name for "author.name". Own properties only. */
export const lookup = (item, path) => {
  let v = item;
  for (const part of path.split('.')) {
    if (v === null || typeof v !== 'object' || !Object.prototype.hasOwnProperty.call(v, part)) return undefined;
    v = v[part];
  }
  return v;
};

export function fill(scope, item, rich = new Set(), prefix = '') {
  const inTemplate = (n) => !!n.closest('template');
  const all = (selector) =>
    [...(scope.matches?.(selector) ? [scope] : []), ...scope.querySelectorAll(selector)].filter((n) => !inTemplate(n));
  for (const n of all('[data-field]')) {
    const v = lookup(item, n.dataset.field);
    // A sections field: built as elements from its blocks (text in them was sanitised by the server).
    if (n.dataset.fieldType === 'sections' && Array.isArray(v) && rich.has(prefix + n.dataset.field)) {
      sectionsStyle();
      n.replaceChildren(...sectionNodes(v));
      continue;
    }
    if (Array.isArray(v)) {
      // Repeatable blocks: a <template> inside the element is copied once per block.
      const template = n.querySelector(':scope > template');
      if (!template) continue;
      [...n.children].forEach((c) => c !== template && c.remove());
      for (const entry of v) {
        const copy = template.content.cloneNode(true);
        fill(copy, entry, rich, `${prefix}${n.dataset.field}.`);
        n.append(copy);
      }
      continue;
    }
    if (v === undefined || v === null) n.textContent = '';
    else if (n.tagName === 'IMG') {
      if (v.src) {
        picture(n, v);
        n.alt = v.alt;
      } else n.hidden = true;
    } else if (typeof v === 'object') {
      if (v.src !== undefined) continue;
      n.textContent = v.text || v.href;
      if (v.href) n.setAttribute('href', v.href);
    }
    // Rich text is the only HTML, and the server sanitised it. A text field stays text even if the template says rich.
    else if (n.dataset.fieldType === 'rich' && rich.has(prefix + n.dataset.field)) n.innerHTML = v;
    else if (n.dataset.fieldType === 'date') n.textContent = showDate(v);
    else n.textContent = String(v);
  }
  // e.g. data-cms-href="/post.html?slug={slug}". Values are encoded, so they cannot change the scheme.
  for (const n of all('[data-cms-href]'))
    n.setAttribute('href', inLanguage(n.dataset.cmsHref.replace(/\{(\w+)\}/g, (m, k) => encodeURIComponent(item[k] ?? ''))));
}

export const rendered = new WeakSet();
export async function renderCollections() {
  const lists = [...document.querySelectorAll('[data-cms-collection]:not([data-cms-rendered])')].filter((n) => !rendered.has(n));
  const singles = [...document.querySelectorAll('[data-cms-item]:not([data-cms-rendered])')].filter((n) => !rendered.has(n));
  [...lists, ...singles].forEach((n) => rendered.add(n));
  await Promise.all([
    ...lists.map(async (n) => {
      const template = n.querySelector('template');
      if (!template) return;
      const query = new URLSearchParams();
      for (const [attr, value] of Object.entries(n.dataset)) {
        if (attr === 'cmsSort') query.set('sort', value);
        if (attr === 'cmsLimit') query.set('limit', value);
        if (attr === 'cmsOffset') query.set('offset', value);
        if (attr === 'cmsSearch') query.set('search', value);
        if (attr === 'cmsExpand') query.set('expand', value);
      }
      // data-cms-where="category=news&featured=true"; a repeated name (tag=a&tag=b) matches any of its values.
      for (const [k, v] of new URLSearchParams(n.dataset.cmsWhere || '')) query.append('where.' + k, v);
      if (HERE.lang) query.set('lang', HERE.lang);
      if (PREVIEW) query.set('preview', PREVIEW);
      const {
        data: { items },
        headers,
      } = await api(`/public/${encodeURIComponent(n.dataset.cmsCollection)}?${query}`, { withHeaders: true });
      const rich = richOf(headers);
      for (const item of items) {
        const copy = template.content.cloneNode(true);
        fill(copy, item, rich);
        // Each item says which one it is, so editors can open it in the dashboard.
        for (const c of copy.children) {
          c.dataset.cmsOf = n.dataset.cmsCollection;
          if (/^[\w-]+$/.test(item.id || '')) c.dataset.cmsId = item.id;
        }
        n.append(copy);
      }
    }),
    ...singles.map(async (n) => {
      const slug = n.dataset.cmsSlug || new URLSearchParams(location.search).get('slug');
      try {
        if (!/^[a-z0-9-]+$/.test(slug || '')) throw Object.assign(new Error(), { status: 404 });
        const q = new URLSearchParams();
        if (n.dataset.cmsExpand) q.set('expand', n.dataset.cmsExpand);
        if (HERE.lang) q.set('lang', HERE.lang);
        if (PREVIEW) q.set('preview', PREVIEW);
        const { data: item, headers } = await api(`/public/${encodeURIComponent(n.dataset.cmsItem)}/${slug}?${q}`, { withHeaders: true });
        fill(n, item, richOf(headers));
        if (/^[\w-]+$/.test(item.id || '')) n.dataset.cmsId = item.id; // lets editors jump straight to this item
      } catch (e) {
        if (e.status !== 404) throw e;
        n.setAttribute('data-cms-missing', '');
      }
    }),
  ]);
}
