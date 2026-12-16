import { cms } from './cms.js';
import { today } from '#lib/format.js';

/**
 * Upcoming and recent events. Filters are exact matches, so "from today" is worked out here: the newest 100 by date
 * are read (find() returns at most 100), which covers any realistic calendar.
 */
export async function eventsAround() {
  const { items } = await cms.find('events', { sort: '-date', limit: 100 });
  const now = today();
  return {
    upcoming: items.filter((e) => e.date >= now).reverse(),
    past: items.filter((e) => e.date < now),
  };
}
