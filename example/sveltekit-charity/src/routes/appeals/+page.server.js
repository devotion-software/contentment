import { cms, headFor } from '#lib/server/cms.js';

export async function load({ url }) {
  const { items } = await cms.find('appeals', { limit: 50 });
  return {
    head: await headFor(url, { title: 'Appeals | Hollowmere Animal Rescue' }),
    open: items.filter((a) => a.status !== 'funded' && a.status !== 'closed'),
    done: items.filter((a) => a.status === 'funded'),
  };
}
