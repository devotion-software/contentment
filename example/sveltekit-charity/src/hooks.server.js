import { cms } from '#lib/server/cms.js';

/** @type {import('@sveltejs/kit').Handle} */
export async function handle({ event, resolve }) {
  // Contentment answers its own addresses: /cms/* (dashboard, API, browser script, uploads),
  // /sitemap.xml and /robots.txt. Everything else goes to SvelteKit.
  const own = await cms.handle(event.request, { ip: event.getClientAddress() });
  if (own) return own;

  const response = await resolve(event);
  // Old addresses: editors set up redirects in the dashboard (Redirects tab).
  if (response.status === 404) {
    const moved = await cms.redirect(event.url.pathname + event.url.search);
    if (moved) return new Response(null, { status: moved.status, headers: { location: moved.to } });
  }
  return response;
}
