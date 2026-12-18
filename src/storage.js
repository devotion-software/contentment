/*
 * A storage driver has: get(key, {ifNoneMatch, ifStamp?}) -> null | {notModified} | {body, etag},
 * put(key, body, {type, ifMatch, onlyIfNew}) -> etag (throws Conflict), delete(key),
 * list(prefix) -> [{key, etag?, modified}], verify(). Optional: stream(key, {range, ifNoneMatch}) (see byteRange): without
 * it, createStorage reads the whole object with get. Optional: getMany(keys, etags) (records only, never media).
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile, rename, unlink, open, stat, link } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { AwsClient } from 'aws4fetch';
import { Conflict } from './conflict.js';
import { databaseStorage, DATABASE_TYPES } from './database.js';

export { Conflict };
const KEY =
  /^(csrf\.key|admins\.json|(entries|users|sessions|tokens|resets|logincodes|challenges|limits|previews|redirects|hidden|settings|trees|audit|sso|oauth|meta|schema|forms)\/[\w-]+\.json|submissions\/[0-9a-z-]+\/[\w-]+\.json|comments\/[a-z][a-z0-9_-]*\/[\w-]+\.json|(items|slugs)\/[a-z][a-z0-9_-]*\/[\w-]+\.json|translations\/[a-z]{2,3}\/[a-z][a-z0-9_-]*\/[\w-]+\.json|history\/[a-f0-9]+\/[\w-]+\.json|webhooks\/(due|retry)\/[\w-]+\.json|media\/[\w-]+\.[a-z0-9]+|formfiles\/[0-9a-z-]+\/[\w-]+\.[a-z0-9]+|notfound\/[\w-]+\.json|starters\/[\w-]+\.json|probe\/[\w-]+)$/;
const PREFIX =
  /^(entries|users|sessions|tokens|resets|logincodes|challenges|limits|previews|redirects|hidden|settings|trees|audit|sso|oauth|meta|forms|submissions\/[0-9a-z-]+|comments\/[a-z][a-z0-9_-]*|formfiles\/[0-9a-z-]+|items\/[a-z][a-z0-9_-]*|notfound|starters|translations\/[a-z]{2,3}\/[a-z][a-z0-9_-]*|history\/[a-f0-9]+|webhooks\/(due|retry))\/$/;
/** Whether a key is one the library itself would ever use. */
export const validKey = (key) => KEY.test(key);
const check = (key) => {
  if (!KEY.test(key)) throw new Error('Invalid storage key');
  return key;
};
const checkPrefix = (p) => {
  if (!PREFIX.test(p)) throw new Error('Invalid storage prefix');
  return p;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The part of an object of this size a Range header asks for: null for all of it (no range, or one we do not
 * serve), { start, end } (inclusive), or { unsatisfiable: true }. One range only.
 */
export function byteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || !(m[1] || m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start >= size || start > end ? { unsatisfiable: true } : { start, end };
}

/**
 * What stream() answers: null when missing, else { size, etag?, notModified?, unsatisfiable?, start, end, partial,
 * body (a web ReadableStream or a Buffer) }. This one cuts the part out of a body already in memory.
 */
// The parts of an S3 listing read for each object, built once.
const S3_TAGS = Object.fromEntries(
  ['Key', 'ETag', 'LastModified', 'IsTruncated', 'NextContinuationToken'].map((n) => [n, new RegExp(`<${n}>([^<]*)</${n}>`)]),
);

export function partOf(body, range, etag) {
  const r = byteRange(range, body.length);
  if (r?.unsatisfiable) return { size: body.length, etag, unsatisfiable: true };
  const [start, end] = r ? [r.start, r.end] : [0, body.length - 1];
  return { size: body.length, etag, start, end, partial: !!r, body: r ? body.subarray(start, end + 1) : body };
}

/*
 * Which version of a file this is, without reading it. Every write renames a new file into place, so the inode
 * changes each time; with the size and the modified time to the nanosecond, a listing can tell an unchanged file.
 */
const stampOf = (info) => `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}`;

// A folder's own stamp: every write renames a file into it and every delete unlinks one, both of which change it.
const folderStamp = (info) => `${info.dev}:${info.ino}:${info.mtimeNs}:${info.ctimeNs}`;
// A listing is only kept once its folder has been still this long, so a change within one tick of a coarse clock
// (some file systems keep whole seconds) is never missed.
const SETTLED_MS = 2000;
const MAX_LISTINGS = 512;

function fileStorage({ dir = './cms-data', listCache = true }) {
  const path = (key) => join(dir, check(key));
  const hash = (b) => createHash('sha256').update(b).digest('hex');
  const read = (p) =>
    readFile(p).catch((e) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });

  // A lock file makes compare-and-write safe when the CLI and server run side by side. Each lock holds its
  // owner's token: only the owner removes it, and a stale one is taken over by renaming, which only one process can win.
  async function locked(p, fn) {
    const lock = `${p}.lock`;
    const me = randomUUID();
    for (let i = 0; ; i++) {
      try {
        await writeFile(lock, me, { flag: 'wx', mode: 0o600 });
        break;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        const s = await stat(lock).catch(() => null);
        if (s && Date.now() - s.mtimeMs > 30000) await breakStale(lock);
        else if (i > 500) throw new Error(`Storage is locked: ${lock}`, { cause: e });
        else await sleep(10);
      }
    }
    try {
      return await fn();
    } finally {
      if ((await readFile(lock, 'utf8').catch(() => null)) === me) await unlink(lock).catch(() => {});
    }
  }
  async function breakStale(lock) {
    const aside = `${lock}.${randomUUID()}.stale`;
    try {
      await rename(lock, aside);
    } catch {
      return;
    } // someone else got there first
    const s = await stat(aside).catch(() => null);
    // Between our look and the rename a live lock may have replaced the stale one: give it back.
    if (s && Date.now() - s.mtimeMs <= 30000) await link(aside, lock).catch(() => {});
    await unlink(aside).catch(() => {});
  }
  /** Writes to a temporary file, flushes it to disk, then renames it into place and flushes the folder. */
  async function durableWrite(p, body) {
    const tmp = `${p}.${randomUUID()}.tmp`;
    const handle = await open(tmp, 'wx', 0o600);
    try {
      await handle.writeFile(body);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, p); // readers never see a half-written file
    try {
      const d = await open(dirname(p), 'r');
      try {
        await d.sync();
      } finally {
        await d.close();
      }
    } catch {
      /* not supported on every system */
    }
  }

  // Listings kept per prefix with the folder stamp they were read under (see list).
  const listings = new Map();

  return {
    async get(key, { ifNoneMatch, ifStamp } = {}) {
      // The stamp comes from the same open file as the body, so the two always belong together.
      let handle;
      try {
        handle = await open(path(key), 'r');
      } catch (e) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
      try {
        const stamp = stampOf(await handle.stat({ bigint: true }));
        // The caller's copy is this very file (list() trusts stamps the same way): no need to read and hash it.
        if (ifNoneMatch && ifStamp === stamp) return { notModified: true, stamp };
        const body = await handle.readFile();
        const etag = hash(body);
        return etag === ifNoneMatch ? { notModified: true, stamp } : { body, etag, stamp };
      } finally {
        await handle.close();
      }
    },
    /** Streams a file (or the part asked for) without reading it all first. The ETag comes from the file's stamp. */
    async stream(key, { range } = {}) {
      let handle;
      try {
        handle = await open(path(key), 'r');
      } catch (e) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
      try {
        const info = await handle.stat({ bigint: true });
        const size = Number(info.size);
        const etag = `"${createHash('sha256').update(stampOf(info)).digest('base64url').slice(0, 27)}"`;
        const r = byteRange(range, size);
        if (r?.unsatisfiable) {
          await handle.close();
          return { size, etag, unsatisfiable: true };
        }
        const [start, end] = r ? [r.start, r.end] : [0, size - 1];
        // The stream closes the file when it ends, fails or is cancelled (a visitor leaving mid-video).
        const body = size ? Readable.toWeb(handle.createReadStream({ start, end, autoClose: true })) : Buffer.alloc(0);
        if (!size) await handle.close();
        return { size, etag, start, end, partial: !!r, body };
      } catch (e) {
        await handle.close().catch(() => {});
        throw e;
      }
    },
    async put(key, body, { ifMatch, onlyIfNew } = {}) {
      const p = path(key);
      await mkdir(dirname(p), { recursive: true, mode: 0o700 });
      return locked(p, async () => {
        if (ifMatch || onlyIfNew) {
          const old = await read(p);
          if (onlyIfNew ? old : !old || hash(old) !== ifMatch) throw new Conflict();
        }
        await durableWrite(p, body);
        return hash(Buffer.from(body));
      });
    },
    async delete(key) {
      await unlink(path(key)).catch((e) => {
        if (e.code !== 'ENOENT') throw e;
      });
    },
    async list(prefix) {
      checkPrefix(prefix);
      const folder = join(dir, prefix);
      // The folder is looked at before its names are read: a change made while reading moves its stamp past this one.
      const before = listCache ? await stat(folder, { bigint: true }).catch(() => null) : null;
      const stamp = before && folderStamp(before);
      const kept = stamp && listings.get(prefix);
      if (kept?.stamp === stamp) {
        listings.delete(prefix); // most recently used last
        listings.set(prefix, kept);
        return kept.found.slice();
      }
      const names = await readdir(folder).catch((e) => {
        if (e.code === 'ENOENT') return [];
        throw e;
      });
      const found = (
        await Promise.all(
          names
            .filter((n) => KEY.test(prefix + n))
            .map(async (n) => {
              const info = await stat(join(folder, n), { bigint: true }).catch(() => null);
              return info && { key: prefix + n, modified: Number(info.mtimeMs), stamp: stampOf(info) };
            }),
        )
      ).filter(Boolean);
      listings.delete(prefix);
      if (stamp && Date.now() - Number(before.mtimeMs) > SETTLED_MS) {
        listings.set(prefix, { stamp, found });
        if (listings.size > MAX_LISTINGS) listings.delete(listings.keys().next().value);
      }
      return found.slice();
    },
    async verify() {},
  };
}

function s3Storage({ bucket, accessKeyId, secretAccessKey, sessionToken, region = 'auto', endpoint, prefix = '' }) {
  for (const [k, v] of Object.entries({ bucket, accessKeyId, secretAccessKey })) if (!v) throw new TypeError(`S3 storage needs ${k}`);
  if (!endpoint) {
    if (region === 'auto') throw new TypeError('S3 storage needs a region (AWS) or an endpoint (R2 and others)');
    endpoint = `https://s3.${region}.amazonaws.com`;
  }
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new TypeError('S3 endpoint must use https');
  const client = new AwsClient({ accessKeyId, secretAccessKey, sessionToken, region, service: 's3', retries: 2 });
  const folder = prefix.replace(/^\/+|\/+$/g, '');
  const at = (key) =>
    [endpoint.replace(/\/+$/, ''), bucket, ...(folder ? folder.split('/') : []), ...check(key).split('/')]
      .map((p, i) => (i ? encodeURIComponent(p) : p))
      .join('/');
  const failed = async (res, what) => {
    const code = /<Code>([^<]+)<\/Code>/.exec(await res.text())?.[1] ?? '';
    return new Error(`S3 ${what} failed: ${res.status} ${code}`);
  };
  let verified;
  const root = folder ? `${folder}/` : '';
  const xml = (s) =>
    s
      .replace(/&quot;|&#34;/g, '"')
      .replace(/&apos;|&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');

  const driver = {
    async get(key, { ifNoneMatch } = {}) {
      const res = await client.fetch(at(key), { headers: ifNoneMatch ? { 'if-none-match': ifNoneMatch } : {} });
      if (res.status === 304) return { notModified: true };
      // Only a missing object means "empty". Anything else must never look like a fresh install.
      if (res.status === 404) {
        const text = await res.text();
        if (text.includes('NoSuchBucket')) throw new Error('S3 bucket does not exist');
        return null;
      }
      if (!res.ok) throw await failed(res, 'read');
      return { body: Buffer.from(await res.arrayBuffer()), etag: res.headers.get('etag') };
    },
    /** Streams an object, or the part asked for: the bucket cuts the range and answers If-None-Match itself. */
    async stream(key, { range, ifNoneMatch } = {}) {
      const headers = {};
      if (range && /^bytes=(\d*)-(\d*)$/.test(range)) headers.range = range;
      if (ifNoneMatch) headers['if-none-match'] = ifNoneMatch;
      const res = await client.fetch(at(key), { headers });
      const etag = res.headers.get('etag') ?? undefined;
      if (res.status === 304) return { notModified: true, etag };
      if (res.status === 404) {
        await res.body?.cancel();
        return null;
      }
      if (res.status === 416) {
        await res.body?.cancel();
        return { size: Number(/\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1] ?? 0), etag, unsatisfiable: true };
      }
      if (!res.ok) throw await failed(res, 'read');
      const part = res.status === 206 && /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('content-range') ?? '');
      if (part) return { size: Number(part[3]), etag, start: Number(part[1]), end: Number(part[2]), partial: true, body: res.body };
      const size = Number(res.headers.get('content-length'));
      return { size, etag, start: 0, end: size - 1, partial: false, body: res.body ?? Buffer.alloc(0) };
    },
    async put(key, body, { type = 'application/octet-stream', ifMatch, onlyIfNew } = {}) {
      const headers = { 'content-type': type };
      if (ifMatch) headers['if-match'] = ifMatch;
      if (onlyIfNew) headers['if-none-match'] = '*';
      const res = await client.fetch(at(key), { method: 'PUT', headers, body });
      if ([409, 412].includes(res.status) || (ifMatch && res.status === 404)) throw new Conflict();
      if (!res.ok) throw await failed(res, 'write');
      return res.headers.get('etag');
    },
    /** Size and etag without downloading the object, or null if it is missing. */
    async head(key) {
      const res = await client.fetch(at(key), { method: 'HEAD' });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`S3 read failed: ${res.status}`);
      return { size: Number(res.headers.get('content-length')), etag: res.headers.get('etag') };
    },
    /** Where presigned uploads go, for the dashboard's connect-src. */
    presignOrigin: new URL(endpoint).origin,
    /** A short-lived address the browser can PUT one object to, so the bytes never pass through the server. */
    async presign(key, { expires = 600, type = 'application/octet-stream' } = {}) {
      const target = new URL(at(key));
      target.searchParams.set('X-Amz-Expires', String(Math.min(3600, Math.max(30, expires))));
      const signed = await client.sign(target.toString(), { method: 'PUT', headers: { 'content-type': type }, aws: { signQuery: true } });
      return signed.url;
    },
    async delete(key) {
      const res = await client.fetch(at(key), { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw await failed(res, 'delete');
    },
    async list(prefix) {
      checkPrefix(prefix);
      const found = [];
      let next;
      do {
        const query = new URLSearchParams({ 'list-type': '2', prefix: root + prefix, ...(next && { 'continuation-token': next }) });
        const res = await client.fetch(`${endpoint.replace(/\/+$/, '')}/${bucket}?${query}`);
        if (!res.ok) throw await failed(res, 'list');
        const body = await res.text();
        const tag = (part, name) => {
          const m = S3_TAGS[name].exec(part);
          return m && xml(m[1]);
        };
        for (const [, part] of body.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const key = tag(part, 'Key').slice(root.length);
          if (KEY.test(key)) found.push({ key, etag: tag(part, 'ETag'), modified: Date.parse(tag(part, 'LastModified')) });
        }
        next = tag(body, 'IsTruncated') === 'true' ? tag(body, 'NextContinuationToken') : undefined;
      } while (next);
      return found;
    },
    /** Refuse providers that ignore conditional writes: edits would silently overwrite each other. */
    verify() {
      verified ??= (async () => {
        const key = `probe/${randomUUID()}`;
        const refused = (opts) =>
          driver.put(key, 'b', opts).then(
            () => false,
            (e) => {
              if (e instanceof Conflict) return true;
              throw e;
            },
          );
        await driver.put(key, 'a', { onlyIfNew: true });
        const ok = (await refused({ onlyIfNew: true })) && (await refused({ ifMatch: '"0000"' }));
        await driver.delete(key);
        if (!ok) throw new Error('This storage provider ignores conditional writes, so it cannot be used safely');
      })().catch((e) => {
        verified = undefined;
        throw e;
      });
      return verified;
    },
  };
  return driver;
}

/** A driver that cannot stream (a database) reads the whole object instead. */
function withStream(driver) {
  driver.stream ??= async (key, { range } = {}) => {
    const found = await driver.get(key);
    return found && partOf(Buffer.from(found.body), range, found.etag ? `"${String(found.etag).replace(/"/g, '')}"` : undefined);
  };
  return driver;
}

function single(config) {
  if (config.type === 'file') return fileStorage(config);
  if (config.type === 's3') return s3Storage(config);
  if (DATABASE_TYPES.includes(config.type)) return databaseStorage(config, check, checkPrefix);
  throw new TypeError(`storage.type must be one of: file, s3, ${DATABASE_TYPES.join(', ')}`);
}

/** config.media optionally keeps uploads somewhere else, such as files or a bucket. */
export function createStorage(config = { type: 'file' }) {
  const main = withStream(single(config));
  if (!config.media) return main;
  const media = withStream(single(config.media));
  const at = (key) => (key.startsWith('media/') ? media : main);
  return {
    stream: (key, options) => at(key).stream(key, options),
    ...(main.getMany && { getMany: (keys, etags) => main.getMany(keys, etags) }),
    index: main.index,
    presign: media.presign?.bind(media),
    presignOrigin: media.presignOrigin,
    head: (key) => at(key).head?.(key),
    get: (key, options) => at(key).get(key, options),
    put: (key, body, options) => at(key).put(key, body, options),
    delete: (key) => at(key).delete(key),
    list: (prefix) => main.list(prefix),
    verify: async () => {
      await main.verify();
      await media.verify();
    },
    close: async () => {
      await main.close?.();
      await media.close?.();
    },
  };
}

/** Reads the storage choice from environment variables. Used by the CLI. */
export function storageFromEnv(env = process.env) {
  const type = env.CONTENTMENT_STORAGE || 'file';
  const files = { type: 'file', dir: env.CONTENTMENT_DATA || './cms-data' };
  const bucket = () => ({
    type: 's3',
    bucket: env.CONTENTMENT_S3_BUCKET,
    region: env.CONTENTMENT_S3_REGION || undefined,
    endpoint: env.CONTENTMENT_S3_ENDPOINT || undefined,
    accessKeyId: env.CONTENTMENT_S3_ACCESS_KEY_ID,
    secretAccessKey: env.CONTENTMENT_S3_SECRET_ACCESS_KEY,
    prefix: env.CONTENTMENT_S3_PREFIX || '',
  });
  if (type === 'file') return files;
  if (type === 's3') return bucket();
  if (!DATABASE_TYPES.includes(type)) return { type };
  // Unset values are left out so the database driver's own defaults apply.
  const config = Object.fromEntries(
    Object.entries({
      type,
      url: env.CONTENTMENT_DB_URL,
      host: env.CONTENTMENT_DB_HOST,
      port: env.CONTENTMENT_DB_PORT && Number(env.CONTENTMENT_DB_PORT),
      socketPath: env.CONTENTMENT_DB_SOCKET,
      user: env.CONTENTMENT_DB_USER,
      password: env.CONTENTMENT_DB_PASSWORD,
      database: env.CONTENTMENT_DB_NAME,
      file: env.CONTENTMENT_DB_FILE,
      table: env.CONTENTMENT_DB_TABLE,
    }).filter(([, v]) => v),
  );
  const media = env.CONTENTMENT_MEDIA;
  return media ? { ...config, media: media === 's3' ? bucket() : files } : config;
}
