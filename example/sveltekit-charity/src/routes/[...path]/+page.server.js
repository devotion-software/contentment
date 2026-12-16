import { error } from '@sveltejs/kit';
import { cms, headFor, draftMode } from '#lib/server/cms.js';

/**
 * Pages editors create on the dashboard's Pages screen (Pages, then New page). This route comes last: SvelteKit tries
 * every other route first, so a page made in the dashboard never hides one of the site's own.
 */
export async function load({ url }) {
  const found = await cms.findPage(url.pathname, await draftMode(url));
  if (!found) error(404, 'We could not find that page.');
  return {
    head: await headFor(url, { title: `${found.title} | Hollowmere Animal Rescue`, description: found.description }),
    found,
  };
}
