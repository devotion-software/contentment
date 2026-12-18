/* One JSON object per record, cached by ETag and changed with compare-and-swap. */
import { randomUUID } from 'node:crypto';
import { Conflict } from './storage.js';

/** The default cache lives in this process. A site running several instances can pass `cache`
 *  (async get/set/delete of {data, etag, at}) so that all of them share one, such as Redis. A shared
 *  cache is only ever used together with the stored etag, so it can make reads cheaper but never wrong. */
export function memoryCache(limit = 20000) {
  // Least recently used goes first: a Map keeps insertion order, so a hit is moved to the end.
  const map = new Map();
  return {
    get: (key) => {
      const value = map.get(key);
      if (value !== undefined) {
        map.delete(key);
        map.set(key, value);
      }
      return value;
    },
    set: (key, value) => {
      map.delete(key);
      map.set(key, value);
      while (map.size > limit) map.delete(map.keys().next().value);
    },
    delete: (key) => {
      map.delete(key);
    },
  };
}

/** Checks an invalidation option: { publish(message), subscribe(onMessage) } carrying short text messages. */
export function defineInvalidation(option) {
  if (option === undefined || option === null) return null;
  if (typeof option.publish !== 'function' || typeof option.subscribe !== 'function')
    throw new TypeError('invalidation needs publish(message) and subscribe(onMessage) functions');
  return option;
}

/**
 * invalidation: a message channel shared by every server (Redis pub/sub, Postgres NOTIFY...). Each write is announced
 * by key (never its content), and the other servers forget their copy of it at once instead of after cacheMs. The
 * cacheMs window stays as the safety net for a lost message.
 */
export function createRecords(storage, shared, invalidation = null) {
  const cache = shared ?? memoryCache(); // key -> {data, etag, at}; data is never changed in place
  const lists = new Map();
  const queues = new Map();
  const self = randomUUID();
  const forgetters = [];
  /** Another server changed key: drop what this one remembers of it. A shared cache already holds the new version. */
  async function forget(key) {
    if (!shared) await cache.delete(key);
    lists.clear();
    for (const f of forgetters) if (f.pattern.test(key)) await f.fn(key);
  }
  const unsubscribe = invalidation
    ? invalidation.subscribe(async (message) => {
        let m;
        try {
          m = typeof message === 'string' && message.length < 2000 ? JSON.parse(message) : null;
        } catch {
          return; // not one of ours
        }
        // Only keys of this store's own shape are taken; a message never carries content, so nothing else is trusted.
        if (m?.v !== 1 || m.from === self || typeof m.key !== 'string' || !/^[\w./@:-]{1,600}$/.test(m.key)) return;
        try {
          await forget(m.key);
        } catch (e) {
          console.error('[contentment] could not apply a change from another server:', e.message);
        }
      })
    : null;
  const announce = (key) => {
    if (!invalidation) return;
    // Never held up or broken by the channel: a lost message only means the other servers wait out cacheMs.
    Promise.resolve()
      .then(() => invalidation.publish(JSON.stringify({ v: 1, from: self, key })))
      .catch((e) => console.error('[contentment] could not tell other servers about a change:', e.message));
  };
  // stamp: the file storage's cheap version marker, when the driver gives one (see list).
  const remember = async (key, data, etag, at = Date.now(), stamp = undefined) => {
    const entry = { data, etag, at, ...(stamp && { stamp }) };
    await cache.set(key, entry);
    return entry;
  };

  /** The record and the etag it was read with, always as one pair (a compare-and-swap needs both from the same read). */
  async function readEntry(key, maxAge = 0) {
    const hit = await cache.get(key);
    if (hit && Date.now() - hit.at < maxAge) return hit;
    const at = Date.now();
    const found = await storage.get(key, { ifNoneMatch: hit?.etag, ...(hit?.stamp && { ifStamp: hit.stamp }) });
    if (found?.notModified) return remember(key, hit.data, hit.etag, at, found.stamp);
    return found ? remember(key, JSON.parse(found.body), found.etag, at, found.stamp) : remember(key, null, undefined, at);
  }
  const read = async (key, maxAge = 0) => (await readEntry(key, maxAge)).data;

  /** Many records at once, in the order asked: one round trip on a database, a few reads at a time elsewhere. */
  async function readMany(keys, maxAge = 0) {
    if (!storage.getMany) {
      const out = [];
      for (let i = 0; i < keys.length; i += 32) out.push(...(await Promise.all(keys.slice(i, i + 32).map((k) => read(k, maxAge)))));
      return out;
    }
    const now = Date.now();
    const hits = new Map();
    const stale = [];
    for (const k of new Set(keys)) {
      const hit = await cache.get(k);
      hits.set(k, hit);
      if (!(hit && now - hit.at < maxAge)) stale.push(k);
    }
    const data = new Map([...hits].map(([k, hit]) => [k, hit?.data ?? null]));
    if (stale.length) {
      const found = await storage.getMany(stale, Object.fromEntries(stale.map((k) => [k, hits.get(k)?.etag]).filter(([, e]) => e)));
      for (const k of stale) {
        const f = found.get(k);
        const hit = hits.get(k);
        const entry = f?.notModified
          ? await remember(k, hit.data, hit.etag, now)
          : f
            ? await remember(k, JSON.parse(f.body), f.etag, now)
            : await remember(k, null, undefined, now);
        data.set(k, entry.data);
      }
    }
    return keys.map((k) => data.get(k));
  }

  /** Every record under a prefix. Unchanged ones come from the cache. */
  async function list(prefix, maxAge = 0) {
    let listing = lists.get(prefix);
    if (!listing || Date.now() - listing.at >= maxAge) lists.set(prefix, (listing = { at: Date.now(), items: await storage.list(prefix) }));
    const out = [];
    for (let i = 0; i < listing.items.length; i += 16) {
      out.push(
        ...(await Promise.all(
          listing.items.slice(i, i + 16).map(async ({ key, etag, stamp }) => {
            const hit = await cache.get(key);
            // Unchanged since it was last read (same etag, or for files the same stamp): no need to read it again.
            return (etag && hit?.etag === etag) || (stamp && hit?.stamp === stamp) ? hit.data : read(key, maxAge);
          }),
        )),
      );
    }
    return out.filter(Boolean);
  }

  /** Only the names, etags and change times under a prefix: no record bodies are read. */
  async function keys(prefix, maxAge = 0) {
    let listing = lists.get(prefix);
    if (!listing || Date.now() - listing.at >= maxAge) lists.set(prefix, (listing = { at: Date.now(), items: await storage.list(prefix) }));
    return listing.items;
  }

  const json = { type: 'application/json' };

  /** fn gets a copy (or null) and returns the new record, or null/undefined to write nothing (update then
   *  resolves to null). It may run again after a clash. */
  function update(key, fn) {
    const job = (queues.get(key) ?? Promise.resolve()).then(async () => {
      await storage.verify();
      for (let attempt = 0; attempt < 10; attempt++) {
        // Never look the etag up again separately: another writer could have changed the cache in between.
        const { data: old, etag } = await readEntry(key);
        const next = await fn(structuredClone(old));
        if (next === null || next === undefined) return null; // nothing to write, e.g. the record was removed meanwhile
        try {
          const written = await storage.put(key, JSON.stringify(next), { ...json, ...(old ? { ifMatch: etag } : { onlyIfNew: true }) });
          await remember(key, next, written);
          lists.clear();
          return next;
        } catch (e) {
          if (!(e instanceof Conflict)) throw e;
          await cache.delete(key);
          await new Promise((r) => setTimeout(r, Math.random() * 40 * (attempt + 1)));
        }
      }
      throw new Error('Storage is too busy to save');
    });
    const tail = job
      .catch(() => {})
      .then(() => {
        if (queues.get(key) === tail) queues.delete(key);
      });
    queues.set(key, tail);
    // Watchers run once the record is written (outside the queue, so they may read it again).
    return job.then(async (next) => {
      if (next) await written(key);
      return next;
    });
  }

  /** Writes a record only if it does not exist. Returns false if it does. */
  async function create(key, data) {
    await storage.verify();
    try {
      await remember(key, data, await storage.put(key, JSON.stringify(data), { ...json, onlyIfNew: true }));
    } catch (e) {
      if (e instanceof Conflict) return false;
      throw e;
    }
    lists.clear();
    await written(key);
    return true;
  }

  async function remove(key) {
    await storage.delete(key);
    await cache.delete(key);
    lists.clear();
    await written(key);
  }

  // Code that keeps something in step with records (the database index) is told of every write to keys it watches.
  const watchers = [];
  /** fn(key) runs after each write or removal of a key matching the pattern, before that write's call returns. */
  const watch = (pattern, fn) => watchers.push({ pattern, fn });
  async function written(key) {
    announce(key);
    for (const w of watchers) if (w.pattern.test(key)) await w.fn(key);
  }
  /** fn(key) runs when another server says it changed a key matching the pattern (with an invalidation channel). */
  const onForget = (pattern, fn) => forgetters.push({ pattern, fn });
  /** Stops listening for other servers' changes. */
  const close = async () => {
    const stop = await unsubscribe;
    if (typeof stop === 'function') await stop();
  };

  return { read, readMany, list, keys, update, create, remove, watch, onForget, close };
}
