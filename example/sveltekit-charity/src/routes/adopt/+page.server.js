import { cms, headFor } from '#lib/server/cms.js';

const SPECIES = ['dog', 'cat', 'rabbit', 'small pet', 'farm animal'];

export async function load({ url }) {
  const wanted = url.searchParams.get('species');
  const species = SPECIES.includes(wanted) ? wanted : null;
  // where is an exact match, so ask once per status: adopted animals never push waiting ones off the page.
  const byStatus = (status, limit) => cms.find('animals', { where: { status, ...(species && { species }) }, limit });
  const [available, reserved, adopted] = await Promise.all([byStatus('available', 100), byStatus('reserved', 100), byStatus('adopted', 6)]);
  return {
    head: await headFor(url, { title: 'Adopt an animal | Hollowmere Animal Rescue' }),
    species,
    speciesList: SPECIES,
    animals: [...available.items, ...reserved.items],
    adopted: adopted.items,
  };
}
