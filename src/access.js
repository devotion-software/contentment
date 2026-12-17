/*
 * Finer permissions. A role says what a person may do; a scope says where.
 *   { collections: ['posts'], pages: ['blog.'] }
 * collections: names of collections they may work in (leave out for all).
 * pages: true (all page content), false (none) or a list of key prefixes such as 'blog.' (leave out for all).
 * items: per collection, only some of its items: { posts: ['<id>', ...] }, { posts: 'own' } (items they made), or
 *   { posts: { ids: [...], own: true } } (both). With a list of ids they cannot add items there; with 'own' they can.
 *   Pages made on the Pages screen are items of the collection "site-pages", so single pages are limited this way.
 * media: 'own' (change and remove only uploads they made) or false (no uploading or changing). Everyone who can
 *   edit can still see and use every upload.
 * Admins are never limited. Tokens can only narrow their owner's scope.
 */
const PREFIX = /^[a-zA-Z0-9._:@-]{1,128}$/;
const ITEM_ID = /^[a-f0-9]{24}$/;

/** Checks input and returns a clean scope, or undefined for "no limits". Throws a message fit for people. */
export function cleanScope(input, collections) {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('Scope must be an object');
  const out = {};
  if (input.collections !== undefined) {
    if (!Array.isArray(input.collections) || input.collections.length > 100) throw new Error('Scope collections must be a list');
    for (const name of input.collections)
      if (typeof name !== 'string' || !collections.has(name)) throw new Error(`Unknown collection "${String(name).slice(0, 40)}"`);
    out.collections = [...new Set(input.collections)];
  }
  if (input.pages !== undefined && input.pages !== true) {
    if (input.pages === false) out.pages = false;
    else if (Array.isArray(input.pages) && input.pages.length <= 100 && input.pages.every((p) => typeof p === 'string' && PREFIX.test(p)))
      out.pages = [...new Set(input.pages)];
    else throw new Error('Scope pages must be true, false or a list of key prefixes');
  }
  if (input.items !== undefined) {
    if (!input.items || typeof input.items !== 'object' || Array.isArray(input.items)) throw new Error('Scope items must be an object');
    const items = {};
    for (const [name, raw] of Object.entries(input.items)) {
      if (!collections.has(name)) throw new Error(`Unknown collection "${String(name).slice(0, 40)}"`);
      if (out.collections && !out.collections.includes(name)) throw new Error(`Items are limited in "${name}", which they cannot work in`);
      const spec = raw === 'own' ? { own: true } : Array.isArray(raw) ? { ids: raw } : raw;
      if (!spec || typeof spec !== 'object') throw new Error(`Scope items for "${name}" must be a list of ids or 'own'`);
      const limit = {};
      if (spec.ids !== undefined) {
        if (!Array.isArray(spec.ids) || spec.ids.length > 500 || !spec.ids.every((id) => typeof id === 'string' && ITEM_ID.test(id)))
          throw new Error(`Scope items for "${name}" must be at most 500 item ids`);
        limit.ids = [...new Set(spec.ids)];
      }
      if (spec.own === true) limit.own = true;
      else if (spec.own !== undefined && spec.own !== false) throw new Error(`Scope items "own" for "${name}" must be true or false`);
      if (Object.keys(limit).length) items[name] = limit;
    }
    if (Object.keys(items).length) out.items = items;
  }
  if (input.media !== undefined && input.media !== true) {
    if (input.media !== false && input.media !== 'own') throw new Error("Scope media must be true, 'own' or false");
    out.media = input.media;
  }
  return Object.keys(out).length ? out : undefined;
}

export const allowsPage = (scope, key) =>
  !scope || scope.pages === undefined || (Array.isArray(scope.pages) && scope.pages.some((p) => key.startsWith(p)));
export const allowsCollection = (scope, name) => !scope || scope.collections === undefined || scope.collections.includes(name);
/** Whether only some of a collection's items are open to them. */
export const limitsItems = (scope, name) => !!scope?.items?.[name];
/** Whether they may work on this item. row: the stored item (for 'own'); owner: who they are (ownerOf). */
export function allowsItem(scope, name, id, row, owner) {
  const limit = scope?.items?.[name];
  if (!limit) return true;
  if (limit.ids && !limit.ids.includes(id)) return false;
  return !limit.own || (!!row?.createdBy && row.createdBy === owner);
}
/** Whether they may add items to a collection: not when they are limited to a list of its items. */
export const allowsNewItem = (scope, name) => !scope?.items?.[name]?.ids;
/** Whether they may upload (and copy) files. */
export const allowsUpload = (scope) => scope?.media !== false;
/** Whether they may change or remove this upload. by: who uploaded it (a user id). */
export const allowsMedia = (scope, meta, userId) =>
  !scope || scope.media === undefined || (scope.media === 'own' && meta?.by != null && meta.by === userId);

/** What both scopes allow. */
export function narrow(a, b) {
  if (!a) return b;
  if (!b) return a;
  const out = {};
  if (a.collections || b.collections)
    out.collections = !a.collections
      ? b.collections
      : !b.collections
        ? a.collections
        : a.collections.filter((c) => b.collections.includes(c));
  if (a.pages !== undefined || b.pages !== undefined) {
    if (a.pages === false || b.pages === false) out.pages = false;
    else if (a.pages === undefined) out.pages = b.pages;
    else if (b.pages === undefined) out.pages = a.pages;
    else
      out.pages = [
        ...new Set([
          ...a.pages.filter((p) => b.pages.some((q) => p.startsWith(q))),
          ...b.pages.filter((q) => a.pages.some((p) => q.startsWith(p))),
        ]),
      ];
  }
  if (a.items || b.items) {
    const items = {};
    for (const name of new Set([...Object.keys(a.items ?? {}), ...Object.keys(b.items ?? {})])) {
      const x = a.items?.[name];
      const y = b.items?.[name];
      const ids = x?.ids && y?.ids ? x.ids.filter((id) => y.ids.includes(id)) : (x?.ids ?? y?.ids);
      items[name] = { ...(ids && { ids }), ...((x?.own || y?.own) && { own: true }) };
    }
    out.items = items;
  }
  if (a.media !== undefined || b.media !== undefined) out.media = a.media === false || b.media === false ? false : 'own';
  return out;
}
