import { cms, headFor } from '#lib/server/cms.js';
import { eventsAround } from '#lib/server/events.js';

export async function load({ url }) {
  const [available, reserved, appeals, news, events] = await Promise.all([
    cms.find('animals', { where: { featured: true, status: 'available' }, limit: 4 }),
    cms.find('animals', { where: { featured: true, status: 'reserved' }, limit: 4 }),
    cms.find('appeals', { where: { status: 'open' }, limit: 1 }),
    cms.find('news', { limit: 3 }),
    eventsAround(),
  ]);
  return {
    head: await headFor(url, { title: 'Hollowmere Animal Rescue: rescue, care and new homes' }),
    animals: [...available.items, ...reserved.items].slice(0, 4),
    appeal: appeals.items[0] ?? null,
    news: news.items,
    events: events.upcoming.slice(0, 3),
  };
}
