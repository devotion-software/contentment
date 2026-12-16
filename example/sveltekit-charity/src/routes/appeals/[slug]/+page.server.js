import { error } from '@sveltejs/kit';
import { cms, headFor, draftMode } from '#lib/server/cms.js';

export async function load({ url, params }) {
  const appeal = await cms.findBySlug('appeals', params.slug, {}, await draftMode(url));
  if (!appeal) error(404, 'We could not find that appeal.');
  return { head: await headFor(url, { title: `${appeal.title} | Hollowmere Animal Rescue` }), appeal };
}
