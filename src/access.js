/*
 * Finer permissions. A role says what a person may do; a scope says where.
 *   { collections: ['posts'], pages: ['blog.'] }
 * collections: names of collections they may work in (leave out for all).
 * pages: true (all page content), false (none) or a list of key prefixes such as 'blog.' (leave out for all).
 * Admins are never limited. Tokens can only narrow their owner's scope.
 */
const PREFIX = /^[a-zA-Z0-9._:@-]{1,128}$/;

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
  return Object.keys(out).length ? out : undefined;
}

export const allowsPage = (scope, key) =>
  !scope || scope.pages === undefined || (Array.isArray(scope.pages) && scope.pages.some((p) => key.startsWith(p)));
export const allowsCollection = (scope, name) => !scope || scope.collections === undefined || scope.collections.includes(name);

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
  return out;
}
