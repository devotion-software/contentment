# Using Contentment with your framework

Contentment is one function that takes a web-standard `Request` and returns a `Response` (or `null` for addresses that
are not its own). Anything that can hand you a `Request` can host it. Always create **one** instance per server process.

What was actually run for this guide: **Node http/Express, Hono, Next.js 15 and SvelteKit 3** (a built and started app: sign-in, saving,
publishing, server-rendered content and head tags, the browser file and the dashboard). Everything else below is the
same pattern written out but **not run**; treat those as starting points.

## What every site needs

1. The handler under `/cms` (dashboard, API, the browser script `/cms/client.js`, uploads).
2. `<script src="/cms/client.js" defer></script>` on your pages, and `data-cms="..."` on things editors may change.
3. Optional but recommended: render pages through `cms.renderPage(html)` (plain HTML) or `cms.getContent()` /
   `cms.metadata(url)` (frameworks) so visitors and search engines get the content in the first response.
4. Optional: `cms.redirect(url)` for old addresses, in whatever handles "not found".

## Plain Node, Express, Connect  (run)

```js
import { createCMS, toNode } from 'contentment';
const cms = createCMS({ storage: { type: 'file', dir: './cms-data' } });
app.use(toNode(cms));            // mount BEFORE body parsers such as express.json()
```

## Hono  (run)

```js
import { Hono } from 'hono';
import { getConnInfo } from '@hono/node-server/conninfo';
const app = new Hono();
// Pass the socket address (from @hono/node-server's getConnInfo), and set trustProxy in createCMS if a proxy is in front.
app.all('/cms/*', async (c) => (await cms.handle(c.req.raw, { ip: getConnInfo(c).remote.address })) ?? c.notFound());
app.get('/', async (c) => { const r = await cms.renderPage(html, { url: c.req.url }); return c.html(r.html, r.status); });
```

## Next.js (App Router)  (run, Next 15)

`app/cms/[...path]/route.js`:

```js
import { cms } from '../../../cms.js';
// Next does not expose the socket address: create the CMS with trustProxy: 1 so the visitor's address comes from
// the X-Forwarded-For header your host (Vercel, or your own proxy) sets.
const run = async (request) => (await cms.handle(request)) ?? new Response('Not found', { status: 404 });
export { run as GET, run as POST, run as PUT, run as PATCH, run as DELETE };
export const dynamic = 'force-dynamic';
```

`cms.js` (one instance, also across hot reloads):

```js
import { createCMS } from 'contentment';
import { revalidatePath } from 'next/cache';
export const cms = (globalThis.__cms ??= createCMS({
  storage: { type: 'file', dir: './cms-data' }, origin: 'https://example.com',
  seo: { siteUrl: 'https://example.com', siteName: 'Example' },
  onPublish: () => revalidatePath('/', 'layout'),          // refresh cached pages when something is published
}));
```

Pages: read content on the server and add the browser script in the layout.

```jsx
export async function generateMetadata() { const m = await cms.metadata('/', { title: 'Home' }); return { title: m.title, alternates: { canonical: m.canonical } }; }
export default async function Page() {
  const { h } = await cms.getContent(['h']);
  return <h1 data-cms="h" suppressHydrationWarning>{h?.value ?? 'Hello'}</h1>;
}
```

* The file storage needs a writable disk. On Vercel and similar, use S3/R2 or a database.
* If you see trouble with bundling, add `serverExternalPackages: ['contentment']` to `next.config`.
* `onPublish` runs where the publish happened. For a scheduled publication it runs on whichever server sends the event
  when it goes live. On Vercel and similar, add a cron job (every minute, say) to a route that calls `await cms.sendDue()`,
  so that event and any webhook retries are sent even when nobody visits.

## SvelteKit  (run, SvelteKit 3)

A complete site is in [`example/sveltekit-charity`](../example/sveltekit-charity): a made-up animal rescue with
editable pages, four collections, SEO, sitemap, redirects and a seed script.

```js
// src/hooks.server.js
import { cms } from '#lib/server/cms.js';
export async function handle({ event, resolve }) {
  const res = await cms.handle(event.request, { ip: event.getClientAddress() });
  return res ?? resolve(event);
}
```

```js
// src/lib/server/cms.js: one instance, also across hot reloads
import { dev } from '$app/env';
import { createCMS } from 'contentment';
import config from '../../../contentment.config.js';
export const cms = (globalThis.__contentment ??= createCMS({ ...config, origin: process.env.ORIGIN || undefined, secureCookies: !dev }));
```

* Load `cms.getContent()` in the root `+layout.server.js` and render `data-cms` elements with the published value (Svelte
  escapes text; use `{@html}` only for `rich` values and `sectionsHtml(value)` for `sections`). Collections come from `cms.find()` / `cms.findBySlug()` in each page's
  load and are rendered with `{#each}`.
* Head tags: return `head: await cms.headTags(url.pathname, { title })` from a page's load and put `{@html page.data.head}` in
  `<svelte:head>` in the layout.
* Add `<script src="/cms/client.js" defer></script>` to `src/app.html`. Give signed-in editors (the `contentment_editor=1`
  cookie) `data-sveltekit-reload` so the edit bar is set up for each page; visitors keep client-side navigation.
* Mark item pages `data-cms-item="<collection>" data-cms-id={item.id} data-cms-rendered` for the "Edit this" button.
* In `vite.config.js`, set `ssr: { external: ['contentment'] }` if Contentment is linked (`file:`) rather than installed.
* adapter-node limits request bodies to 512 KB: start with `BODY_SIZE_LIMIT=11M` so uploads up to 10 MB get through.

## Astro (SSR, Node adapter)  (not run)

```js
// src/middleware.js
import { cms } from './cms.js';
export const onRequest = async (context, next) => (await cms.handle(context.request, { ip: context.clientAddress })) ?? next();
```

## Nuxt / Nitro  (not run)

```js
// server/middleware/cms.js
import { cms } from '../cms.js';
import { toWebRequest, sendWebResponse } from 'h3';
export default defineEventHandler(async (event) => {
  const res = await cms.handle(toWebRequest(event), { ip: getRequestIP(event) });
  if (res) return sendWebResponse(event, res);
});
```

## Fastify, Koa and others  (not run)

Use their "raw request" hook and `toNode(cms)`, or build a `Request` from theirs and call `cms.handle`.

## React, Vue and other client-rendered pages

The browser script paints content into the page once, and again when the page changes. A framework that re-renders an element
can overwrite what was painted. Two ways that work:

* Render on the server (as in the Next.js example) so React already has the right text, and mark the element
  `suppressHydrationWarning`.
* Or keep editable text out of framework-controlled elements, e.g. a plain `<div data-cms="...">` that your components do not touch.

Pages that are entirely client-rendered cannot be seen by search engines with their content; use server rendering for those.

## Several languages

With `languages: ['en', 'fr']`, serve the same page at `/` and `/fr/` (or set `<html lang="fr">`). Strip the prefix when you pick the page
(see `example/server.js`); the library works out the language from the address. Collection items you read yourself need the
language: `cms.find('posts', { lang })` and `cms.findBySlug('posts', slug, { lang })` give the translated item (the default
language where a field is not translated), and `cms.findPage('/fr/about')` the page in French. Link to items with the slug they return,
which is that language's own.
