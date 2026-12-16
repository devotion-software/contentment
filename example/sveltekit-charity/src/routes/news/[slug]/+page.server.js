import { error } from '@sveltejs/kit';
import { cms, headFor, draftMode } from '#lib/server/cms.js';

export async function load({ url, params }) {
  const post = await cms.findBySlug('news', params.slug, {}, await draftMode(url));
  if (!post) error(404, 'We could not find that story.');
  return { head: await headFor(url, { title: `${post.title} | Hollowmere Animal Rescue` }), post };
}
