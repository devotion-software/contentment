/* Attempt limits kept in storage, so they hold across servers and restarts. A local counter rejects floods first. */
import { HttpError, sha256 } from './security.js';

export function sharedLimiter(records, local, windowMs = 15 * 60 * 1000) {
  const path = (key) => `limits/${sha256(key)}.json`;
  return {
    async hit(key, max) {
      local.hit(key, max);
      const now = Date.now();
      const row = await records.update(path(key), (r) => (!r || r.reset < now ? { n: 1, reset: now + windowMs } : { ...r, n: r.n + 1 }));
      if (row.n > max) throw new HttpError(429, 'Too many attempts. Try again later.');
    },
    async clear(key) {
      local.clear(key);
      await records.remove(path(key));
    },
  };
}
