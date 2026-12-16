import { headFor } from '#lib/server/cms.js';
import { eventsAround } from '#lib/server/events.js';

export async function load({ url }) {
  const { upcoming, past } = await eventsAround();
  return {
    head: await headFor(url, { title: 'Events | Hollowmere Animal Rescue' }),
    upcoming,
    past: past.slice(0, 5),
  };
}
