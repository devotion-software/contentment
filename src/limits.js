/*
 * Attempt limits shared by every server: kept in storage, or in a store the host provides (rateLimits.store, for
 * instance Redis). A local counter rejects floods first, so a busy store is never the only guard.
 */
import { HttpError, sha256 } from './security.js';

/** Checks a rateLimits.store option: { hit(key, windowMs) -> count, clear(key) }. */
export function defineLimitStore(option) {
  if (option === undefined) return null;
  const store = option?.store;
  if (typeof store?.hit !== 'function' || typeof store?.clear !== 'function')
    throw new TypeError('rateLimits.store needs hit(key, windowMs) and clear(key) functions');
  return store;
}

const tooMany = () => new HttpError(429, 'Too many attempts. Try again later.');

export function sharedLimiter(records, local, windowMs = 15 * 60 * 1000, store = null) {
  const path = (key) => `limits/${sha256(key)}.json`;
  // A store sees a hashed key, so it never holds an email or an address in the clear. Forms use their own window.
  const storeKey = (key) => `contentment:${windowMs}:${sha256(key)}`;
  return {
    async hit(key, max) {
      local.hit(key, max);
      if (store) {
        const n = Number(await store.hit(storeKey(key), windowMs));
        // An answer that is not a count is treated as over the limit: a broken store never lets everything through.
        if (!Number.isFinite(n) || n > max) throw tooMany();
        return;
      }
      const now = Date.now();
      const row = await records.update(path(key), (r) => (!r || r.reset < now ? { n: 1, reset: now + windowMs } : { ...r, n: r.n + 1 }));
      if (row.n > max) throw tooMany();
    },
    async clear(key) {
      local.clear(key);
      if (store) await store.clear(storeKey(key));
      else await records.remove(path(key));
    },
  };
}
