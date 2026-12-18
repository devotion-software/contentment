import { Readable } from 'node:stream';
import { createCMS } from './core.js';

export { createCMS };
export { storageFromEnv } from './storage.js';
export { mailFromEnv } from './mail.js';
export { sectionsHtml, focusCss } from './sections.js';

/**
 * Adapter for node:http, Express, Connect and Fastify (raw). Mount BEFORE any body parser.
 * onError(err, req): told about server-side failures (to send them to Sentry or your logger); the visitor still gets a 500.
 */
export function toNode(cms, { onError } = {}) {
  const report = (e, req) => {
    if (!onError) return console.error('[contentment]', e);
    try {
      onError(e, req);
    } catch (inner) {
      console.error('[contentment] onError threw', inner, e);
    }
  };
  return async (req, res, next) => {
    let request;
    try {
      const proto = req.socket.encrypted ? 'https' : 'http';
      const url = new URL(`${proto}://${req.headers.host || 'localhost'}`);
      const path = req.originalUrl || req.url;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (!k.startsWith(':')) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      const hasBody = !['GET', 'HEAD'].includes(req.method);
      request = new Request(url.origin + path, {
        method: req.method,
        headers,
        ...(hasBody && { body: Readable.toWeb(req), duplex: 'half' }),
      });
    } catch {
      // Only a request Node accepted but the web Request cannot express (a bad Host header, say) ends up here.
      res.statusCode = 400;
      return res.end('Bad request');
    }
    let response;
    try {
      response = await cms.handle(request, { ip: req.socket.remoteAddress, context: { req, res } });
    } catch (e) {
      // A failure on our side (storage down, a bug) is a 500, not the visitor's fault. It is never passed to next(),
      // because many setups use next as "serve the page instead", which would hide the error behind a normal page.
      report(e, req);
      if (res.headersSent) return res.destroy(e);
      res.statusCode = 500;
      res.setHeader('content-type', 'text/plain; charset=utf-8');
      return res.end('Server error');
    }
    if (!response) {
      // The site's own answer: a page it does not have goes into the 404 log (the address only).
      if (req.method === 'GET') res.once('finish', () => res.statusCode === 404 && cms.notFound?.(request.url));
      if (next) return next();
      res.statusCode = 404;
      return res.end('Not found');
    }
    res.statusCode = response.status;
    for (const [k, v] of response.headers) if (k !== 'set-cookie') res.setHeader(k, v);
    const set = response.headers.getSetCookie();
    if (set.length) res.setHeader('set-cookie', set);
    if (!response.body || req.method === 'HEAD') return res.end();
    // Stream the body (pictures, exports) instead of holding it all in memory first.
    Readable.fromWeb(response.body)
      .on('error', (e) => {
        report(e, req);
        res.destroy(e);
      })
      .pipe(res);
  };
}
