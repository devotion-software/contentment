import { cms } from '#lib/server/cms.js';

/** @type {import('@sveltejs/kit').Handle} */
export async function handle({ event, resolve }) {
  // Contentment answers its own addresses: /cms/* (dashboard, API, browser script, uploads),
  // /sitemap.xml and /robots.txt. Everything else goes to SvelteKit.
  const own = await cms.handle(event.request, { ip: event.getClientAddress() });
  if (own) return own;

  // Code snippets admins add on the dashboard (Code): the head ones come with headFor(); these go into <body>.
  const { bodyStart, bodyEnd } = await cms.siteCode(event.url.pathname);
  const response = await resolve(event, {
    transformPageChunk: ({ html }) =>
      bodyStart || bodyEnd
        ? html.replace(/<body\b[^>]*>/i, (open) => open + bodyStart).replace(/<\/body>/i, (close) => bodyEnd + close)
        : html,
  });
  // Old addresses: editors set up redirects in the dashboard (Redirects tab).
  if (response.status === 404) {
    const moved = await cms.redirect(event.url.pathname + event.url.search);
    if (moved) return new Response(null, { status: moved.status, headers: { location: moved.to } });
  }
  return response;
}
