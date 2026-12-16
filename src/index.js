import { Readable } from 'node:stream';
import { createCMS } from './core.js';

export { createCMS };
export { storageFromEnv } from './storage.js';

/** Adapter for node:http, Express, Connect and Fastify (raw). Mount BEFORE any body parser. */
export function toNode(cms) {
  return async (req, res, next) => {
    let response = null;
    try {
      const proto = req.socket.encrypted ? 'https' : 'http';
      const url = new URL(`${proto}://${req.headers.host || 'localhost'}`);
      const path = req.originalUrl || req.url;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (!k.startsWith(':')) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      const hasBody = !['GET', 'HEAD'].includes(req.method);
      response = await cms.handle(new Request(url.origin + path, {
        method: req.method, headers, ...(hasBody && { body: Readable.toWeb(req), duplex: 'half' }),
      }), { ip: req.socket.remoteAddress, context: { req, res } });
    } catch (e) {
      console.error('[contentment]', e);
      res.statusCode = 400;
      return res.end('Bad request');
    }
    if (!response) {
      if (next) return next();
      res.statusCode = 404;
      return res.end('Not found');
    }
    res.statusCode = response.status;
    for (const [k, v] of response.headers) if (k !== 'set-cookie') res.setHeader(k, v);
    const set = response.headers.getSetCookie();
    if (set.length) res.setHeader('set-cookie', set);
    res.end(Buffer.from(await response.arrayBuffer()));
  };
}
