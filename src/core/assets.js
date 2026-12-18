/*
 * The browser files (client.js, the dashboard's and the page editor's modules, the CSS). There is no build step, so
 * they are read once, on first use, and kept in memory with their gzip and brotli versions.
 *
 * Each module's own imports get ?v=<version>, a hash of every file, so a module asked for with the current version
 * can be cached for good: a new release changes the version, and with it every address. client.js and anything
 * asked for without the version (a site links /cms/client.js as it is) is checked with its ETag on each use.
 */
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { gzip as gzipCb, brotliCompress as brotliCb, constants } from 'node:zlib';

const gzip = promisify(gzipCb);
const brotli = promisify(brotliCb);
import { BASE_HEADERS, matchesEtag } from './shared.js';

export { matchesEtag };

// Relative module addresses in `from '…'` and `import('…')`: the only kind the browser code uses.
const IMPORT = /(\bfrom\s*|\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"?#\s]+\.js)\2/g;
const FOREVER = 'public, max-age=31536000, immutable';
const SMALL = 1024; // not worth compressing

/** Which compression the request accepts, best first: 'br', 'gzip' or null. */
export function acceptedEncoding(header) {
  const offered = new Map();
  for (const part of (header ?? '').toLowerCase().split(',')) {
    const [name, ...params] = part.trim().split(';');
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    offered.set(name.trim(), q ? Number(q.slice(2)) : 1);
  }
  const ok = (name) => (offered.get(name) ?? offered.get('*') ?? 0) > 0;
  if (ok('br')) return 'br';
  if (ok('gzip')) return 'gzip';
  return null;
}

/**
 * files: { path: [file on disk, content type] }. prepare(path, text) may change a file's text before it is kept
 * (config.js carries this site's settings).
 */
export function createAssets(files, { prepare = async (_path, text) => text } = {}) {
  let ready;
  function build() {
    ready ??= (async () => {
      const raw = await Promise.all(
        Object.entries(files).map(async ([path, [file, type]]) => [path, type, await prepare(path, await readFile(file, 'utf8'))]),
      );
      const all = createHash('sha256');
      for (const [path, , text] of raw) all.update(path).update('\0').update(text).update('\0');
      const version = all.digest('hex').slice(0, 16);
      // Each module's own static imports (from '…'), as served paths: what loads before it can run.
      const imports = new Map(
        raw
          .filter(([, type]) => type === 'text/javascript')
          .map(([path, , text]) => [
            path,
            [...text.matchAll(IMPORT)]
              .filter(([, lead]) => lead.startsWith('from'))
              .map(([, , , spec]) => new URL(spec, `x:${path}`).pathname),
          ]),
      );
      /** Every module an entry needs before it runs, itself first: worth asking for at once instead of level by level. */
      const graph = (entry) => {
        const seen = new Set();
        const visit = (p) => {
          if (seen.has(p) || !imports.has(p)) return;
          seen.add(p);
          for (const q of imports.get(p)) visit(q);
        };
        visit(entry);
        return [...seen].map((p) => `${p}?v=${version}`);
      };
      const map = new Map();
      for (const [path, type, text] of raw) {
        let out = text;
        if (type === 'text/javascript') {
          out = out.replace(IMPORT, (_m, lead, q, spec) => `${lead}${q}${spec}?v=${version}${q}`);
          // client.js builds its one import from where it was loaded, and asks for that module's own imports with it.
          out = out.replace('/client/page/main.js`', `/client/page/main.js?v=${version}\``);
          out = out.replace('const PRELOAD = [];', `const PRELOAD = ${JSON.stringify(graph('/client/page/main.js'))};`);
        }
        const body = Buffer.from(out);
        const tag = createHash('sha256').update(body).digest('base64url').slice(0, 22);
        map.set(path, { type, body, tag, encoded: {} });
      }
      return { version, map, graph };
    })().catch((e) => {
      ready = undefined; // a missing file is a packaging fault: try again next time instead of failing for good
      throw e;
    });
    return ready;
  }

  // Compressed once per file and kept, off the main thread (brotli at its best setting takes tens of milliseconds for
  // the larger files, which would otherwise hold up every other request on the first visit after a start).
  function encodedBody(asset, encoding) {
    if (!encoding || asset.body.length < SMALL) return null;
    asset.encoded[encoding] ??= (
      encoding === 'br'
        ? brotli(asset.body, {
            params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: asset.body.length },
          })
        : gzip(asset.body, { level: 9 })
    ).catch((e) => {
      delete asset.encoded[encoding];
      throw e;
    });
    return asset.encoded[encoding];
  }

  return {
    has: (path) => Object.hasOwn(files, path),
    paths: () => Object.keys(files),
    /** The version token the current files carry (for the dashboard page's own links). */
    version: async () => (await build()).version,
    /** The modules an entry needs, with the current version: for modulepreload links. */
    graph: async (entry) => (await build()).graph(entry),
    /** Answers a GET for one of the files. */
    async serve(req, url, path) {
      const { version, map } = await build();
      const asset = map.get(path);
      const encoding = acceptedEncoding(req.headers.get('accept-encoding'));
      // Which version is sent is known before it is made, so a 304 never waits for compression.
      const compressed = !!encoding && asset.body.length >= SMALL;
      const etag = `"${asset.tag}${compressed ? `-${encoding}` : ''}"`;
      const headers = {
        ...BASE_HEADERS,
        'content-type': `${asset.type}; charset=utf-8`,
        'cache-control': url.searchParams.get('v') === version ? FOREVER : 'no-cache',
        etag,
        vary: 'accept-encoding',
      };
      const every = [`"${asset.tag}"`, `"${asset.tag}-br"`, `"${asset.tag}-gzip"`];
      if (matchesEtag(req.headers.get('if-none-match'), every)) return new Response(null, { status: 304, headers });
      const encoded = compressed ? await encodedBody(asset, encoding) : null;
      if (encoded) headers['content-encoding'] = encoding;
      return new Response(encoded ?? asset.body, { headers });
    },
  };
}
