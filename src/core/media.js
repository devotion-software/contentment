// The media library: uploads, direct uploads to S3-compatible buckets, deleting, and serving files (with smaller copies).
import * as s from '../security.js';
import { Conflict, partOf } from '../storage.js';
import { matchesEtag } from './assets.js';
import { HttpError, BASE_HEADERS, readBody, json, readJson, forTokens, UPLOAD_SCOPE, MEDIA_SCOPE } from './shared.js';
import { allowsMedia } from '../access.js';
import { fetchPublic } from '../fetchpublic.js';

const EXT = 'png|jpg|gif|webp|pdf|txt|csv|md|mp4|webm';
const NAMES = {
  images: 'pictures (PNG, JPEG, GIF, WebP)',
  pdf: 'PDFs',
  text: 'text files (.txt, .csv, .md)',
  video: 'videos (MP4, WebM)',
};
// A readable address chosen for a file: up to five lower-case folders and a name, ending in the file's own extension.
const PATH = new RegExp(`^(?:[a-z0-9][a-z0-9._-]{0,59}/){0,4}[a-z0-9][a-z0-9._-]{0,99}\\.(${EXT})$`);
// A file's own address under <base>/media/.
const OWN_FILE = new RegExp(`^/media/([\\w-]+\\.(${EXT}))$`);

/** A folder name: up to 60 characters of text on one line, or null for none. */
export function cleanFolder(v) {
  if (v === null || v === '') return null;
  const name = String(v).replace(/\s+/g, ' ').trim();
  if (!name) return null;
  if (name.length > 60 || [...name].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127))
    throw new HttpError(400, 'A folder name is at most 60 characters on one line');
  return name;
}

/** An ETag as HTTP wants it (quoted), from whatever form a driver gives. */
const quoted = (etag) => (etag ? `"${String(etag).replace(/^W\//, '').replace(/"/g, '')}"` : undefined);

export function setupMedia(ctx) {
  const { route, storage, records, base, maxUploadBytes, imagesReady, publicAge, uploadTypes } = ctx;
  const allowedText = () => {
    const list = [...uploadTypes].map((g) => NAMES[g]);
    return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0];
  };

  // url: the chosen address if there is one, else the file's own. ?v= changes when the file is replaced, so
  // browsers fetch the new one; addresses saved before still work, and catch up once their cached copy expires.
  const mediaRow = (m) => ({
    id: m.id,
    name: m.name,
    mime: m.mime,
    size: m.size,
    width: m.width,
    height: m.height,
    alt: m.alt,
    path: m.path ?? null,
    folder: m.folder ?? null,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt ?? m.createdAt,
    url: `${base}/media/${m.path ?? m.file}${m.v ? `?v=${m.v}` : ''}`,
    file: `${base}/media/${m.file}`,
  });
  const found = async (id) => {
    const m = await records.read(`meta/${id}.json`);
    if (!m || m.pending || m.binned) throw new HttpError(404, 'No such file');
    return m;
  };
  const extOf = (m) => m.file.split('.').pop();
  /**
   * Checks an upload and returns { body, kind, size } (size: width and height for pictures). name only tells text
   * kinds apart (.txt, .csv, .md); the bytes decide everything else.
   */
  const checkFile = async (buf, name = '') => {
    const kind = s.sniff(buf, name);
    if (!kind || !uploadTypes.has(kind.group)) throw new HttpError(415, `Only ${allowedText()} can be uploaded`);
    const images = await imagesReady;
    if (images && kind.mime.startsWith('image/')) {
      try {
        const { buffer, ...size } = await images.inspect(buf, kind.ext);
        return { body: buffer, kind, size };
      } catch (e) {
        throw new HttpError(400, e.message);
      }
    }
    return { body: buf, kind, size: {} };
  };
  /** Stores a new file in the library. */
  // by: who uploaded it (a user id), for people limited to changing their own uploads.
  const addFile = async ({ body, kind, size }, { name, alt = '', by = null }) => {
    const id = s.token();
    const file = `${id}.${kind.ext}`;
    await storage.verify();
    await storage.put(`media/${file}`, body, { type: kind.mime, onlyIfNew: true });
    const m = {
      id,
      file,
      mime: kind.mime,
      size: body.length,
      ...size,
      createdAt: Date.now(),
      name: String(name || file).slice(0, 200),
      alt: String(alt).slice(0, 500),
      by,
    };
    await records.create(`meta/${id}.json`, m);
    return m;
  };
  /** Puts new bytes in place of a file's, keeping its id and addresses. Smaller copies are made again when asked. */
  const overwrite = async (m, { body, size }) => {
    await storage.put(`media/${m.file}`, body, { type: m.mime });
    for (const w of (await imagesReady)?.widths ?? []) await storage.delete(`media/${m.id}-${w}.webp`).catch(() => {});
    return records.update(
      `meta/${m.id}.json`,
      (row) => row && { ...row, ...size, size: body.length, v: (row.v ?? 0) + 1, updatedAt: Date.now() },
    );
  };
  route('GET', '/media', forTokens('editor'), async () =>
    json(
      (await records.list('meta/'))
        .filter((m) => !m.pending && !m.binned)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(mediaRow),
    ),
  );

  // ---- Direct uploads: the browser sends the file straight to the bucket (S3 and R2 only) ----------
  const PENDING_MS = 60 * 60 * 1000;
  route('POST', '/media/direct', forTokens('editor', UPLOAD_SCOPE), async ({ req, user }) => {
    if (!storage.presign) throw new HttpError(400, 'Direct uploads need media stored in an S3-compatible bucket');
    const b = await readJson(req);
    const size = Number(b.size);
    if (!Number.isInteger(size) || size < 1 || size > maxUploadBytes)
      throw new HttpError(413, `Files can be at most ${Math.floor(maxUploadBytes / 1048576)} MB`);
    // Forget abandoned attempts, so unfinished uploads do not pile up in the bucket.
    for (const m of (await records.list('meta/')).filter((m) => m.pending && Date.now() - m.createdAt > PENDING_MS)) {
      await storage.delete(`media/${m.id}.upload`).catch(() => {});
      await records.remove(`meta/${m.id}.json`).catch(() => {});
    }
    await storage.verify();
    const id = s.token();
    await records.create(`meta/${id}.json`, {
      id,
      pending: true,
      by: user?.id ?? null,
      size,
      createdAt: Date.now(),
      file: `${id}.upload`,
      mime: 'application/octet-stream',
      name: String(b.name ?? id).slice(0, 200),
      alt: String(b.alt ?? '').slice(0, 500),
    });
    return json(
      {
        id,
        method: 'PUT',
        url: await storage.presign(`media/${id}.upload`, { expires: 600 }),
        headers: { 'content-type': 'application/octet-stream' },
      },
      201,
    );
  });

  route('POST', '/media/direct/([\\w-]+)/finish', forTokens('editor', UPLOAD_SCOPE), async ({ user, params: [id] }) => {
    const pending = await records.read(`meta/${id}.json`);
    if (!pending?.pending || (pending.by ?? null) !== (user?.id ?? null)) throw new HttpError(404, 'No upload is waiting with that id');
    const staged = `media/${id}.upload`;
    const drop = async () => {
      await storage.delete(staged).catch(() => {});
      await records.remove(`meta/${id}.json`).catch(() => {});
    };
    // The signed address cannot limit the size, so the real size is checked here and anything too big is deleted,
    // before it is downloaded: someone could have put gigabytes there.
    const tooBig = (size) => size > maxUploadBytes || size !== pending.size;
    const info = storage.head ? await storage.head(staged) : undefined;
    if (info === null) {
      await records.remove(`meta/${id}.json`);
      throw new HttpError(400, 'The file never arrived. Try again');
    }
    if (info && (!Number.isFinite(info.size) || tooBig(info.size))) {
      await drop();
      throw new HttpError(413, 'The file is not the size that was announced, or is too big');
    }
    const object = await storage.get(staged);
    if (!object) {
      await records.remove(`meta/${id}.json`);
      throw new HttpError(400, 'The file never arrived. Try again');
    }
    if (tooBig(object.body.length)) {
      await drop();
      throw new HttpError(413, 'The file is not the size that was announced, or is too big');
    }
    const kind = s.sniff(object.body, pending.name);
    if (!kind || !uploadTypes.has(kind.group)) {
      await drop();
      throw new HttpError(415, `Only ${allowedText()} can be uploaded`);
    }
    const images = await imagesReady;
    let size = {};
    let body = object.body;
    if (images && kind.mime.startsWith('image/')) {
      try {
        ({ buffer: body, ...size } = await images.inspect(object.body, kind.ext));
      } catch (e) {
        await drop();
        throw new HttpError(400, e.message);
      }
    }
    const file = `${id}.${kind.ext}`;
    await storage.put(`media/${file}`, body, { type: kind.mime, onlyIfNew: true });
    await storage.delete(staged).catch(() => {});
    const m = {
      id,
      file,
      mime: kind.mime,
      size: body.length,
      ...size,
      createdAt: Date.now(),
      name: pending.name,
      alt: pending.alt,
      by: pending.by,
    };
    await records.update(`meta/${id}.json`, () => m);
    return json(mediaRow(m), 201);
  });

  route('POST', '/media', forTokens('editor', UPLOAD_SCOPE), async ({ req, url, user }) => {
    const m = await addFile(await checkFile(await readBody(req, maxUploadBytes), url.searchParams.get('name') ?? ''), {
      name: url.searchParams.get('name'),
      alt: url.searchParams.get('alt') ?? '',
      by: user?.id ?? null,
    });
    return json(mediaRow(m), 201);
  });

  // From a web address: the server downloads it (public addresses only) and checks it like any upload.
  route('POST', '/media/from-url', forTokens('editor', UPLOAD_SCOPE), async ({ req, user }) => {
    const b = await readJson(req);
    const { body, finalUrl } = await fetchPublic(b.url, { maxBytes: maxUploadBytes });
    const last = decodeURIComponent(finalUrl.pathname.split('/').pop() || '').replace(/[^\w .()-]/g, '');
    const checked = await checkFile(body, last);
    const m = await addFile(checked, { name: b.name || last || finalUrl.hostname, alt: b.alt ?? '', by: user?.id ?? null });
    return json(mediaRow(m), 201);
  });

  // Name, description (alt) and readable address. A new address keeps the old ones working, so pages never break.
  route('PATCH', '/media/([\\w-]+)', forTokens('editor', MEDIA_SCOPE), async ({ req, params: [id] }) => {
    const b = await readJson(req);
    const folder = b.folder === undefined ? undefined : cleanFolder(b.folder);
    const m = await found(id);
    let path = m.path ?? null;
    if (b.path !== undefined) {
      path = b.path === null || b.path === '' ? null : String(b.path).trim().replace(/^\/+/, '').toLowerCase();
      if (path !== null) {
        if (!PATH.test(path))
          throw new HttpError(400, 'Use lower-case letters, digits, dots, dashes and / between folders, ending in the file’s type');
        if (path.split('.').pop() !== extOf(m)) throw new HttpError(400, `The address must end in .${extOf(m)}`);
        if (await records.read(`meta/${path.split('/').pop().split('.')[0]}.json`)) throw new HttpError(409, 'That address is taken');
        if ((await records.list('meta/')).some((o) => o.id !== id && o.paths?.includes(path)))
          throw new HttpError(409, 'That address is taken');
      }
    }
    const next = await records.update(`meta/${id}.json`, (row) => {
      if (!row) return null;
      const out = { ...row, updatedAt: Date.now() };
      if (b.name !== undefined) out.name = String(b.name).trim().slice(0, 200) || row.name;
      if (b.alt !== undefined) out.alt = String(b.alt).slice(0, 500);
      // A folder only groups files on the Media screen: their addresses never change with it.
      if (folder === null) delete out.folder;
      else if (folder !== undefined) out.folder = folder;
      if (b.path !== undefined) {
        if (path) out.path = path;
        else delete out.path;
        out.paths = [...new Set([...(row.paths ?? []), ...(path ? [path] : [])])];
      }
      return out;
    });
    if (!next) throw new HttpError(404, 'No such file');
    return json(mediaRow(next));
  });

  // Replace with a new upload of the same type: everything that shows it shows the new one.
  route('PUT', '/media/([\\w-]+)/file', forTokens('publisher', MEDIA_SCOPE), async ({ req, params: [id] }) => {
    const m = await found(id);
    const checked = await checkFile(await readBody(req, maxUploadBytes), m.file);
    if (checked.kind.mime !== m.mime)
      throw new HttpError(415, `Replace it with another ${extOf(m).toUpperCase()} file, so its address stays right`);
    return json(mediaRow(await overwrite(m, checked)));
  });

  // Replace with a file from a web address (public addresses only), checked like any upload and of the same type.
  route('PUT', '/media/([\\w-]+)/from-url', forTokens('publisher', MEDIA_SCOPE), async ({ req, params: [id] }) => {
    const m = await found(id);
    const { body } = await fetchPublic((await readJson(req)).url, { maxBytes: maxUploadBytes });
    const checked = await checkFile(body, m.file);
    if (checked.kind.mime !== m.mime)
      throw new HttpError(
        415,
        `That address is not a ${extOf(m).toUpperCase()} file. Use one of the same type, so its address stays right`,
      );
    return json(mediaRow(await overwrite(m, checked)));
  });

  // Resize a picture: in place (publisher), or as a new copy.
  route('POST', '/media/([\\w-]+)/resize', forTokens('editor', UPLOAD_SCOPE), async ({ req, user, params: [id] }) => {
    const b = await readJson(req);
    const m = await found(id);
    const images = await imagesReady;
    if (!images) throw new HttpError(400, 'Resizing needs the "sharp" package on the server');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(m.mime))
      throw new HttpError(400, 'Only PNG, JPEG and WebP pictures can be resized');
    const width = Number(b.width);
    if (!Number.isInteger(width) || width < 16 || !(width < m.width))
      throw new HttpError(400, `Choose a width from 16 to ${m.width - 1} pixels`);
    if (!b.copy && user.role === 'editor') throw new HttpError(403, 'Only publishers can resize a file in place; make a copy instead');
    if (!b.copy && user.role !== 'admin' && !allowsMedia(user.scope, m, user.id))
      throw new HttpError(403, 'You can only change files you uploaded; make a copy instead');
    const object = await storage.get(`media/${m.file}`);
    if (!object) throw new HttpError(404, 'No such file');
    const { buffer, ...size } = await images.resize(object.body, width, extOf(m));
    if (b.copy) {
      const copy = await addFile(
        { body: buffer, kind: { ext: extOf(m), mime: m.mime }, size },
        { name: `${m.name} (${size.width}px)`, alt: m.alt, by: user?.id ?? null },
      );
      return json(mediaRow(copy), 201);
    }
    return json(mediaRow(await overwrite(m, { body: buffer, size })));
  });

  // Crop, turn and mirror a picture: in place (publisher), or as a new copy. Turning happens first; the crop is
  // measured on the turned picture, as the dashboard shows it.
  route('POST', '/media/([\\w-]+)/edit', forTokens('editor', UPLOAD_SCOPE), async ({ req, user, params: [id] }) => {
    const b = await readJson(req);
    const m = await found(id);
    const images = await imagesReady;
    if (!images) throw new HttpError(400, 'Cropping needs the "sharp" package on the server');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(m.mime))
      throw new HttpError(400, 'Only PNG, JPEG and WebP pictures can be cropped or turned');
    const rotate = b.rotate ?? 0;
    if (![0, 90, 180, 270].includes(rotate)) throw new HttpError(400, 'Turn by 0, 90, 180 or 270 degrees');
    const flip = !!b.flip;
    const [w, h] = rotate % 180 ? [m.height, m.width] : [m.width, m.height];
    let crop = null;
    if (b.crop != null) {
      const c = b.crop;
      const n = ['left', 'top', 'width', 'height'].map((k) => c?.[k]);
      if (!n.every(Number.isInteger) || n[0] < 0 || n[1] < 0 || n[2] < 8 || n[3] < 8 || n[0] + n[2] > w || n[1] + n[3] > h)
        throw new HttpError(400, `The crop must be at least 8 × 8 pixels and inside the ${w} × ${h} picture`);
      // The whole picture is no crop at all.
      if (n[2] < w || n[3] < h) crop = { left: n[0], top: n[1], width: n[2], height: n[3] };
    }
    if (!rotate && !flip && !crop) throw new HttpError(400, 'Nothing to change: crop, turn or mirror the picture first');
    if (!b.copy && user.role === 'editor') throw new HttpError(403, 'Only publishers can change a file in place; make a copy instead');
    if (!b.copy && user.role !== 'admin' && !allowsMedia(user.scope, m, user.id))
      throw new HttpError(403, 'You can only change files you uploaded; make a copy instead');
    const object = await storage.get(`media/${m.file}`);
    if (!object) throw new HttpError(404, 'No such file');
    const { buffer, ...size } = await images.edit(object.body, { rotate, flip, crop }, extOf(m));
    if (b.copy) {
      const copy = await addFile(
        { body: buffer, kind: { ext: extOf(m), mime: m.mime }, size },
        { name: `${m.name} (edited)`, alt: m.alt, by: user?.id ?? null },
      );
      return json(mediaRow(copy), 201);
    }
    return json(mediaRow(await overwrite(m, { body: buffer, size })));
  });

  route('POST', '/media/([\\w-]+)/duplicate', forTokens('editor', UPLOAD_SCOPE), async ({ user, params: [id] }) => {
    const m = await found(id);
    const object = await storage.get(`media/${m.file}`);
    if (!object) throw new HttpError(404, 'No such file');
    const size = m.width ? { width: m.width, height: m.height } : {};
    const copy = await addFile(
      { body: object.body, kind: { ext: extOf(m), mime: m.mime }, size },
      { name: `${m.name} (copy)`, alt: m.alt, by: user?.id ?? null },
    );
    return json(mediaRow(copy), 201);
  });

  // Deleting puts a file in the bin (the bin option): no longer served or listed, and it keeps its addresses for when it
  // comes back. Without a bin, or when the bin is emptied, it is erased.
  route('DELETE', '/media/([\\w-]+)', forTokens('publisher', MEDIA_SCOPE), async ({ user, params: [id] }) => {
    const gone = await records.read(`meta/${id}.json`);
    if (!gone || gone.pending || gone.binned) throw new HttpError(404, 'No such file');
    if (ctx.binDays) {
      await records.update(`meta/${id}.json`, (row) => row && { ...row, binned: { at: Date.now(), by: user.email } });
      return json({ ok: true, binned: true });
    }
    await eraseMedia(id);
    return json({ ok: true });
  });
  /**
   * Adds a file from an import, checked like any upload. `path` (its old address, "2023/05/bread.jpg") becomes its
   * readable address when free; a file already there at that address is used instead of adding it again.
   */
  async function importFile(bytes, { name, alt = '', path = null, dryRun = false }) {
    path = path && PATH.test(path.toLowerCase()) ? path.toLowerCase() : null;
    const existing = path && (await records.list('meta/')).find((o) => !o.pending && !o.binned && o.paths?.includes(path));
    if (existing) return { ...mediaRow(existing), existed: true };
    const checked = await checkFile(bytes, name);
    if (dryRun) return { url: null, existed: false };
    const m = await addFile(checked, { name, alt });
    if (!path || path.split('.').pop() !== extOf(m) || (await records.read(`meta/${path.split('/').pop().split('.')[0]}.json`)))
      return { ...mediaRow(m), existed: false };
    return { ...mediaRow(await records.update(`meta/${m.id}.json`, (row) => ({ ...row, path, paths: [path] }))), existed: false };
  }
  /** Removes a file for good, with its smaller copies. */
  async function eraseMedia(id) {
    const gone = await records.read(`meta/${id}.json`);
    if (!gone) return;
    await records.remove(`meta/${id}.json`);
    await storage.delete(`media/${gone.file}`);
    for (const w of (await imagesReady)?.widths ?? []) await storage.delete(`media/${id}-${w}.webp`).catch(() => {});
  }
  /** Takes a file out of the bin. */
  async function unbinMedia(id) {
    const m = await records.read(`meta/${id}.json`);
    if (!m?.binned) throw new HttpError(404, 'That is not in the bin');
    return records.update(`meta/${id}.json`, (row) => {
      if (!row?.binned) throw new HttpError(409, 'That is not in the bin any more');
      const { binned: _, ...rest } = row;
      return rest;
    });
  }

  // Which file each chosen address belongs to, so serving one does not read every file's details. Known again after
  // a change here or one another server announces, and at least every FRESH_MS.
  const FRESH_MS = 2000;
  let chosenPaths = null;
  const forgetPaths = () => (chosenPaths = null);
  records.watch(/^meta\//, forgetPaths);
  records.onForget(/^meta\//, forgetPaths);
  async function fileAt(wanted) {
    const now = Date.now();
    if (!chosenPaths || now - chosenPaths.at >= Math.max(publicAge, FRESH_MS)) {
      const built = (async () => {
        const map = new Map();
        for (const o of await records.list('meta/', publicAge))
          if (!o.binned) for (const p of o.paths ?? []) if (!map.has(p)) map.set(p, o.id);
        return map;
      })();
      chosenPaths = { at: now, map: built };
      built.catch(() => {
        if (chosenPaths?.map === built) chosenPaths = null;
      });
    }
    const id = (await chosenPaths.map).get(wanted);
    if (!id) return null;
    // Checked against the file's own record, which may have changed since.
    const m = await records.read(`meta/${id}.json`, publicAge);
    return m && !m.binned && m.paths?.includes(wanted) ? m : null;
  }

  const resizing = new Map(); // key of a copy being made -> its promise
  /** Makes and keeps a smaller copy: { bytes, etag, mime }, the original itself if resizing fails, or null. */
  async function makeVariant(images, m, key, w) {
    const original = await storage.get(`media/${m.file}`);
    if (!original) return null;
    try {
      const bytes = Buffer.from(await images.variant(original.body, w));
      const etag = await storage.put(key, bytes, { type: 'image/webp', onlyIfNew: true }).catch((e) => {
        if (!(e instanceof Conflict)) throw e;
      });
      return { bytes, etag, mime: 'image/webp' };
    } catch (e) {
      console.error('[contentment] could not resize an image:', e.message);
      return { bytes: Buffer.from(original.body), etag: original.etag, mime: m.mime };
    }
  }

  /** GET <base>/media/<file>: the response, or null when the address is not a media file. */
  async function serveMedia(req, url, path) {
    const media = OWN_FILE.exec(path);
    const chosen = media ? null : /^\/media\/(.+)$/.exec(path);
    if (req.method !== 'GET' || !(media || (chosen && PATH.test(chosen[1])))) return null;
    // Served through here so the bucket or folder can stay private. A file is found by its own name, or by an
    // address someone chose for it (old chosen addresses keep working).
    let m = media && (await records.read(`meta/${media[1].split('.')[0]}.json`, publicAge));
    if (m && m.file !== media[1]) m = null;
    const wanted = media ? media[1] : chosen[1];
    if (!m && PATH.test(wanted)) m = await fileAt(wanted);
    if (!m || m.pending || m.binned) throw new HttpError(404, 'Not found');
    const range = req.headers.get('range');
    const ifNoneMatch = req.headers.get('if-none-match');
    // An address with the file's current ?v= always shows the same bytes (replacing the file changes v).
    const current = !!m.v && url.searchParams.get('v') === String(m.v);
    const answer = (found, mime) => {
      if (!found) throw new HttpError(404, 'Not found');
      const headers = {
        ...BASE_HEADERS,
        // Text of every kind is sent as plain text, so a browser never runs or renders it as anything else.
        'content-type': mime.startsWith('text/') ? 'text/plain; charset=utf-8' : mime,
        'cache-control': current ? 'public, max-age=31536000, immutable' : 'public, max-age=86400',
        'content-security-policy': "default-src 'none'; sandbox",
        'accept-ranges': 'bytes',
        ...(m.mime === 'application/pdf' && { 'content-disposition': 'attachment' }),
        ...(found.etag && { etag: found.etag }),
      };
      // Unchanged since the browser last had it.
      if (found.notModified || (found.etag && matchesEtag(ifNoneMatch, [found.etag]))) {
        if (found.body && !Buffer.isBuffer(found.body)) found.body.cancel().catch(() => {});
        return new Response(null, { status: 304, headers });
      }
      // Part of a file (video players ask for parts to start quickly and to seek): one range only.
      if (found.unsatisfiable)
        return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${found.size}` } });
      headers['content-length'] = String(found.end - found.start + 1);
      if (!found.partial) return new Response(found.body, { headers });
      return new Response(found.body, {
        status: 206,
        headers: { ...headers, 'content-range': `bytes ${found.start}-${found.end}/${found.size}` },
      });
    };
    // ?w=640 gives a smaller copy, made once and kept. Only the listed widths are allowed, and never an enlargement.
    const w = Number(url.searchParams.get('w'));
    const images = Number.isInteger(w) && m.mime.startsWith('image/') && m.mime !== 'image/gif' ? await imagesReady : null;
    if (images?.widths.includes(w) && m.width > w) {
      const key = `media/${m.id}-${w}.webp`;
      // The copy is looked for first, streamed like any file (a browser's current copy gets 304 without reading
      // it): the original is only read when the copy has to be made.
      const made = await storage.stream(key, { range, ifNoneMatch });
      if (made) return answer(made, 'image/webp');
      // Visitors asking for the same new copy at once share one resize.
      let making = resizing.get(key);
      if (!making) {
        making = makeVariant(images, m, key, w).finally(() => resizing.delete(key));
        resizing.set(key, making);
      }
      const done = await making;
      if (!done) throw new HttpError(404, 'Not found');
      return answer(partOf(done.bytes, range, quoted(done.etag)), done.mime);
    }
    // The file itself is streamed (and only the part asked for), never read into memory whole.
    return answer(await storage.stream(`media/${m.file}`, { range, ifNoneMatch }), m.mime);
  }

  return { serveMedia, eraseMedia, unbinMedia, mediaRow, importFile };
}
