// The media library: uploads, direct uploads to S3-compatible buckets, deleting, and serving files (with smaller copies).
import * as s from '../security.js';
import { Conflict } from '../storage.js';
import { HttpError, BASE_HEADERS, readBody, json, readJson, forTokens } from './shared.js';

export function setupMedia(ctx) {
  const { route, storage, records, base, maxUploadBytes, imagesReady, publicAge } = ctx;

  const mediaRow = (m) => ({
    id: m.id,
    name: m.name,
    mime: m.mime,
    size: m.size,
    width: m.width,
    height: m.height,
    alt: m.alt,
    url: `${base}/media/${m.file}`,
  });
  route('GET', '/media', forTokens('editor'), async () =>
    json(
      (await records.list('meta/'))
        .filter((m) => !m.pending)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(mediaRow),
    ),
  );

  // ---- Direct uploads: the browser sends the file straight to the bucket (S3 and R2 only) ----------
  const PENDING_MS = 60 * 60 * 1000;
  route('POST', '/media/direct', forTokens('editor'), async ({ req, user }) => {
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

  route('POST', '/media/direct/([\\w-]+)/finish', forTokens('editor'), async ({ user, params: [id] }) => {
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
    const kind = s.sniff(object.body);
    if (!kind) {
      await drop();
      throw new HttpError(415, 'Only PNG, JPEG, GIF, WebP and PDF files are allowed');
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
    const m = { id, file, mime: kind.mime, size: body.length, ...size, createdAt: Date.now(), name: pending.name, alt: pending.alt };
    await records.update(`meta/${id}.json`, () => m);
    return json(mediaRow(m), 201);
  });

  route('POST', '/media', forTokens('editor'), async ({ req, url }) => {
    const buf = await readBody(req, maxUploadBytes);
    const kind = s.sniff(buf);
    if (!kind) throw new HttpError(415, 'Only PNG, JPEG, GIF, WebP and PDF files are allowed');
    const id = s.token();
    const file = `${id}.${kind.ext}`;
    const images = await imagesReady;
    let size = {};
    let body = buf;
    if (images && kind.mime.startsWith('image/')) {
      try {
        ({ buffer: body, ...size } = await images.inspect(buf, kind.ext));
      } catch (e) {
        throw new HttpError(400, e.message);
      }
    }
    await storage.verify();
    await storage.put(`media/${file}`, body, { type: kind.mime, onlyIfNew: true });
    const m = {
      id,
      file,
      mime: kind.mime,
      size: body.length,
      ...size,
      createdAt: Date.now(),
      name: (url.searchParams.get('name') || file).slice(0, 200),
      alt: (url.searchParams.get('alt') ?? '').slice(0, 500),
    };
    await records.create(`meta/${id}.json`, m);
    return json(mediaRow(m), 201);
  });

  route('DELETE', '/media/([\\w-]+)', forTokens('publisher'), async ({ params: [id] }) => {
    const gone = await records.read(`meta/${id}.json`);
    if (!gone) throw new HttpError(404, 'No such file');
    await records.remove(`meta/${id}.json`);
    await storage.delete(`media/${gone.file}`);
    // Smaller copies, if any were made.
    for (const w of (await imagesReady)?.widths ?? []) await storage.delete(`media/${id}-${w}.webp`);
    return json({ ok: true });
  });

  /** GET <base>/media/<file>: the response, or null when the address is not a media file. */
  async function serveMedia(req, url, path) {
    const media = /^\/media\/([\w-]+\.(png|jpg|gif|webp|pdf))$/.exec(path);
    if (req.method !== 'GET' || !media) return null;
    // Served through here so the bucket or folder can stay private.
    const m = await records.read(`meta/${media[1].split('.')[0]}.json`, publicAge);
    const object = m && !m.pending && m?.file === media[1] && (await storage.get(`media/${m.file}`));
    if (!object) throw new HttpError(404, 'Not found');
    let { body, mime } = { body: object.body, mime: m.mime };
    // ?w=640 gives a smaller copy, made once and kept. Only the listed widths are allowed, and never an enlargement.
    const w = Number(url.searchParams.get('w'));
    const images = Number.isInteger(w) && m.mime.startsWith('image/') && m.mime !== 'image/gif' ? await imagesReady : null;
    if (images?.widths.includes(w) && m.width > w) {
      const key = `media/${m.id}-${w}.webp`;
      let made = await storage.get(key);
      if (!made) {
        try {
          const bytes = await images.variant(object.body, w);
          await storage.put(key, bytes, { type: 'image/webp', onlyIfNew: true }).catch((e) => {
            if (!(e instanceof Conflict)) throw e;
          });
          made = { body: bytes };
        } catch (e) {
          console.error('[contentment] could not resize an image:', e.message);
        }
      }
      if (made) ({ body, mime } = { body: made.body, mime: 'image/webp' });
    }
    return new Response(body, {
      headers: {
        ...BASE_HEADERS,
        'content-type': mime,
        'cache-control': 'public, max-age=86400',
        'content-security-policy': "default-src 'none'; sandbox",
        ...(m.mime === 'application/pdf' && { 'content-disposition': 'attachment' }),
      },
    });
  }

  return { serveMedia };
}
