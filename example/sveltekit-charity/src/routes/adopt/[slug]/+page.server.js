import { error } from '@sveltejs/kit';
import { cms, headFor, draftMode } from '#lib/server/cms.js';

export async function load({ url, params }) {
  const animal = await cms.findBySlug('animals', params.slug, {}, await draftMode(url));
  if (!animal) error(404, 'We could not find that animal. They may have found a home already.');
  return {
    // Title, description and picture come from the animal's fields (see seo in contentment.config.js).
    head: await headFor(url, { title: `${animal.name} | Adopt | Hollowmere Animal Rescue` }),
    animal,
  };
}
